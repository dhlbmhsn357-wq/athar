-- ============================================================
-- 0002: الصلاحيات (RLS) + سجل التدقيق + منطق اللجنة + كشف التكرار
-- القاعدة: الصلاحية تتفرض هنا في قاعدة البيانات، مش في الواجهة بس.
-- ============================================================

-- ---------- دوال مساعدة ----------
-- الحساب الموقوف (is_active = false) بيفقد كل صلاحياته فورًا
create or replace function has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = r and p.is_active);
$$;

create or replace function has_any_role(rs app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = any(rs) and p.is_active);
$$;

-- كل المناطق تحت منطقة (شجرة البلد ← الحي ← الشارع)
create or replace function area_subtree(root uuid) returns setof uuid
language sql stable as $$
  with recursive t as (
    select id from areas where id = root
    union all select a.id from areas a join t on a.parent_id = t.id
  ) select id from t;
$$;

-- المناطق اللي المشرف مسؤول عنها (بكل فروعها)
create or replace function my_supervised_areas() returns setof uuid
language sql stable security definer set search_path = public as $$
  select area_subtree(ur.area_id) from user_roles ur
  where ur.user_id = auth.uid() and ur.role = 'supervisor' and ur.area_id is not null
  union
  select id from areas where exists (
    select 1 from user_roles where user_id = auth.uid() and role = 'supervisor' and area_id is null);
$$;

create or replace function can_see_family(fid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    has_any_role(array['admin','committee','auditor']::app_role[])
    or exists (select 1 from families f where f.id = fid and f.area_id in (select my_supervised_areas()))
    or exists (select 1 from families f where f.id = fid and f.created_by = auth.uid())
    or exists (select 1 from tasks t where t.family_id = fid and t.assignee_id = auth.uid() and t.deleted_at is null)
    or exists (select 1 from assessments a where a.family_id = fid and a.researcher_id = auth.uid());
$$;

create or replace function can_edit_family(fid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select
    has_role('admin')
    or exists (select 1 from families f where f.id = fid and f.area_id in (select my_supervised_areas()))
    or (has_role('researcher') and can_see_family(fid)
        and exists (select 1 from families f where f.id = fid and f.status in ('new','researching')));
$$;

-- ---------- تفعيل RLS على كل الجداول ----------
do $$ declare t text; begin
  foreach t in array array['areas','profiles','user_roles','volunteers','categories','settings',
    'families','family_members','family_categories','assessments','documents',
    'funds','aid_plans','urgent_cases','donors','pledges','pledge_dues','donations',
    'donation_allocations','disbursements','distribution_cycles','items','stock_moves',
    'distribution_items','custody','tasks','approval_requests','approvals','import_batches',
    'audit_log','notifications'] loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- ---------- الإعدادات والمرجعيات ----------
create policy ref_read on areas for select to authenticated using (deleted_at is null);
create policy ref_write on areas for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy cat_read on categories for select to authenticated using (true);
create policy cat_write on categories for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy set_read on settings for select to authenticated using (true);
create policy set_write on settings for all to authenticated using (has_role('admin')) with check (has_role('admin'));

-- ---------- المستخدمين ----------
create policy prof_read on profiles for select to authenticated using (true);
create policy prof_self on profiles for update to authenticated using (id = auth.uid() or has_role('admin'));
create policy prof_admin on profiles for insert to authenticated with check (has_role('admin'));
create policy roles_read on user_roles for select to authenticated
  using (user_id = auth.uid() or has_any_role(array['admin','supervisor']::app_role[]));
create policy roles_write on user_roles for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy vol_read on volunteers for select to authenticated
  using (has_any_role(array['admin','supervisor','committee','auditor']::app_role[]) or profile_id = auth.uid());
create policy vol_write on volunteers for all to authenticated
  using (has_any_role(array['admin','supervisor']::app_role[]))
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- الحالات ----------
create policy fam_read on families for select to authenticated using (deleted_at is null and can_see_family(id));
create policy fam_insert on families for insert to authenticated
  with check (has_any_role(array['admin','supervisor','researcher']::app_role[]));
create policy fam_update on families for update to authenticated using (can_edit_family(id));

create policy mem_read on family_members for select to authenticated using (can_see_family(family_id));
create policy mem_write on family_members for all to authenticated
  using (can_edit_family(family_id)) with check (can_edit_family(family_id));
create policy fc_read on family_categories for select to authenticated using (can_see_family(family_id));
create policy fc_write on family_categories for all to authenticated
  using (can_edit_family(family_id)) with check (can_edit_family(family_id));

create policy ass_read on assessments for select to authenticated using (can_see_family(family_id));
create policy ass_insert on assessments for insert to authenticated
  with check (researcher_id = auth.uid() and can_see_family(family_id));
create policy ass_update on assessments for update to authenticated
  using (researcher_id = auth.uid() or has_role('admin'));

-- المستندات الحساسة: المدير واللجنة والباحث المسؤول بس
create policy doc_read on documents for select to authenticated using (
  deleted_at is null and (
    (owner_type = 'family' and can_see_family(owner_id)
      and (not is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
    or (owner_type <> 'family' and has_any_role(array['admin','treasurer','auditor','committee']::app_role[]))
  ));
create policy doc_insert on documents for insert to authenticated with check (created_by = auth.uid());

-- ---------- المهام ----------
create policy task_read on tasks for select to authenticated using (
  deleted_at is null and (assignee_id = auth.uid() or assigned_by = auth.uid()
    or has_any_role(array['admin','supervisor','auditor']::app_role[])));
create policy task_insert on tasks for insert to authenticated
  with check (has_any_role(array['admin','supervisor']::app_role[]));
create policy task_update on tasks for update to authenticated
  using (assignee_id = auth.uid() or has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- اللجنة ----------
create policy req_read on approval_requests for select to authenticated
  using (has_any_role(array['admin','committee','auditor','supervisor']::app_role[]));
create policy vote_read on approvals for select to authenticated
  using (has_any_role(array['admin','committee','auditor']::app_role[]));
create policy vote_cast on approvals for insert to authenticated with check (
  member_id = auth.uid() and has_role('committee')
  and exists (select 1 from approval_requests r where r.id = request_id and r.status = 'open'));
create policy vote_change on approvals for update to authenticated using (
  member_id = auth.uid()
  and exists (select 1 from approval_requests r where r.id = request_id and r.status = 'open'));

-- ---------- الاستيراد ----------
create policy imp_all on import_batches for all to authenticated
  using (has_any_role(array['admin','supervisor']::app_role[]))
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- المالية (المرحلة ٢) — الباحث والموزع ما يشوفوش المتبرعين ----------
create policy don_read on donors for select to authenticated
  using (has_any_role(array['admin','donor_officer','treasurer','auditor']::app_role[]));
create policy don_write on donors for all to authenticated
  using (has_any_role(array['admin','donor_officer']::app_role[]))
  with check (has_any_role(array['admin','donor_officer']::app_role[]));
create policy pl_read on pledges for select to authenticated
  using (has_any_role(array['admin','donor_officer','treasurer','auditor']::app_role[]));
create policy pl_write on pledges for all to authenticated
  using (has_any_role(array['admin','donor_officer']::app_role[]))
  with check (has_any_role(array['admin','donor_officer']::app_role[]));
create policy due_read on pledge_dues for select to authenticated
  using (has_any_role(array['admin','donor_officer','treasurer','auditor']::app_role[]));
create policy money_read on donations for select to authenticated
  using (has_any_role(array['admin','treasurer','donor_officer','auditor']::app_role[]));
create policy money_insert on donations for insert to authenticated
  with check (has_any_role(array['admin','treasurer']::app_role[]));
create policy alloc_read on donation_allocations for select to authenticated
  using (has_any_role(array['admin','treasurer','donor_officer','auditor']::app_role[]));
-- كل صرف ظاهر للجنة
create policy disb_read on disbursements for select to authenticated
  using (has_any_role(array['admin','treasurer','committee','auditor']::app_role[]));
create policy disb_insert on disbursements for insert to authenticated
  with check (has_any_role(array['admin','treasurer']::app_role[]));
create policy fund_read on funds for select to authenticated
  using (has_any_role(array['admin','treasurer','committee','auditor','donor_officer']::app_role[]));
create policy fund_write on funds for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy aid_read on aid_plans for select to authenticated using (can_see_family(family_id));
create policy aid_write on aid_plans for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy urg_read on urgent_cases for select to authenticated
  using (has_any_role(array['admin','committee','supervisor','auditor','treasurer']::app_role[]));
create policy urg_write on urgent_cases for all to authenticated
  using (has_any_role(array['admin','supervisor']::app_role[]))
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ---------- التوزيع (المرحلة ٣) ----------
create policy cyc_read on distribution_cycles for select to authenticated using (true);
create policy cyc_write on distribution_cycles for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy di_read on distribution_items for select to authenticated using (
  assignee_id = auth.uid() or has_any_role(array['admin','supervisor','committee','auditor']::app_role[]));
create policy di_update on distribution_items for update to authenticated using (
  assignee_id = auth.uid() or has_any_role(array['admin','supervisor']::app_role[]));
create policy item_read on items for select to authenticated using (true);
create policy item_write on items for all to authenticated using (has_role('admin')) with check (has_role('admin'));
create policy stock_read on stock_moves for select to authenticated
  using (has_any_role(array['admin','treasurer','supervisor','auditor']::app_role[]));
create policy custody_read on custody for select to authenticated using (
  volunteer_id = auth.uid() or has_any_role(array['admin','treasurer','auditor']::app_role[]));

-- ---------- النظام ----------
create policy audit_read on audit_log for select to authenticated
  using (has_any_role(array['admin','auditor']::app_role[]));
create policy notif_own on notifications for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ============================================================
-- سجل التدقيق: مين عدّل إيه وإمتى والقيمة القديمة
-- ============================================================
create or replace function audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into audit_log (table_name, row_id, action, old, new, user_id)
  values (tg_table_name,
          coalesce((case when tg_op = 'DELETE' then old.id else new.id end), null),
          lower(tg_op),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end,
          auth.uid());
  return coalesce(new, old);
end $$;

do $$ declare t text; begin
  -- جداول فيها عمود id (family_categories و settings مالهمش id فبيتسجلوا من خلال الجداول الأم)
  foreach t in array array['families','family_members','aid_plans','urgent_cases',
    'donations','donation_allocations','disbursements','pledges','distribution_items','custody',
    'approval_requests','approvals','user_roles','stock_moves'] loop
    execute format('create trigger %I_audit after insert or update or delete on %I
                    for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

-- لا حذف نهائي للسجلات المالية والتوزيع: الإلغاء بسبب
create or replace function forbid_delete() returns trigger language plpgsql as $$
begin raise exception 'الحذف النهائي غير مسموح لهذا السجل — استخدم الإلغاء مع ذكر السبب'; end $$;
do $$ declare t text; begin
  foreach t in array array['donations','donation_allocations','disbursements','distribution_items','custody',
                           'approvals','approval_requests','audit_log'] loop
    execute format('create trigger %I_no_delete before delete on %I for each row execute function forbid_delete()', t, t);
  end loop;
end $$;

-- ============================================================
-- اللجنة: النصاب والتصويت
-- settings.quorum = {"mode":"count"|"percent","normal":3,"urgent":2}
-- ============================================================
create or replace function required_votes(p_urgent boolean) returns smallint
language plpgsql stable security definer set search_path = public as $$
declare q jsonb; members int; v numeric;
begin
  select value into q from settings where key = 'quorum';
  q := coalesce(q, '{"mode":"count","normal":3,"urgent":2}'::jsonb);
  v := (q ->> case when p_urgent then 'urgent' else 'normal' end)::numeric;
  if q ->> 'mode' = 'percent' then
    select count(distinct user_id) into members from user_roles where role = 'committee';
    return greatest(1, ceil(members * v / 100.0))::smallint;
  end if;
  return greatest(1, v)::smallint;
end $$;

-- رفع حالة للجنة
create or replace function submit_family_for_approval(p_family uuid, p_summary text default null, p_urgent boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; fam families;
begin
  if not can_edit_family(p_family) then raise exception 'ليس لديك صلاحية على هذه الحالة'; end if;
  select * into fam from families where id = p_family;
  update families set status = 'pending_approval' where id = p_family;
  insert into approval_requests (entity_type, entity_id, title, summary, is_urgent, required_votes, opened_by)
  values ('family', p_family, 'اعتماد حالة: ' || fam.head_name, p_summary, p_urgent, required_votes(p_urgent), auth.uid())
  returning id into rid;
  return rid;
end $$;

-- بعد كل صوت: هل اكتمل النصاب؟
create or replace function resolve_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare r approval_requests; yes int; no int;
begin
  select * into r from approval_requests where id = new.request_id for update;
  if r.status <> 'open' then return new; end if;
  select count(*) filter (where vote = 'approve'), count(*) filter (where vote = 'reject')
    into yes, no from approvals where request_id = r.id;

  if yes >= r.required_votes then
    update approval_requests set status = 'approved', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'approved', next_review_at = current_date + interval '6 months'
      where id = r.entity_id;
    end if;
  elsif no >= r.required_votes then
    update approval_requests set status = 'rejected', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'rejected' where id = r.entity_id;
    end if;
  end if;
  return new;
end $$;
create trigger approvals_resolve after insert or update on approvals
  for each row execute function resolve_request();

-- ============================================================
-- كشف التكرار (بالرقم القومي أو أي تليفون)
-- ============================================================
create or replace function find_family_duplicates(p_national_id text, p_phones text[], p_exclude uuid default null)
returns table (id uuid, code text, head_name text, match text)
language sql stable security definer set search_path = public as $$
  select f.id, f.code, f.head_name,
    case when p_national_id is not null and f.national_id = p_national_id then 'national_id' else 'phone' end
  from families f
  where f.deleted_at is null and (p_exclude is null or f.id <> p_exclude)
    and ((p_national_id is not null and p_national_id <> '' and f.national_id = p_national_id)
         or (coalesce(array_length(p_phones, 1), 0) > 0 and f.phones && p_phones))
  limit 10;
$$;

-- ============================================================
-- الحسابات: الدخول باسم مستخدم، وأول واحد يسجّل يبقى المدير
-- اسم المستخدم بيتحول لإيميل داخلي <username>@athar.local (Supabase محتاج إيميل)
-- ============================================================
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- قفل عشان لو اتنين سجلوا في نفس اللحظة، واحد بس يبقى مدير
  perform pg_advisory_xact_lock(4242);
  insert into profiles (id, full_name, phone, username)
  values (new.id,
          coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
          new.raw_user_meta_data ->> 'phone',
          coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  if not exists (select 1 from user_roles where role = 'admin') then
    insert into user_roles (user_id, role) values (new.id, 'admin');
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- شاشة البداية: هل محتاجين نعمل حساب المدير؟ (متاحة قبل الدخول)
create or replace function needs_setup() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from user_roles where role = 'admin');
$$;
grant execute on function needs_setup() to anon, authenticated;

-- المدير يغيّر كلمة سر عضو
create or replace function admin_set_password(p_user uuid, p_password text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not has_role('admin') then raise exception 'تغيير كلمة السر للمدير فقط'; end if;
  if length(p_password) < 6 then raise exception 'كلمة السر لازم تكون ٦ حروف أو أرقام على الأقل'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
                        updated_at = now()
   where id = p_user;
end $$;

-- ============================================================
-- التخزين: bucket خاص للمستندات (روابط مؤقتة فقط)
-- ============================================================
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
  on conflict (id) do nothing;
create policy docs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents');
create policy docs_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and has_any_role(array['admin','committee','researcher','supervisor']::app_role[]));

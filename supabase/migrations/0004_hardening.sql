-- ============================================================
-- 0004: تحصين — نتيجة الفحص الشامل (AUDIT.md)
-- الملف ده آمن تشغيله على قاعدة موجودة أو جديدة (كله drop if exists / or replace).
-- ============================================================

-- ---------- دالة مساعدة: هل المستخدم عضو فعلي في الجمعية؟ ----------
-- (عنده دور واحد على الأقل وحسابه نشط) — بتستخدم لمنع حساب من غير أدوار
-- من قراءة أسماء وتليفونات الفريق. [S4]
create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and p.is_active);
$$;

-- ============================================================
-- S1: الحساب الموقوف كان يقدر يرجّع نفسه نشط
-- سياسة prof_self كانت بتسمح بتعديل أي عمود في سطر المستخدم نفسه،
-- ومن بينهم is_active — فالإيقاف كان بيتلف بطلب واحد على REST API.
-- ============================================================
create or replace function profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- المدير، أو شغل داخلي/service_role (auth.uid() فاضية)، ماشي
  if auth.uid() is null or has_role('admin') then return new; end if;
  if new.id is distinct from old.id
     or new.username is distinct from old.username
     or new.is_active is distinct from old.is_active
     or new.area_id is distinct from old.area_id
     or new.deleted_at is distinct from old.deleted_at then
    raise exception 'تعديل حالة الحساب أو اسم المستخدم للمدير بس';
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard on profiles;
create trigger profiles_guard before update on profiles
  for each row execute function profiles_guard();

-- ولمنع سطر من غير أدوار من قراءة بيانات الفريق [S4]
drop policy if exists prof_read on profiles;
create policy prof_read on profiles for select to authenticated
  using (id = auth.uid() or is_member());

-- ============================================================
-- S3: حلقة في شجرة المناطق كانت تعلّق كل استعلام على الحالات
-- area_subtree بتتنادى من can_see_family، وشاشة الإعدادات كانت
-- بتسمح تخلي منطقة تابعة لفرع من فروعها.
-- ============================================================
-- سقف عمق: لو فيه حلقة قديمة في البيانات، الاستعلام يرجع مش يعلّق
create or replace function area_subtree(root uuid) returns setof uuid
language sql stable as $$
  with recursive t as (
    select id, 1 as depth from areas where id = root
    union all
    select a.id, t.depth + 1 from areas a join t on a.parent_id = t.id where t.depth < 50
  ) select distinct id from t;
$$;

create or replace function areas_no_cycle() returns trigger
language plpgsql set search_path = public as $$
declare p uuid; depth int := 0;
begin
  if new.parent_id is null then return new; end if;
  if new.parent_id = new.id then raise exception 'المنطقة ماتقدرش تكون تابعة لنفسها'; end if;
  p := new.parent_id;
  while p is not null loop
    depth := depth + 1;
    if p = new.id then raise exception 'مش ممكن تخلي المنطقة تابعة لفرع من فروعها'; end if;
    if depth > 50 then raise exception 'شجرة المناطق عميقة أوي أو فيها حلقة'; end if;
    select parent_id into p from areas where id = p;
  end loop;
  return new;
end $$;
drop trigger if exists areas_no_cycle on areas;
create trigger areas_no_cycle before insert or update on areas
  for each row execute function areas_no_cycle();

-- ============================================================
-- C7 + S2: درجة الاحتياج بتتحسب في القاعدة، مش في المتصفح
-- نفس أوزان src/lib/needScore.ts بالحرف (فيه اختبار بيقارن الاتنين).
-- الدخل للفرد ٣٥، المرض ٢٥، السكن ١٥، غياب العائل ١٥، الأيتام ١٠.
-- ============================================================
create or replace function compute_need_score(
  p_income numeric, p_members int, p_housing housing_type, p_rent numeric,
  p_has_provider boolean, p_codes text[], p_orphans int
) returns smallint language plpgsql immutable as $$
declare per_capita numeric; burden numeric; s_income int; s_illness int; s_housing int := 0; s_provider int; s_orphans int;
begin
  p_members := greatest(1, coalesce(p_members, 1));
  p_income := coalesce(p_income, 0);
  p_codes := coalesce(p_codes, '{}');
  per_capita := p_income / p_members;

  -- ٥٠٠ ج للفرد أو أقل = الدرجة كاملة، ٣٠٠٠ أو أكتر = صفر
  s_income := round(35 * least(1, greatest(0, (3000 - per_capita) / 2500)));

  s_illness := case
    when 'cancer' = any(p_codes) then 25
    when 'chronic' = any(p_codes) or 'disability' = any(p_codes) then 18
    else 0 end;

  if p_housing = 'rented' then
    burden := case when p_income > 0 then coalesce(p_rent, 0) / p_income else 1 end;
    s_housing := case when burden >= 0.5 then 15 when burden >= 0.25 then 11 else 8 end;
  elsif p_housing in ('family', 'other') then
    s_housing := 6;
  end if;

  s_provider := case when p_has_provider then 0 else 15 end;
  s_orphans := least(10, greatest(0, coalesce(p_orphans, 0)) * 4);

  return least(100, greatest(0, s_income + s_illness + s_housing + s_provider + s_orphans))::smallint;
end $$;

-- الدرجة بتتحسب جوه القاعدة على أي إدخال أو تعديل — اللي جاي من العميل بيتجاهل
create or replace function families_score() returns trigger
language plpgsql security definer set search_path = public as $$
declare codes text[]; orphans int;
begin
  select coalesce(array_agg(c.code), '{}') into codes
    from family_categories fc join categories c on c.id = fc.category_id
   where fc.family_id = new.id;
  select count(*) into orphans from family_members
   where family_id = new.id and is_orphan and deleted_at is null;
  new.need_score := compute_need_score(new.monthly_income, new.members_count, new.housing,
                                       new.rent, new.has_provider, codes, orphans);
  return new;
end $$;
drop trigger if exists families_score on families;
create trigger families_score before insert or update on families
  for each row execute function families_score();

-- تغيير التصنيفات أو الأفراد بيلمس سطر الأسرة، وtrigger اللي فوق بيعيد الحساب
create or replace function refresh_family_score() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update families set need_score = 0 where id = coalesce(new.family_id, old.family_id);
  return null;
end $$;
drop trigger if exists fc_score on family_categories;
create trigger fc_score after insert or delete on family_categories
  for each row execute function refresh_family_score();
drop trigger if exists fm_score on family_members;
create trigger fm_score after insert or update or delete on family_members
  for each row execute function refresh_family_score();

-- ============================================================
-- S2: تخطّي اللجنة بتعديل status مباشر
-- fam_update كانت بتسمح بتعديل أي عمود، فأي مشرف يقدر يحوّل الحالة
-- لـ approved من غير تصويت. القاعدة بقت هي اللي بتحكم الانتقالات.
-- ============================================================
create or replace function families_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status
     and coalesce(current_setting('athar.flow', true), '') <> 'on'
     and auth.uid() is not null
     and not has_role('admin') then
    -- اليدوي المسموح للمشرف: إيقاف، إنهاء، إعادة فتح
    if not (has_role('supervisor') and new.status in ('suspended', 'closed', 'researching')) then
      raise exception 'تغيير حالة الملف لـ "%" بيحصل من خلال اللجنة بس', new.status;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists families_guard on families;
create trigger families_guard before update on families
  for each row execute function families_guard();

-- والمسجّل لازم يكون هو نفسه [S5 متعلقة]
drop policy if exists fam_insert on families;
create policy fam_insert on families for insert to authenticated
  with check (has_any_role(array['admin','supervisor','researcher']::app_role[])
              and (created_by is null or created_by = auth.uid()));

-- ============================================================
-- S5: أي مستخدم كان يقدر يعلّق مستند على أي حالة
-- ============================================================
drop policy if exists doc_insert on documents;
create policy doc_insert on documents for insert to authenticated with check (
  created_by = auth.uid() and (
    (owner_type = 'family' and can_edit_family(owner_id))
    or (owner_type <> 'family' and has_any_role(array['admin','treasurer']::app_role[]))
  ));

-- والتخزين نفسه يتربط بالحالة، مش بالدور بس:
-- قراءة الملف بقت مشروطة بوجود سطر مستند مسموح لك تشوفه
drop policy if exists docs_upload on storage.objects;
create policy docs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and has_any_role(array['admin','committee','supervisor','researcher']::app_role[]));
drop policy if exists docs_read on storage.objects;
create policy docs_read on storage.objects for select to authenticated using (
  bucket_id = 'documents' and exists (
    select 1 from documents d
     where d.storage_path = storage.objects.name and d.deleted_at is null
       and ((d.owner_type = 'family' and can_see_family(d.owner_id)
             and (not d.is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
         or (d.owner_type <> 'family' and has_any_role(array['admin','treasurer','auditor','committee']::app_role[])))
  ));

-- ============================================================
-- S4: التسجيل الذاتي كان مفتوح لأي حد معاه رابط الموقع
-- بقى بدعوة: المدير بيسجّل العضو في member_invites الأول، والأدوار
-- بتتحدد من الدعوة نفسها (عملية واحدة بدل خطوتين).
-- ============================================================
create table if not exists member_invites (
  username text primary key,
  full_name text not null,
  phone text,
  roles jsonb not null default '[]',
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id),
  used_at timestamptz
);
alter table member_invites enable row level security;
drop policy if exists inv_admin on member_invites;
create policy inv_admin on member_invites for all to authenticated
  using (has_role('admin')) with check (has_role('admin'));

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare uname text; inv member_invites; has_admin boolean;
begin
  -- قفل عشان لو اتنين سجلوا في نفس اللحظة، واحد بس يبقى مدير
  perform pg_advisory_xact_lock(4242);
  uname := lower(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)));
  has_admin := exists (select 1 from user_roles where role = 'admin');

  if has_admin then
    select * into inv from member_invites where username = uname and used_at is null;
    if inv.username is null then
      raise exception 'التسجيل مقفول — مدير الجمعية هو اللي بيضيف الأعضاء';
    end if;
  end if;

  insert into profiles (id, full_name, phone, username)
  values (new.id,
          coalesce(inv.full_name, new.raw_user_meta_data ->> 'full_name', uname),
          coalesce(inv.phone, new.raw_user_meta_data ->> 'phone'),
          uname)
  on conflict (id) do nothing;

  if inv.username is not null then
    update member_invites set used_at = now() where username = inv.username;
    insert into user_roles (user_id, role, area_id)
    select new.id, (r ->> 'role')::app_role, nullif(r ->> 'area_id', '')::uuid
      from jsonb_array_elements(inv.roles) r
    on conflict do nothing;
  elsif not has_admin then
    insert into user_roles (user_id, role) values (new.id, 'admin');
  end if;
  return new;
end $$;

-- المرجعيات برضه مش لحساب من غير أدوار [S4]
drop policy if exists ref_read on areas;
create policy ref_read on areas for select to authenticated using (deleted_at is null and is_member());
drop policy if exists cat_read on categories;
create policy cat_read on categories for select to authenticated using (is_member());
drop policy if exists set_read on settings;
create policy set_read on settings for select to authenticated using (is_member());
drop policy if exists cyc_read on distribution_cycles;
create policy cyc_read on distribution_cycles for select to authenticated using (is_member());
drop policy if exists item_read on items;
create policy item_read on items for select to authenticated using (is_member());

-- ============================================================
-- C3: النصاب بالنسبة كان بيحسب الأعضاء الموقوفين
-- النتيجة كانت طلبات مستحيل توصل نصابها.
-- ============================================================
create or replace function committee_size() returns int
language sql stable security definer set search_path = public as $$
  select count(distinct ur.user_id)::int from user_roles ur join profiles p on p.id = ur.user_id
   where ur.role = 'committee' and p.is_active;
$$;

create or replace function required_votes(p_urgent boolean) returns smallint
language plpgsql stable security definer set search_path = public as $$
declare q jsonb; members int; v numeric;
begin
  select value into q from settings where key = 'quorum';
  q := coalesce(q, '{"mode":"count","normal":3,"urgent":2}'::jsonb);
  v := (q ->> case when p_urgent then 'urgent' else 'normal' end)::numeric;
  if q ->> 'mode' = 'percent' then
    members := committee_size();
    return greatest(1, ceil(members * v / 100.0))::smallint;
  end if;
  -- مينفعش نطلب أصوات أكتر من الأعضاء اللي يقدروا يصوّتوا فعلًا
  return greatest(1, least(v, greatest(1, committee_size())))::smallint;
end $$;

-- ============================================================
-- C2: إعداد "إعادة التقييم كل X شهور" كان متجاهَل (٦ شهور ثابتة)
-- ============================================================
create or replace function review_months() returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::int from settings where key = 'review_months'), 6);
$$;

create or replace function resolve_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare r approval_requests; yes int; no int;
begin
  select * into r from approval_requests where id = new.request_id for update;
  if r.status <> 'open' then return new; end if;
  select count(*) filter (where vote = 'approve'), count(*) filter (where vote = 'reject')
    into yes, no from approvals where request_id = r.id;

  if yes >= r.required_votes then
    perform set_config('athar.flow', 'on', true);
    update approval_requests set status = 'approved', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'approved', status_note = 'اعتمدتها اللجنة',
             next_review_at = current_date + make_interval(months => review_months())
       where id = r.entity_id;
    end if;
    perform set_config('athar.flow', 'off', true);
  elsif no >= r.required_votes then
    perform set_config('athar.flow', 'on', true);
    update approval_requests set status = 'rejected', decided_at = now() where id = r.id;
    if r.entity_type = 'family' then
      update families set status = 'rejected', status_note = 'رفضتها اللجنة' where id = r.entity_id;
    end if;
    perform set_config('athar.flow', 'off', true);
  end if;
  return new;
end $$;

-- ============================================================
-- Q10: الرفع للجنة للمشرف والمدير (زي ما الـ README بيوزّع الأدوار)
-- + رسالة عربية بدل خطأ القيد لما الحالة مرفوعة بالفعل
-- ============================================================
create or replace function submit_family_for_approval(p_family uuid, p_summary text default null, p_urgent boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; fam families;
begin
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if not (has_role('admin') or fam.area_id in (select my_supervised_areas())) then
    raise exception 'رفع الحالة للجنة من صلاحية مشرف المنطقة أو المدير';
  end if;
  if fam.status = 'approved' then raise exception 'الحالة معتمدة بالفعل'; end if;
  if exists (select 1 from approval_requests where entity_type = 'family' and entity_id = p_family and status = 'open') then
    raise exception 'الحالة دي مرفوعة للجنة بالفعل ومستنية التصويت';
  end if;

  perform set_config('athar.flow', 'on', true);
  update families set status = 'pending_approval' where id = p_family;
  perform set_config('athar.flow', 'off', true);

  insert into approval_requests (entity_type, entity_id, title, summary, is_urgent, required_votes, opened_by)
  values ('family', p_family, 'اعتماد حالة: ' || fam.head_name, nullif(trim(coalesce(p_summary, '')), ''),
          p_urgent, required_votes(p_urgent), auth.uid())
  returning id into rid;
  return rid;
end $$;

-- ============================================================
-- Q9: مفيش طريقة لسحب طلب من اللجنة (withdrawn كانت قيمة ميتة)
-- ============================================================
alter table families add column if not exists status_note text;

create or replace function withdraw_request(p_request uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare r approval_requests;
begin
  select * into r from approval_requests where id = p_request;
  if r.id is null then raise exception 'الطلب مش موجود'; end if;
  if r.status <> 'open' then raise exception 'الطلب اتقرر خلاص'; end if;
  if not (has_role('admin') or r.opened_by = auth.uid()) then
    raise exception 'سحب الطلب للمدير أو اللي رفعه'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'اكتب سبب السحب'; end if;

  perform set_config('athar.flow', 'on', true);
  update approval_requests set status = 'withdrawn', decided_at = now() where id = p_request;
  if r.entity_type = 'family' then
    update families set status = 'researching',
           status_note = 'سحب الطلب من اللجنة: ' || trim(p_note)
     where id = r.entity_id;
  end if;
  perform set_config('athar.flow', 'off', true);
end $$;

-- ============================================================
-- C1: سبب تغيير حالة الملف كان بيضيع
-- الواجهة بتفرض السبب، والإنتاج كان بيرميه. بقى بيتكتب في سجل التدقيق
-- (اللي مفيهوش حذف نهائي) وبيظهر في تبويب السجل.
-- ============================================================
create or replace function set_family_status(p_family uuid, p_status family_status, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_edit_family(p_family) then raise exception 'ليس لديك صلاحية على هذه الحالة'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'لازم تكتب سبب تغيير حالة الملف'; end if;
  if p_status in ('approved', 'rejected', 'pending_approval') and not has_role('admin') then
    raise exception 'الاعتماد والرفض من خلال اللجنة بس';
  end if;
  if exists (select 1 from approval_requests
              where entity_type = 'family' and entity_id = p_family and status = 'open') then
    raise exception 'الحالة مرفوعة للجنة — اسحب الطلب الأول';
  end if;

  -- السبب بيتخزّن على الحالة، فالـ audit trigger بياخده معاه في نفس السطر
  perform set_config('athar.flow', 'on', true);
  update families set status = p_status, status_note = trim(p_note),
         next_review_at = case when p_status = 'approved' then next_review_at else null end
   where id = p_family;
  perform set_config('athar.flow', 'off', true);
end $$;

-- ============================================================
-- سجل التدقيق: كان ناقص الجداول اللي بتوصف "مين عمل إيه" للناس والمستندات
-- ============================================================
do $$ declare t text; begin
  foreach t in array array['profiles', 'areas', 'tasks', 'documents', 'volunteers'] loop
    execute format('drop trigger if exists %I_audit on %I', t, t);
    execute format('create trigger %I_audit after insert or update or delete on %I
                    for each row execute function audit_trigger()', t, t);
  end loop;
end $$;

-- إعدادات مزروعة ومحدش بيقراها (الأوزان بقت جوه compute_need_score)
delete from settings where key in ('need_score_weights', 'grace_days');

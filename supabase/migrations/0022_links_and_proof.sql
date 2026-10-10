-- ============================================================
-- 0022: روابط الرئيسية + تصحيح استحقاق قديم + توثيق التسليم
--
-- ١) أرقام الرئيسية مكانش معاها المعرّفات، فمكنش ينفع تضغط على
--    «مرض مزمن» وتروح للحالات اللي فيها. بقت بترجّع id كمان.
--
-- ٢) لما تأجّل بداية المساعدة لشهر جاي، الاستحقاق اللي اتولّد قبل
--    كده للشهر الحالي كان بيفضل مفتوح ويظهر «متأخر» في الرئيسية.
--    دلوقتي أي استحقاق قبل شهر البداية — ولسه ماتسلّمش ولا جزء —
--    بيتشال مع التعديل.
--
-- ٣) توثيق التسليم: صورة إيصال أو استلام بتتربط بالاستحقاق نفسه،
--    بنفس جدول المستندات وبنفس حماية التخزين.
-- ============================================================

-- ------------------------------------------------------------
-- ١) معرّفات التصنيف والمنطقة في أرقام الرئيسية
-- ------------------------------------------------------------
create or replace function dashboard_stats() returns json
language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'families_total', (select count(*) from families where deleted_at is null),
    'by_status', (select coalesce(json_object_agg(status, n), '{}') from
                   (select status, count(*) n from families where deleted_at is null group by status) s),
    'by_category', (select coalesce(json_agg(json_build_object(
                      'id', c.id, 'name', c.name, 'count', x.n) order by x.n desc), '[]')
                    from (select fc.category_id, count(*) n from family_categories fc
                          join families f on f.id = fc.family_id
                          where f.status = 'approved' and f.deleted_at is null group by 1) x
                    join categories c on c.id = x.category_id),
    'by_area', (select coalesce(json_agg(json_build_object(
                  'id', a.id, 'name', a.name, 'count', x.n) order by x.n desc), '[]')
                from (select area_id, count(*) n from families
                      where status = 'approved' and deleted_at is null and area_id is not null group by 1) x
                join areas a on a.id = x.area_id),
    'open_requests', (select count(*) from approval_requests where status = 'open'),
    'my_pending_votes', (case when has_role('committee') then
        (select count(*) from approval_requests r where r.status = 'open'
          and not exists (select 1 from approvals v where v.request_id = r.id and v.member_id = auth.uid()))
      else 0 end),
    'tasks_overdue', (select count(*) from tasks where deleted_at is null
                      and status in ('new','in_progress') and due_at < current_date),
    'my_open_tasks', (select count(*) from tasks where deleted_at is null
                      and assignee_id = auth.uid() and status in ('new','in_progress')),
    'reviews_due', (select count(*) from families where deleted_at is null
                    and status = 'approved' and next_review_at <= current_date),
    'aid_late', (select count(*) from aid_dues
                 where deleted_at is null and status = 'pending' and due_date < current_date),
    'aid_pending', (select count(*) from aid_dues
                    where deleted_at is null and status = 'pending' and due_date >= current_date),
    'aid_unplanned', (select count(*) from families f
                      where f.deleted_at is null and f.status = 'approved'
                        and not exists (select 1 from aid_plans p
                                        where p.family_id = f.id and p.deleted_at is null
                                          and p.status = 'active' and p.frequency = 'monthly'))
  );
$$;

-- ------------------------------------------------------------
-- ٢) تأجيل البداية بيشيل الاستحقاقات اللي قبلها
-- ------------------------------------------------------------
create or replace function save_aid_plan(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_due_day smallint default 1,
  p_fund uuid default null,
  p_note text default null,
  p_id uuid default null,
  p_start date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; fam families; starts date; cleared int;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تخصيص المساعدات للمدير أو أمين الصندوق';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if fam.status <> 'approved' then
    raise exception 'الحالة لازم تكون معتمدة الأول عشان تتخصّصلها مساعدة';
  end if;
  if coalesce(p_amount, 0) < 0 then raise exception 'المبلغ مايصحّش يكون بالسالب'; end if;
  if coalesce(p_due_day, 1) not between 1 and 31 then raise exception 'يوم الاستحقاق من ١ لـ ٣١'; end if;

  starts := date_trunc('month', coalesce(p_start, current_date))::date;

  if p_id is null then
    if exists (select 1 from aid_plans
                where family_id = p_family and deleted_at is null
                  and status = 'active' and frequency = 'monthly') then
      raise exception 'الأسرة دي عندها خطة مساعدة شغالة — عدّلها أو أوقفها الأول';
    end if;
    insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note, start_date)
    values (p_family, p_type, coalesce(p_amount, 0), 'monthly', coalesce(p_due_day, 1),
            p_fund, nullif(btrim(p_note), ''), starts)
    returning id into pid;
  else
    update aid_plans
       set aid_type = p_type, amount = coalesce(p_amount, 0),
           due_day = coalesce(p_due_day, 1), fund_id = p_fund,
           note = nullif(btrim(p_note), ''),
           start_date = case when p_start is null then start_date else starts end,
           updated_at = now()
     where id = p_id and deleted_at is null
    returning id into pid;
    if pid is null then raise exception 'الخطة مش موجودة'; end if;

    -- الاستحقاقات اللي بقت قبل بداية الخطة ومحصلش فيها أي تسليم
    -- مالهاش لازمة — وإلا هتفضل تظهر «متأخرة» في الرئيسية للأبد
    update aid_dues
       set deleted_at = now()
     where plan_id = pid and deleted_at is null
       and paid_amount = 0 and status <> 'delivered'
       and to_date(period || '-01', 'YYYY-MM-DD') < starts;
    get diagnostics cleared = row_count;

    -- والمبلغ أو اليوم لو اتغيّروا، الاستحقاق اللي لسه ماتحركش يتظبط عليهم
    update aid_dues d
       set amount = coalesce(p_amount, 0),
           due_date = (date_trunc('month', d.due_date)
                       + ((least(coalesce(p_due_day, 1),
                                 extract(day from (date_trunc('month', d.due_date)
                                                   + interval '1 month - 1 day'))::int)) - 1) * interval '1 day')::date
     where d.plan_id = pid and d.deleted_at is null
       and d.paid_amount = 0 and d.status = 'pending';
  end if;
  return pid;
end $$;

-- ------------------------------------------------------------
-- ٣) توثيق التسليم: صورة متربطة بالاستحقاق
-- ------------------------------------------------------------
create or replace function attach_aid_proof(p_due uuid, p_path text, p_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare did uuid;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'توثيق التسليم للمدير أو أمين الصندوق أو الموزّع';
  end if;
  if coalesce(btrim(p_path), '') = '' then raise exception 'الملف مترفعش'; end if;
  if not exists (select 1 from aid_dues where id = p_due and deleted_at is null) then
    raise exception 'الاستحقاق مش موجود';
  end if;

  insert into documents (owner_type, owner_id, kind, storage_path, file_name, is_sensitive)
  values ('aid_due', p_due, 'delivery_proof', btrim(p_path), nullif(btrim(p_name), ''), false)
  returning id into did;
  return did;
end $$;

-- الموزّع بيوثّق التسليم، فلازم يقدر يفتح اللي رفعه
drop policy if exists docs_read on storage.objects;
create policy docs_read on storage.objects for select to authenticated using (
  bucket_id = 'documents' and exists (
    select 1 from documents d
     where d.storage_path = storage.objects.name and d.deleted_at is null
       and ((d.owner_type = 'family' and can_see_family(d.owner_id)
             and (not d.is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
         or (d.owner_type <> 'family'
             and has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[])))
  ));

drop policy if exists docs_upload on storage.objects;
create policy docs_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and has_any_role(array['admin','committee','supervisor','researcher','treasurer','distributor']::app_role[]));

drop policy if exists doc_read on documents;
create policy doc_read on documents for select to authenticated using (
  deleted_at is null and (
    (owner_type = 'family' and can_see_family(owner_id)
     and (not is_sensitive or has_any_role(array['admin','committee','researcher']::app_role[])))
    or (owner_type <> 'family'
        and has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[]))));

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

-- ============================================================
-- 0019: بداية المساعدة + تنبيه المتأخر + إسناد المهام للفريق
--
-- ١) الخطة كانت بتبدأ من يوم ما تتسجّل. لكن ساعات بتتفق مع الأسرة
--    على مساعدة تبدأ الشهر الجاي — فبقى فيه تاريخ بداية تختاره.
-- ٢) الرئيسية مكانتش بتنبّه على مساعدة فات ميعادها ولسه ماتسلّمتش.
-- ٣) إسناد المهام كان للمدير والمشرف بس، وقايمة المسند له مكانش
--    فيها المدير أصلًا — فمحدش يقدر يقول للمدير "ده شغلك".
-- ============================================================

-- ------------------------------------------------------------
-- ١) تاريخ بداية الخطة
-- ------------------------------------------------------------
-- النسخة القديمة (٧ معاملات) لازم تتشال، وإلا بيبقى فيه نسختين
-- والاستدعاء بيبقى ملخبط (function is not unique)
drop function if exists save_aid_plan(uuid, aid_type, numeric, smallint, uuid, text, uuid);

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
declare pid uuid; fam families; starts date;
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

  -- البداية بتتظبط على أول الشهر: الاستحقاق نفسه بيتحدد من due_day
  starts := date_trunc('month', coalesce(p_start, current_date))::date;

  if p_id is null then
    if exists (select 1 from aid_plans
                where family_id = p_family and deleted_at is null and status = 'active') then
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
  end if;
  return pid;
end $$;

-- ------------------------------------------------------------
-- ٢) تنبيهات المساعدات في الرئيسية
--    security invoker زي ما هي، فكل واحد بيشوف اللي يخصه بس
-- ------------------------------------------------------------
create or replace function dashboard_stats() returns json
language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'families_total', (select count(*) from families where deleted_at is null),
    'by_status', (select coalesce(json_object_agg(status, n), '{}') from
                   (select status, count(*) n from families where deleted_at is null group by status) s),
    'by_category', (select coalesce(json_agg(json_build_object('name', c.name, 'count', x.n) order by x.n desc), '[]')
                    from (select fc.category_id, count(*) n from family_categories fc
                          join families f on f.id = fc.family_id
                          where f.status = 'approved' and f.deleted_at is null group by 1) x
                    join categories c on c.id = x.category_id),
    'by_area', (select coalesce(json_agg(json_build_object('name', a.name, 'count', x.n) order by x.n desc), '[]')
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

    -- مساعدة فات ميعادها ولسه ماتسلّمتش — ده اللي محتاج تدخّل
    'aid_late', (select count(*) from aid_dues
                 where deleted_at is null and status = 'pending' and due_date < current_date),
    -- ومساعدات الشهر اللي لسه مستنية (ميعادها ما جاش)
    'aid_pending', (select count(*) from aid_dues
                    where deleted_at is null and status = 'pending' and due_date >= current_date),
    -- حالات معتمدة من غير خطة مساعدة خالص
    'aid_unplanned', (select count(*) from families f
                      where f.deleted_at is null and f.status = 'approved'
                        and not exists (select 1 from aid_plans p
                                        where p.family_id = f.id and p.deleted_at is null and p.status = 'active'))
  );
$$;

-- ------------------------------------------------------------
-- ٣) أي عضو يقدر يسند مهمة — والمسند له ممكن يكون أي حد في الفريق
--    (المدير من ضمنهم). اسم اللي أسند بيتسجّل، فمفيش مهمة مجهولة.
-- ------------------------------------------------------------
drop policy if exists task_insert on tasks;
create policy task_insert on tasks for insert to authenticated
  with check (is_member() and (assigned_by is null or assigned_by = auth.uid()));

drop policy if exists task_update on tasks;
create policy task_update on tasks for update to authenticated
  using (assignee_id = auth.uid() or assigned_by = auth.uid()
         or has_any_role(array['admin','supervisor']::app_role[]));

drop policy if exists task_read on tasks;
create policy task_read on tasks for select to authenticated using (
  deleted_at is null and (assignee_id = auth.uid() or assigned_by = auth.uid()
    or has_any_role(array['admin','supervisor','auditor']::app_role[])));

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

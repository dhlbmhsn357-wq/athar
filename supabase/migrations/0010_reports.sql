-- ============================================================
-- 0010: بيانات التقرير الشهري في استدعاء واحد
-- security invoker عشان الـ RLS تطبّق — كل واحد يشوف أرقام اللي يخصه،
-- والمراجع والمدير بيشوفوا الصورة كاملة.
-- ============================================================
create or replace function month_report(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  with bounds as (
    select to_date(p_period || '-01', 'YYYY-MM-DD') as a,
           (to_date(p_period || '-01', 'YYYY-MM-DD') + interval '1 month')::date as b
  )
  select json_build_object(
    'period', p_period,

    -- حركة الشهر
    'new_cases', (select count(*) from families, bounds
                  where deleted_at is null and created_at >= a and created_at < b),
    'approved_cases', (select count(*) from approval_requests, bounds
                       where entity_type = 'family' and status = 'approved'
                         and decided_at >= a and decided_at < b),
    'rejected_cases', (select count(*) from approval_requests, bounds
                       where entity_type = 'family' and status = 'rejected'
                         and decided_at >= a and decided_at < b),
    'assessments_done', (select count(*) from assessments, bounds
                         where deleted_at is null and visit_date >= a and visit_date < b),
    'tasks_done', (select count(*) from tasks, bounds
                   where deleted_at is null and status = 'done' and done_at >= a and done_at < b),

    -- الصورة الحالية
    'families_total', (select count(*) from families where deleted_at is null),
    'by_status', (select coalesce(json_object_agg(status, n), '{}') from
                   (select status, count(*) n from families where deleted_at is null group by status) s),
    'by_category', (select coalesce(json_agg(json_build_object('name', c.name, 'count', x.n) order by x.n desc), '[]')
                    from (select fc.category_id, count(*) n from family_categories fc
                          join families f on f.id = fc.family_id
                          where f.status = 'approved' and f.deleted_at is null group by 1) x
                    join categories c on c.id = x.category_id),
    'by_area', (select coalesce(json_agg(json_build_object('name', a2.name, 'count', x.n) order by x.n desc), '[]')
                from (select area_id, count(*) n from families
                      where status = 'approved' and deleted_at is null and area_id is not null group by 1) x
                join areas a2 on a2.id = x.area_id),

    -- أشد الحالات احتياجًا (للمتابعة)
    'top_need', (select coalesce(json_agg(json_build_object(
                    'code', code, 'name', head_name, 'score', need_score) order by need_score desc), '[]')
                 from (select code, head_name, need_score from families
                       where deleted_at is null and status = 'approved'
                       order by need_score desc limit 10) t)
  );
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

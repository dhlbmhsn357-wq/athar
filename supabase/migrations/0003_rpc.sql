-- ============================================================
-- 0003: دوال تستدعيها الواجهة
-- ============================================================

-- عدد أعضاء اللجنة (للنصاب بالنسبة)
create or replace function committee_size() returns int
language sql stable security definer set search_path = public as $$
  select count(distinct user_id)::int from user_roles where role = 'committee';
$$;

-- لوحة التحكم في استدعاء واحد. security invoker: الـ RLS بتطبق، فكل واحد يشوف أرقام اللي يخصه.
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
                    and status = 'approved' and next_review_at <= current_date)
  );
$$;

-- بعد البحث الاجتماعي: الحالة تبقى "قيد البحث" ومهام البحث المسندة للباحث تتقفل
create or replace function after_assessment() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update families set status = 'researching' where id = new.family_id and status = 'new';
  update tasks set status = 'done', done_at = now(), done_note = coalesce(done_note, 'تم البحث')
   where family_id = new.family_id and type = 'research' and assignee_id = new.researcher_id
     and status in ('new','in_progress');
  return new;
end $$;
create trigger assessments_after after insert on assessments
  for each row execute function after_assessment();

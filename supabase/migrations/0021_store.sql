-- ============================================================
-- 0021: المخزن والموارد
--
-- الجمعية بيوصلها حاجات مش فلوس: ثلاجة، غسالة، كراتين، ملابس، دوا —
-- وساعات من ناس مش متسجّلين كمتبرعين أصلًا. وكان مفيش حتة تقول:
-- عندنا إيه دلوقتي، جه منين، وراح لمين.
--
-- items و stock_moves كانوا موجودين من 0001 ومحدش بيكتب فيهم.
-- هنا بيتكمّلوا: تصنيف للصنف، ومصدر للحركة (متبرع مسجّل أو اسم
-- مكتوب)، والصرف بيتربط بالأسرة. وكل الكتابة من دوال، فالرصيد
-- مايبقاش سالب ومفيش حركة من غير اسم صاحبها.
--
-- والموارد المالية مش محتاجة أي تسجيل جديد: التبرعات بتدخل من شاشة
-- المتبرعين والمساعدات بتخرج من شاشة المساعدات، فالأرصدة بتتحسب
-- لوحدها. الصفحة بتجمّع الاتنين في مكان واحد.
-- ============================================================

alter table items add column if not exists category text;
alter table items add column if not exists note text;
alter table items add column if not exists deleted_at timestamptz;
alter table items add column if not exists created_by uuid references auth.users(id) default auth.uid();

alter table stock_moves add column if not exists donor_id uuid references donors(id);
alter table stock_moves add column if not exists source_name text;
alter table stock_moves add column if not exists family_id uuid references families(id);
alter table stock_moves add column if not exists note text;
alter table stock_moves add column if not exists deleted_at timestamptz;
alter table stock_moves add column if not exists est_value numeric(12,2) not null default 0;

create index if not exists stock_item_idx on stock_moves (item_id, created_at desc);

-- القراءة: اللي ليه علاقة بالمخزن أو بالمراجعة
drop policy if exists item_read on items;
create policy item_read on items for select to authenticated
  using (deleted_at is null and is_member());
drop policy if exists stock_read on stock_moves;
create policy stock_read on stock_moves for select to authenticated
  using (deleted_at is null and has_any_role(
    array['admin','treasurer','auditor','distributor','supervisor']::app_role[]));

-- item_write كانت "for all" يعني بتشتغل على SELECT كمان، والسياسات
-- بتتجمع بـ OR — فالمدير كان هيفضل شايف الصنف المحذوف. الكتابة من
-- الدوال بس، فالسياسة دي مالهاش لزمة أصلًا.
drop policy if exists item_write on items;

-- مفيش سياسة كتابة: الدوال بس
drop trigger if exists stock_moves_no_delete on stock_moves;
create trigger stock_moves_no_delete before delete on stock_moves
  for each row execute function forbid_delete();

-- ------------------------------------------------------------
-- الصنف: اسمه ووحدته وتصنيفه وقيمته التقديرية
-- ------------------------------------------------------------
create or replace function save_item(
  p_name text,
  p_unit text default 'قطعة',
  p_category text default null,
  p_est_value numeric default 0,
  p_note text default null,
  p_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare iid uuid; nm text;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'المخزن للمدير أو أمين الصندوق أو الموزّع';
  end if;
  nm := btrim(coalesce(p_name, ''));
  if nm = '' then raise exception 'اكتب اسم الصنف'; end if;
  if coalesce(p_est_value, 0) < 0 then raise exception 'القيمة مايصحّش تكون بالسالب'; end if;
  if exists (select 1 from items i where i.deleted_at is null and ar_norm(i.name) = ar_norm(nm)
               and (p_id is null or i.id <> p_id)) then
    raise exception 'فيه صنف بنفس الاسم بالفعل';
  end if;

  if p_id is null then
    insert into items (name, unit, category, est_value, note)
    values (nm, coalesce(nullif(btrim(p_unit), ''), 'قطعة'), nullif(btrim(p_category), ''),
            coalesce(p_est_value, 0), nullif(btrim(p_note), ''))
    returning id into iid;
  else
    update items set name = nm, unit = coalesce(nullif(btrim(p_unit), ''), 'قطعة'),
                     category = nullif(btrim(p_category), ''),
                     est_value = coalesce(p_est_value, 0), note = nullif(btrim(p_note), '')
     where id = p_id and deleted_at is null
    returning id into iid;
    if iid is null then raise exception 'الصنف مش موجود'; end if;
  end if;
  return iid;
end $$;

-- ------------------------------------------------------------
-- استلام: تبرع عيني داخل المخزن
-- المصدر إما متبرع مسجّل أو اسم مكتوب — واحد منهم لازم
-- ------------------------------------------------------------
create or replace function stock_in(
  p_item uuid,
  p_qty numeric,
  p_donor uuid default null,
  p_source text default null,
  p_note text default null,
  p_value numeric default null,
  p_expires date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الاستلام للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;
  if p_donor is null and coalesce(btrim(p_source), '') = '' then
    raise exception 'اكتب مين تبرع بيها — متبرع مسجّل أو اسم';
  end if;
  if p_donor is not null and not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;

  insert into stock_moves (item_id, qty, direction, donor_id, source_name, note,
                           est_value, expires_on, ref_type)
  values (p_item, p_qty, 'in', p_donor, nullif(btrim(p_source), ''), nullif(btrim(p_note), ''),
          coalesce(p_value, it.est_value * p_qty), p_expires, 'donation')
  returning id into mid;
  return mid;
end $$;

-- ------------------------------------------------------------
-- صرف: خروج من المخزن لأسرة — والرصيد ماينفعش ينزل تحت الصفر
-- ------------------------------------------------------------
create or replace function stock_out(
  p_item uuid,
  p_qty numeric,
  p_family uuid default null,
  p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; have numeric; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الصرف من المخزن للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;

  select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
    from stock_moves where item_id = p_item and deleted_at is null;
  if p_qty > have then
    raise exception 'المتاح في المخزن % % بس', to_char(have, 'FM999999990.##'), it.unit;
  end if;
  if p_family is not null and not exists (select 1 from families where id = p_family and deleted_at is null) then
    raise exception 'الحالة مش موجودة';
  end if;

  insert into stock_moves (item_id, qty, direction, family_id, note, ref_type)
  values (p_item, p_qty, 'out', p_family, nullif(btrim(p_note), ''), 'aid')
  returning id into mid;
  return mid;
end $$;

-- إلغاء حركة اتسجّلت غلط (حذف ناعم — الرصيد بيترجع)
create or replace function cancel_stock_move(p_move uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare m stock_moves; have numeric;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء حركة المخزن للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into m from stock_moves where id = p_move and deleted_at is null;
  if m.id is null then raise exception 'الحركة مش موجودة'; end if;

  -- لو هنلغي استلام، لازم الرصيد يفضل موجب بعده
  if m.direction = 'in' then
    select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
      from stock_moves where item_id = m.item_id and deleted_at is null and id <> p_move;
    if have < 0 then raise exception 'الكمية دي اتصرفت خلاص — مينفعش تلغي استلامها'; end if;
  end if;

  update stock_moves set deleted_at = now(), note = coalesce(note || ' · ', '') || 'اتلغت: ' || btrim(p_reason)
   where id = p_move;
end $$;

-- ------------------------------------------------------------
-- أرصدة المخزن
-- ------------------------------------------------------------
create or replace function stock_levels()
returns table (id uuid, name text, unit text, category text, est_value numeric,
               qty numeric, in_qty numeric, out_qty numeric, last_move timestamptz)
language sql stable security invoker set search_path = public as $$
  select i.id, i.name, i.unit, i.category, i.est_value,
         coalesce(sum(case when m.direction = 'in' then m.qty else -m.qty end), 0) as qty,
         coalesce(sum(case when m.direction = 'in' then m.qty else 0 end), 0) as in_qty,
         coalesce(sum(case when m.direction = 'out' then m.qty else 0 end), 0) as out_qty,
         max(m.created_at) as last_move
    from items i
    left join stock_moves m on m.item_id = i.id and m.deleted_at is null
   where i.deleted_at is null
   group by i.id, i.name, i.unit, i.category, i.est_value
   order by i.name;
$$;

-- ------------------------------------------------------------
-- ملخص الموارد: فلوس وعيني في مكان واحد
-- المنتظم = تبرع اتربط باستحقاق تعهد، واللي غيره لمرة واحدة
-- ------------------------------------------------------------
create or replace function resources_summary()
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'cash_total', (select coalesce(sum(balance), 0) from fund_balances),
    'funds', (select coalesce(json_agg(json_build_object(
                'name', name, 'kind', kind, 'balance', balance) order by name), '[]')
              from fund_balances),
    'donated_total', (select coalesce(sum(amount), 0) from donations where cancelled_reason is null),
    'spent_total', (select coalesce(sum(amount), 0) from disbursements where cancelled_reason is null),
    'regular_total', (select coalesce(sum(d.amount), 0) from donations d
                      where d.cancelled_reason is null
                        and exists (select 1 from donation_allocations a where a.donation_id = d.id)),
    'one_off_total', (select coalesce(sum(d.amount), 0) from donations d
                      where d.cancelled_reason is null
                        and not exists (select 1 from donation_allocations a where a.donation_id = d.id)),
    'regular_donors', (select count(distinct p.donor_id) from pledges p
                       where p.deleted_at is null and p.status = 'active'),
    'donors_total', (select count(*) from donors where deleted_at is null),
    'items_count', (select count(*) from items where deleted_at is null),
    'stock_value', (select coalesce(sum(x.qty * i.est_value), 0)
                    from items i join (
                      select item_id, sum(case when direction = 'in' then qty else -qty end) qty
                        from stock_moves where deleted_at is null group by item_id) x
                      on x.item_id = i.id
                    where i.deleted_at is null and x.qty > 0),
    'in_this_month', (select count(*) from stock_moves
                      where deleted_at is null and direction = 'in'
                        and created_at >= date_trunc('month', current_date))
  );
$$;

-- ------------------------------------------------------------
-- الصنف بقى نوع يتحذف ويرجع زي الباقي
-- ------------------------------------------------------------
create or replace function delete_record(p_entity text, p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare lbl text; n int; ts timestamptz := now(); have numeric;
begin
  if not has_role('admin') then raise exception 'الحذف للمدير بس'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الحذف'; end if;

  if p_entity = 'family' then
    select 'حالة ' || code || ' — ' || head_name into lbl
      from families where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'الحالة مش موجودة أو متحذوفة قبل كده'; end if;
    perform delete_family(p_id, p_note);

  elsif p_entity = 'document' then
    select 'مستند ' || kind into lbl from documents where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المستند مش موجود'; end if;
    perform remove_document(p_id, p_note);

  elsif p_entity = 'donor' then
    select 'متبرع — ' || name into lbl from donors where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المتبرع مش موجود أو متحذوف قبل كده'; end if;
    update pledges set deleted_at = ts, status = 'stopped'
     where donor_id = p_id and deleted_at is null;
    update donors set deleted_at = ts where id = p_id;

  elsif p_entity = 'member' then
    if p_id = auth.uid() then raise exception 'مينفعش تحذف حسابك انت'; end if;
    select 'عضو — ' || full_name into lbl from profiles where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'العضو مش موجود أو متحذوف قبل كده'; end if;
    select count(*) into n from user_roles ur join profiles p on p.id = ur.user_id
     where ur.role = 'admin' and p.is_active and p.deleted_at is null and p.id <> p_id;
    if n = 0 then raise exception 'ده آخر مدير — عيّن مدير تاني الأول'; end if;
    if exists (select 1 from tasks where assignee_id = p_id and deleted_at is null
                 and status not in ('done', 'cancelled')) then
      raise exception 'عليه مهام مفتوحة — حوّلها لحد تاني الأول';
    end if;
    update profiles set deleted_at = ts, is_active = false where id = p_id;

  elsif p_entity = 'volunteer' then
    select 'متطوع — ' || p.full_name into lbl
      from volunteers v join profiles p on p.id = v.profile_id
     where v.id = p_id and v.deleted_at is null;
    if lbl is null then raise exception 'المتطوع مش موجود أو متحذوف قبل كده'; end if;
    update volunteers set deleted_at = ts where id = p_id;

  elsif p_entity = 'task' then
    select 'مهمة — ' || title into lbl from tasks where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المهمة مش موجودة أو متحذوفة قبل كده'; end if;
    update tasks set deleted_at = ts where id = p_id;

  elsif p_entity = 'assessment' then
    select 'بحث ميداني — ' || to_char(visit_date, 'YYYY-MM-DD') into lbl
      from assessments where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'البحث مش موجود أو متحذوف قبل كده'; end if;
    update assessments set deleted_at = ts where id = p_id;

  elsif p_entity = 'aid_plan' then
    select 'مساعدة — ' || f.head_name into lbl
      from aid_plans a join families f on f.id = a.family_id
     where a.id = p_id and a.deleted_at is null;
    if lbl is null then raise exception 'الخطة مش موجودة أو متحذوفة قبل كده'; end if;
    if exists (select 1 from aid_dues where plan_id = p_id and status = 'delivered' and deleted_at is null) then
      raise exception 'فيه مساعدات اتسلّمت على الخطة دي — أوقفها بدل ما تحذفها';
    end if;
    update aid_dues set deleted_at = ts where plan_id = p_id and deleted_at is null;
    update aid_plans set deleted_at = ts, status = 'stopped' where id = p_id;

  elsif p_entity = 'item' then
    select 'صنف — ' || name into lbl from items where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'الصنف مش موجود أو متحذوف قبل كده'; end if;
    select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
      from stock_moves where item_id = p_id and deleted_at is null;
    if have > 0 then raise exception 'لسه فيه كمية في المخزن — اصرفها الأول'; end if;
    update items set deleted_at = ts where id = p_id;

  elsif p_entity = 'category' then
    select 'تصنيف — ' || name into lbl from categories where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'التصنيف مش موجود أو متحذوف قبل كده'; end if;
    if exists (select 1 from family_categories fc join families f on f.id = fc.family_id
                where fc.category_id = p_id and f.deleted_at is null) then
      raise exception 'فيه حالات متصنّفة بيه — غيّر تصنيفها الأول';
    end if;
    update categories set deleted_at = ts where id = p_id;

  elsif p_entity = 'area' then
    select 'منطقة — ' || name into lbl from areas where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'المنطقة مش موجودة أو متحذوفة قبل كده'; end if;
    if exists (select 1 from families where area_id = p_id and deleted_at is null) then
      raise exception 'فيه حالات في المنطقة دي — انقلها الأول';
    end if;
    if exists (select 1 from areas where parent_id = p_id and deleted_at is null) then
      raise exception 'فيه مناطق فرعية تحتها — احذفها الأول';
    end if;
    update areas set deleted_at = ts where id = p_id;

  else
    raise exception 'نوع سجل مش معروف: %', p_entity;
  end if;

  insert into deletions (entity, row_id, label, note, deleted_by, deleted_at)
  values (p_entity, p_id, lbl, btrim(p_note), auth.uid(), ts);
end $$;

create or replace function restore_record(p_entity text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d deletions;
begin
  if not has_role('admin') then raise exception 'الاسترجاع للمدير بس'; end if;

  select * into d from deletions
   where entity = p_entity and row_id = p_id and restored_at is null
   order by deleted_at desc limit 1;
  if d.id is null then raise exception 'السجل ده مش في المحذوفات'; end if;

  if p_entity = 'family' then
    begin
      perform restore_family(p_id);
    exception when unique_violation then
      raise exception 'فيه حالة تانية اتسجلت بنفس الرقم القومي — راجعها الأول';
    end;
  elsif p_entity = 'document' then
    update documents set deleted_at = null where id = p_id;
  elsif p_entity = 'donor' then
    update donors set deleted_at = null where id = p_id;
    update pledges set deleted_at = null, status = 'active'
     where donor_id = p_id and deleted_at = d.deleted_at;
  elsif p_entity = 'member' then
    begin
      update profiles set deleted_at = null, is_active = true where id = p_id;
    exception when unique_violation then
      raise exception 'فيه عضو تاني بنفس اسم المستخدم — غيّره الأول';
    end;
  elsif p_entity = 'volunteer' then
    update volunteers set deleted_at = null where id = p_id;
  elsif p_entity = 'task' then
    update tasks set deleted_at = null where id = p_id;
  elsif p_entity = 'assessment' then
    update assessments set deleted_at = null where id = p_id;
  elsif p_entity = 'aid_plan' then
    update aid_plans set deleted_at = null, status = 'active' where id = p_id;
    update aid_dues set deleted_at = null where plan_id = p_id and deleted_at = d.deleted_at;
  elsif p_entity = 'item' then
    update items set deleted_at = null where id = p_id;
  elsif p_entity = 'category' then
    update categories set deleted_at = null where id = p_id;
  elsif p_entity = 'area' then
    update areas set deleted_at = null where id = p_id;
  else
    raise exception 'نوع سجل مش معروف: %', p_entity;
  end if;

  update deletions set restored_at = now(), restored_by = auth.uid() where id = d.id;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

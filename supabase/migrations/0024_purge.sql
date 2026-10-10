-- ============================================================
-- 0024: الحذف النهائي من سلة المحذوفات
--
-- الحذف في المنصة ناعم عن قصد: السطر بيفضل عشان السجل والمراجعة.
-- بس ساعات بيبقى فيه سطر اتسجّل غلط ومحدش عايزه يفضل للأبد
-- (تجربة، أو بيانات اتكتبت خطأ)، فالمدير بقى يقدر يمسحه نهائي
-- من سلة المحذوفات.
--
-- الشروط اللي بتحمي السجل:
--  • المدير بس.
--  • السطر لازم يكون متحذوف (موجود في سلة المحذوفات).
--  • أي سطر عليه حركة فلوس — تبرع أو صرف — مابيتمسحش نهائي أبدًا.
--  • الأعضاء مابيتمسحوش نهائي: اسمهم مربوط بتصويت اللجنة وسجل
--    التدقيق، ومسحه بيكسر السجل.
--  • والمسح نفسه بيتسجّل في سلة المحذوفات (مين وإمتى).
-- ============================================================

alter table deletions add column if not exists purged_at timestamptz;
alter table deletions add column if not exists purged_by uuid references profiles(id);

-- ------------------------------------------------------------
-- forbid_delete بتمنع الحذف النهائي لجداول الفلوس. بتفضل زي ما هي
-- لكل الناس، وبتسمح جوه purge_record بس (الفلاج محلي للمعاملة
-- ومابيعيشش بعدها).
-- ------------------------------------------------------------
create or replace function forbid_delete() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('athar.purge', true), '') = 'on' then return old; end if;
  raise exception 'الحذف النهائي غير مسموح لهذا السجل — استخدم الإلغاء مع ذكر السبب';
end $$;

-- ------------------------------------------------------------
-- المسح النهائي
-- ------------------------------------------------------------
create or replace function purge_record(p_entity text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d deletions;
begin
  if not has_role('admin') then raise exception 'المسح النهائي للمدير بس'; end if;

  select * into d from deletions
   where entity = p_entity and row_id = p_id and restored_at is null and purged_at is null
   order by deleted_at desc limit 1;
  if d.id is null then raise exception 'السجل ده مش في المحذوفات'; end if;

  if p_entity = 'member' then
    raise exception 'الأعضاء مابيتمسحوش نهائي — اسمهم مربوط بالتصويت وسجل التدقيق';
  end if;

  perform set_config('athar.purge', 'on', true);

  if p_entity = 'family' then
    if exists (select 1 from disbursements where family_id = p_id) then
      raise exception 'فيه مساعدات اتصرفت للحالة دي — مينفعش تتمسح';
    end if;
    update tasks set family_id = null where family_id = p_id;
    update stock_moves set family_id = null where family_id = p_id;
    delete from approvals where request_id in
      (select id from approval_requests where entity_type = 'family' and entity_id = p_id);
    delete from approval_requests where entity_type = 'family' and entity_id = p_id;
    delete from aid_dues where family_id = p_id;
    delete from aid_plans where family_id = p_id;
    delete from assessments where family_id = p_id;
    delete from documents where owner_type = 'family' and owner_id = p_id;
    delete from family_categories where family_id = p_id;
    delete from family_members where family_id = p_id;
    delete from families where id = p_id;

  elsif p_entity = 'donor' then
    if exists (select 1 from donations where donor_id = p_id) then
      raise exception 'فيه تبرعات مسجّلة من المتبرع ده — مينفعش يتمسح';
    end if;
    delete from pledge_dues where pledge_id in (select id from pledges where donor_id = p_id);
    delete from pledges where donor_id = p_id;
    update stock_moves set donor_id = null where donor_id = p_id;
    delete from donors where id = p_id;

  elsif p_entity = 'aid_plan' then
    if exists (select 1 from aid_dues where plan_id = p_id and paid_amount > 0) then
      raise exception 'فيه مساعدات اتسلّمت على الخطة دي — مينفعش تتمسح';
    end if;
    delete from aid_dues where plan_id = p_id;
    delete from aid_plans where id = p_id;

  elsif p_entity = 'item' then
    if exists (select 1 from stock_moves where item_id = p_id) then
      raise exception 'فيه حركة مخزن على الصنف ده — مينفعش يتمسح';
    end if;
    delete from items where id = p_id;

  elsif p_entity = 'task' then
    delete from tasks where id = p_id;
  elsif p_entity = 'assessment' then
    delete from assessments where id = p_id;
  elsif p_entity = 'volunteer' then
    delete from volunteers where id = p_id;
  elsif p_entity = 'document' then
    delete from documents where id = p_id;
  elsif p_entity = 'category' then
    delete from family_categories where category_id = p_id;
    delete from categories where id = p_id;
  elsif p_entity = 'area' then
    if exists (select 1 from families where area_id = p_id) then
      raise exception 'فيه حالات مربوطة بالمنطقة دي — مينفعش تتمسح';
    end if;
    update profiles set area_id = null where area_id = p_id;
    update areas set parent_id = null where parent_id = p_id;
    delete from areas where id = p_id;
  else
    raise exception 'النوع ده مابيتمسحش نهائي: %', p_entity;
  end if;

  perform set_config('athar.purge', 'off', true);

  update deletions set purged_at = now(), purged_by = auth.uid() where id = d.id;
end $$;

-- سلة المحذوفات: اللي اتمسح نهائي مايظهرش
create or replace function deleted_records()
returns table (entity text, row_id uuid, label text, note text,
               deleted_at timestamptz, deleted_by_name text)
language sql stable security definer set search_path = public as $$
  select d.entity, d.row_id, d.label, d.note, d.deleted_at, p.full_name
    from deletions d left join profiles p on p.id = d.deleted_by
   where d.restored_at is null and d.purged_at is null
     and has_any_role(array['admin','auditor']::app_role[])
   order by d.deleted_at desc
   limit 200;
$$;

create or replace function restore_record(p_entity text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare d deletions;
begin
  if not has_role('admin') then raise exception 'الاسترجاع للمدير بس'; end if;

  select * into d from deletions
   where entity = p_entity and row_id = p_id and restored_at is null and purged_at is null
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

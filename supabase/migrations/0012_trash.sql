-- ============================================================
-- 0012: حذف واسترجاع لكل السجلات — سلة محذوفات حقيقية
--
-- 0006 عمل حذف للحالات والمستندات بس، والاسترجاع كان من SQL Editor.
-- هنا بقى لكل حاجة: متبرع، عضو، متطوع، مهمة، منطقة، تقييم، حالة،
-- مستند. الحذف ناعم دايمًا — السطر بيفضل في القاعدة وبيختفي من
-- الشاشات — ومعاه سبب مكتوب ومين عمله وإمتى، وينفع يترجّع بضغطة.
--
-- الفلوس مستثناة: التبرع المسجّل والصرف مابيتحذفوش، بيتلغوا بسبب
-- (cancel_donation) عشان الرصيد يفضل متطابق مع الورق.
-- ============================================================

-- ------------------------------------------------------------
-- 1) الحساب المحذوف يفقد صلاحياته فورًا
--    الدوال دي كانت بتبص على is_active بس، فالعضو المحذوف كان
--    هيفضل معاه كل صلاحياته لحد ما حد يوقفه يدوي.
-- ------------------------------------------------------------
create or replace function has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = r
                   and p.is_active and p.deleted_at is null);
$$;

create or replace function has_any_role(rs app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and ur.role = any(rs)
                   and p.is_active and p.deleted_at is null);
$$;

create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_roles ur join profiles p on p.id = ur.user_id
                 where ur.user_id = auth.uid() and p.is_active and p.deleted_at is null);
$$;

-- اللجنة: المحذوف مايتحسبش في النصاب، زي الموقوف بالظبط
create or replace function committee_size() returns int
language sql stable security definer set search_path = public as $$
  select count(distinct ur.user_id)::int from user_roles ur join profiles p on p.id = ur.user_id
   where ur.role = 'committee' and p.is_active and p.deleted_at is null;
$$;

-- ------------------------------------------------------------
-- 2) سجل الحذف: السبب ومين عمله، ومنه بتتبني شاشة المحذوفات
-- ------------------------------------------------------------
create table if not exists deletions (
  id bigserial primary key,
  entity text not null,
  row_id uuid not null,
  label text not null,                 -- وصف مقروء اتسجّل وقت الحذف
  note text not null,
  deleted_by uuid references profiles(id),
  deleted_at timestamptz not null default now(),
  restored_at timestamptz,
  restored_by uuid references profiles(id)
);
create index if not exists deletions_open_idx on deletions (entity, row_id) where restored_at is null;
create index if not exists deletions_recent_idx on deletions (deleted_at desc);

alter table deletions enable row level security;
drop policy if exists del_read on deletions;
create policy del_read on deletions for select to authenticated
  using (has_any_role(array['admin','auditor']::app_role[]));
-- مفيش سياسة كتابة: السطر بيتكتب من الدوال اللي تحت بس
revoke all on deletions from anon;

-- ------------------------------------------------------------
-- 3) الحذف
-- ------------------------------------------------------------
create or replace function delete_record(p_entity text, p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare lbl text; n int; ts timestamptz := now();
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
    -- تعهداته بتتوقف معاه عشان مايتولدش ليه استحقاق الشهر الجاي.
    -- التبرعات المسجّلة بتفضل زي ما هي — دي فلوس اتسلمت فعلًا.
    update pledges set deleted_at = ts, status = 'stopped'
     where donor_id = p_id and deleted_at is null;

    update donors set deleted_at = ts where id = p_id;

  elsif p_entity = 'member' then
    if p_id = auth.uid() then raise exception 'مينفعش تحذف حسابك انت'; end if;
    select 'عضو — ' || full_name into lbl from profiles where id = p_id and deleted_at is null;
    if lbl is null then raise exception 'العضو مش موجود أو متحذوف قبل كده'; end if;
    -- آخر مدير مايتحذفش، وإلا الجمعية تقفل على نفسها
    select count(*) into n from user_roles ur join profiles p on p.id = ur.user_id
     where ur.role = 'admin' and p.is_active and p.deleted_at is null and p.id <> p_id;
    if n = 0 then raise exception 'ده آخر مدير — عيّن مدير تاني الأول'; end if;
    if exists (select 1 from tasks where assignee_id = p_id and deleted_at is null
                 and status not in ('done', 'cancelled')) then
      raise exception 'عليه مهام مفتوحة — حوّلها لحد تاني الأول';
    end if;
    -- الإيقاف جنب الحذف: has_role بتبص على الاتنين، والدخول بيترفض فورًا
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

-- ------------------------------------------------------------
-- 4) الاسترجاع
-- ------------------------------------------------------------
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
    -- لو اتسجلت أسرة تانية بنفس الرقم القومي بعد الحذف، الفهرس الفريد
    -- هيرفض الاسترجاع — وده صح، بس الرسالة لازم تبقى مفهومة
    begin
      perform restore_family(p_id);
    exception when unique_violation then
      raise exception 'فيه حالة تانية اتسجلت بنفس الرقم القومي — راجعها الأول';
    end;

  elsif p_entity = 'document' then
    update documents set deleted_at = null where id = p_id;

  elsif p_entity = 'donor' then
    update donors set deleted_at = null where id = p_id;
    -- التعهدات اللي اتوقفت مع الحذف بالظبط بترجع معاه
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

  elsif p_entity = 'area' then
    update areas set deleted_at = null where id = p_id;

  else
    raise exception 'نوع سجل مش معروف: %', p_entity;
  end if;

  update deletions set restored_at = now(), restored_by = auth.uid() where id = d.id;
end $$;

-- ------------------------------------------------------------
-- 5) شاشة المحذوفات
-- ------------------------------------------------------------
create or replace function deleted_records()
returns table (entity text, row_id uuid, label text, note text,
               deleted_at timestamptz, deleted_by_name text)
language sql stable security definer set search_path = public as $$
  select d.entity, d.row_id, d.label, d.note, d.deleted_at, p.full_name
    from deletions d left join profiles p on p.id = d.deleted_by
   where d.restored_at is null
     and has_any_role(array['admin','auditor']::app_role[])
   order by d.deleted_at desc
   limit 200;
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

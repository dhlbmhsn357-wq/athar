-- ============================================================
-- 0018: المساعدات الشهرية ومتابعة التسليم
--
-- جدول aid_plans كان موجود من 0001 ومحدش بيكتب فيه، ومفيش حتة
-- في المنصة بتقول: الأسرة دي بتاخد إيه كل شهر، وإمتى، ومين سلّمها.
--
-- الفكرة نفس فكرة تعهدات المتبرعين بالظبط عشان الناس تتعلّم حاجة
-- واحدة: خطة ثابتة للأسرة، وكل شهر بيتولّد منها "استحقاق"،
-- والاستحقاق بيتقفل لما حد يسلّمه فعلًا.
--
-- كل الكتابة بتمر من دوال هنا — مفيش طريق تاني يكتب في جداول
-- المساعدات، فالصلاحيات والتسجيل مايتخطّاش.
-- ============================================================

alter table aid_plans add column if not exists due_day smallint;
alter table aid_plans add column if not exists status text not null default 'active';
alter table aid_plans add column if not exists note text;
do $$ begin
  alter table aid_plans add constraint aid_plans_due_day_check check (due_day between 1 and 31);
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------
-- استحقاق المساعدة: سطر لكل خطة في كل شهر
-- ------------------------------------------------------------
create table if not exists aid_dues (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references aid_plans(id),
  family_id uuid not null references families(id),
  period text not null,                        -- 2026-10
  due_date date not null,
  amount numeric(12,2) not null default 0,
  status delivery_status not null default 'pending',
  delivered_at timestamptz,
  delivered_by uuid references profiles(id),   -- مين سلّم فعلًا
  note text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) default auth.uid(),
  deleted_at timestamptz,
  unique (plan_id, period)
);
create index if not exists aid_dues_period_idx on aid_dues (period, status);
create index if not exists aid_dues_family_idx on aid_dues (family_id, period desc);

alter table aid_dues enable row level security;
drop policy if exists aid_due_read on aid_dues;
create policy aid_due_read on aid_dues for select to authenticated
  using (deleted_at is null and (
    has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[])
    or can_see_family(family_id)));
-- مفيش سياسة كتابة: الدوال اللي تحت بس
drop trigger if exists aid_dues_no_delete on aid_dues;
create trigger aid_dues_no_delete before delete on aid_dues
  for each row execute function forbid_delete();
drop trigger if exists aid_dues_audit on aid_dues;
create trigger aid_dues_audit after insert or update on aid_dues
  for each row execute function audit_trigger();

-- الخطة نفسها: المدير وأمين الصندوق بيقروا ويكتبوا، والموزّع بيقرا
drop policy if exists aid_read on aid_plans;
create policy aid_read on aid_plans for select to authenticated
  using (deleted_at is null and (
    has_any_role(array['admin','treasurer','auditor','committee','distributor']::app_role[])
    or can_see_family(family_id)));
drop policy if exists aid_write on aid_plans;
-- الكتابة من الدوال بس برضه
drop trigger if exists aid_plans_no_delete on aid_plans;
create trigger aid_plans_no_delete before delete on aid_plans
  for each row execute function forbid_delete();

-- ------------------------------------------------------------
-- خطة مساعدة للأسرة: إضافة أو تعديل
-- ------------------------------------------------------------
create or replace function save_aid_plan(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_due_day smallint default 1,
  p_fund uuid default null,
  p_note text default null,
  p_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare pid uuid; fam families;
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

  if p_id is null then
    if exists (select 1 from aid_plans
                where family_id = p_family and deleted_at is null and status = 'active') then
      raise exception 'الأسرة دي عندها خطة مساعدة شغالة — عدّلها أو أوقفها الأول';
    end if;
    insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note)
    values (p_family, p_type, coalesce(p_amount, 0), 'monthly', coalesce(p_due_day, 1), p_fund, nullif(btrim(p_note), ''))
    returning id into pid;
  else
    update aid_plans
       set aid_type = p_type, amount = coalesce(p_amount, 0),
           due_day = coalesce(p_due_day, 1), fund_id = p_fund,
           note = nullif(btrim(p_note), ''), updated_at = now()
     where id = p_id and deleted_at is null
    returning id into pid;
    if pid is null then raise exception 'الخطة مش موجودة'; end if;
  end if;
  return pid;
end $$;

-- إيقاف الخطة: المساعدة بتقف من الشهر الجاي، واللي اتسلّم يفضل مسجّل
create or replace function stop_aid_plan(p_plan uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إيقاف المساعدة للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الإيقاف'; end if;
  update aid_plans
     set status = 'stopped', end_date = current_date,
         note = 'اتوقفت: ' || btrim(p_note), updated_at = now()
   where id = p_plan and deleted_at is null and status = 'active';
  if not found then raise exception 'الخطة مش موجودة أو متوقفة بالفعل'; end if;
  -- الاستحقاقات اللي لسه ماتسلّمتش في الشهر ده بتتلغي معاها
  update aid_dues set status = 'failed', note = coalesce(note || ' · ', '') || 'اتوقفت الخطة'
   where plan_id = p_plan and status = 'pending' and deleted_at is null;
end $$;

-- ------------------------------------------------------------
-- استحقاقات الشهر: سطر لكل خطة شغالة. بتتنادى أكتر من مرة من غير تكرار.
-- ------------------------------------------------------------
create or replace function generate_aid_dues(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare first_day date; last_day date; n int;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'توليد استحقاقات الشهر للمدير أو أمين الصندوق';
  end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;

  first_day := to_date(p_period || '-01', 'YYYY-MM-DD');
  last_day := (first_day + interval '1 month - 1 day')::date;

  insert into aid_dues (plan_id, family_id, period, due_date, amount)
  select p.id, p.family_id, p_period,
         first_day + (least(coalesce(p.due_day, 1), extract(day from last_day)::int) - 1),
         p.amount
    from aid_plans p
    join families f on f.id = p.family_id
   where p.deleted_at is null and p.status = 'active' and p.frequency = 'monthly'
     and f.deleted_at is null and f.status = 'approved'
     and p.start_date <= last_day
     and (p.end_date is null or p.end_date >= first_day)
  on conflict (plan_id, period) do nothing;

  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------
-- تسجيل التسليم: مين سلّم وإمتى
-- ------------------------------------------------------------
create or replace function deliver_aid(
  p_due uuid,
  p_by uuid default null,
  p_at timestamptz default now(),
  p_note text default null
) returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues; who uuid;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'تسجيل التسليم للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.status = 'delivered' then raise exception 'اتسلّم بالفعل'; end if;

  -- الموزّع بيسجّل باسمه هو بس، والمدير يقدر يسجّل باسم حد تاني
  who := coalesce(p_by, auth.uid());
  if who <> auth.uid() and not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تقدر تسجّل التسليم باسمك انت بس';
  end if;
  if not exists (select 1 from profiles where id = who and deleted_at is null and is_active) then
    raise exception 'اللي سلّم لازم يكون عضو نشط';
  end if;

  update aid_dues
     set status = 'delivered', delivered_at = coalesce(p_at, now()),
         delivered_by = who, note = nullif(btrim(p_note), '')
   where id = p_due;
end $$;

-- ما اتسلّمش: بسبب مكتوب، والسطر بيفضل في الكشف
create or replace function fail_aid(p_due uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'تعديل الاستحقاق للمدير أو أمين الصندوق أو الموزّع';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب السبب'; end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.status = 'delivered' then raise exception 'اتسلّم خلاص — مينفعش ترجّعه'; end if;
  update aid_dues set status = 'failed', note = btrim(p_note) where id = p_due;
end $$;

-- ------------------------------------------------------------
-- ملخص الشهر — security invoker عشان كل واحد يشوف اللي يخصه
-- ------------------------------------------------------------
create or replace function aid_month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'period', p_period,
    'families', (select count(*) from aid_dues where period = p_period and deleted_at is null),
    'due_total', (select coalesce(sum(amount), 0) from aid_dues where period = p_period and deleted_at is null),
    'delivered', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'delivered'),
    'delivered_total', (select coalesce(sum(amount), 0) from aid_dues
                         where period = p_period and deleted_at is null and status = 'delivered'),
    'pending', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'pending'),
    'failed', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'failed'),
    'late', (select count(*) from aid_dues
              where period = p_period and deleted_at is null and status = 'pending' and due_date < current_date)
  );
$$;

-- ------------------------------------------------------------
-- الحذف: الخطة والاستحقاق بقوا أنواع تتحذف وترجع زي الباقي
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

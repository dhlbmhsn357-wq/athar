-- ============================================================
-- 0020: المساعدة بتتخصم من الصندوق فعلًا + تسليم جزئي + مساعدة لمرة واحدة
--
-- أهم حاجة هنا: تسجيل التسليم كان بيغيّر حالة الاستحقاق بس ومابيلمسش
-- الفلوس. يعني رصيد الصندوق كان بيزيد بالتبرعات ومابينقصش بالمساعدات —
-- رقم غلط في الشاشة والتقرير. دلوقتي كل تسليم فيه مبلغ بيكتب سطر صرف
-- (disbursement) على الصندوق، وده اللي view الأرصدة بتطرحه.
--
-- وكمان:
--  • تسليم جزئي: ممكن تسلّم جزء النهارده والباقي بعدين.
--  • إلغاء تسليم: بيلغي الصرف ويرجّع الرصيد والاستحقاق زي ما كان.
--  • مساعدة لمرة واحدة: مش كل حالة ليها استحقاق شهري.
-- ============================================================

alter table aid_dues add column if not exists paid_amount numeric(12,2) not null default 0;
alter table aid_dues add column if not exists fund_id uuid references funds(id);
alter table disbursements add column if not exists aid_due_id uuid references aid_dues(id);
create index if not exists disb_aid_due_idx on disbursements (aid_due_id) where aid_due_id is not null;

-- الصرف بقى بيتكتب من دوال المساعدات كمان، فالقراءة لازم توصل للموزّع
drop policy if exists disb_read on disbursements;
create policy disb_read on disbursements for select to authenticated
  using (has_any_role(array['admin','treasurer','committee','auditor','distributor']::app_role[]));

-- ------------------------------------------------------------
-- الصندوق المناسب للمساعدة: اللي على الخطة، وإلا الصدقات العامة
-- ------------------------------------------------------------
create or replace function aid_fund(p_plan uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select fund_id from aid_plans where id = p_plan),
    (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));
$$;

-- ------------------------------------------------------------
-- تسجيل التسليم — كامل أو جزئي، وبيخصم من الصندوق
-- النسخة القديمة (٤ معاملات) لازم تتشال، وإلا الاستدعاء يبقى ملخبط
-- ------------------------------------------------------------
drop function if exists deliver_aid(uuid, uuid, timestamptz, text);

create or replace function deliver_aid(
  p_due uuid,
  p_by uuid default null,
  p_at timestamptz default now(),
  p_note text default null,
  p_amount numeric default null
) returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues; who uuid; pay numeric; rest numeric; fund uuid;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'تسجيل التسليم للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.status = 'delivered' then raise exception 'اتسلّم بالكامل بالفعل'; end if;

  -- الموزّع بيسجّل باسمه هو بس، والمدير يقدر يسجّل باسم حد تاني
  who := coalesce(p_by, auth.uid());
  if who <> auth.uid() and not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تقدر تسجّل التسليم باسمك انت بس';
  end if;
  if not exists (select 1 from profiles where id = who and deleted_at is null and is_active) then
    raise exception 'اللي سلّم لازم يكون عضو نشط';
  end if;

  rest := d.amount - d.paid_amount;

  -- مساعدة عينية (من غير مبلغ): بتتقفل من غير أي حركة فلوس
  if d.amount = 0 then
    update aid_dues
       set status = 'delivered', delivered_at = coalesce(p_at, now()),
           delivered_by = who, note = nullif(btrim(p_note), '')
     where id = p_due;
    return;
  end if;

  pay := coalesce(p_amount, rest);
  if pay <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if pay > rest then
    raise exception 'المبلغ أكبر من المتبقي (%)', to_char(rest, 'FM999999990.00');
  end if;

  fund := aid_fund(d.plan_id);
  if fund is null then raise exception 'مفيش صندوق متسجّل — ضيف صندوق الأول'; end if;

  -- ده السطر اللي بيخلّي رصيد الصندوق ينقص فعلًا
  insert into disbursements (fund_id, amount, kind, family_id, aid_due_id,
                             requested_by, paid_by, paid_at, created_by)
  values (fund, pay, 'monthly_aid', d.family_id, d.id,
          auth.uid(), who, coalesce(p_at, now()), auth.uid());

  update aid_dues
     set paid_amount = d.paid_amount + pay,
         fund_id = fund,
         status = case when d.paid_amount + pay >= d.amount then 'delivered'::delivery_status
                       else 'pending'::delivery_status end,
         delivered_at = coalesce(p_at, now()),
         delivered_by = who,
         note = nullif(btrim(p_note), '')
   where id = p_due;
end $$;

-- ------------------------------------------------------------
-- إلغاء تسليم: بيرجّع الفلوس للصندوق والاستحقاق لحالته
-- (الصرف مابيتحذفش — بيتلغي بسبب، زي كل الفلوس في المنصة)
-- ------------------------------------------------------------
create or replace function cancel_aid_delivery(p_due uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare d aid_dues;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء التسليم للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into d from aid_dues where id = p_due and deleted_at is null;
  if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
  if d.paid_amount = 0 and d.status <> 'delivered' then raise exception 'مفيش تسليم مسجّل عشان يتلغي'; end if;

  update disbursements set cancelled_reason = btrim(p_reason)
   where aid_due_id = p_due and cancelled_reason is null;

  update aid_dues
     set paid_amount = 0, status = 'pending', delivered_at = null, delivered_by = null,
         note = 'اتلغى التسليم: ' || btrim(p_reason)
   where id = p_due;
end $$;

-- ------------------------------------------------------------
-- الخطة الشهرية: القيد "خطة واحدة شغالة" يخص الشهري بس،
-- عشان المساعدات اللي لمرة واحدة ما تتمنعش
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
  end if;
  return pid;
end $$;

-- ------------------------------------------------------------
-- مساعدة لمرة واحدة: مش كل حالة ليها استحقاق شهري
-- بتتسجّل كخطة frequency = once (التوليد الشهري بيعدّيها)
-- ومعاها استحقاق واحد جاهز للتسليم
-- ------------------------------------------------------------
create or replace function add_one_off_aid(
  p_family uuid,
  p_type aid_type,
  p_amount numeric,
  p_fund uuid default null,
  p_note text default null,
  p_date date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare fam families; pid uuid; did uuid; on_day date;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'صرف المساعدات للمدير أو أمين الصندوق';
  end if;
  select * into fam from families where id = p_family and deleted_at is null;
  if fam.id is null then raise exception 'الحالة مش موجودة'; end if;
  if fam.status <> 'approved' then
    raise exception 'الحالة لازم تكون معتمدة الأول';
  end if;
  if coalesce(p_amount, 0) < 0 then raise exception 'المبلغ مايصحّش يكون بالسالب'; end if;

  on_day := coalesce(p_date, current_date);

  insert into aid_plans (family_id, aid_type, amount, frequency, due_day, fund_id, note,
                         start_date, end_date, status)
  values (p_family, p_type, coalesce(p_amount, 0), 'once', extract(day from on_day)::smallint,
          p_fund, nullif(btrim(p_note), ''), on_day, on_day, 'active')
  returning id into pid;

  insert into aid_dues (plan_id, family_id, period, due_date, amount)
  values (pid, p_family, to_char(on_day, 'YYYY-MM'), on_day, coalesce(p_amount, 0))
  returning id into did;

  return did;
end $$;

-- ------------------------------------------------------------
-- ملخص الشهر: بقى يفرّق بين المتسلّم كامل والمتسلّم جزء
-- ------------------------------------------------------------
create or replace function aid_month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'period', p_period,
    'families', (select count(*) from aid_dues where period = p_period and deleted_at is null),
    'due_total', (select coalesce(sum(amount), 0) from aid_dues where period = p_period and deleted_at is null),
    'delivered', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'delivered'),
    'delivered_total', (select coalesce(sum(paid_amount), 0) from aid_dues
                         where period = p_period and deleted_at is null),
    'partial', (select count(*) from aid_dues where period = p_period and deleted_at is null
                 and status = 'pending' and paid_amount > 0),
    'pending', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'pending'),
    'failed', (select count(*) from aid_dues where period = p_period and deleted_at is null and status = 'failed'),
    'late', (select count(*) from aid_dues
              where period = p_period and deleted_at is null and status = 'pending' and due_date < current_date)
  );
$$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

-- ============================================================
-- 0009: المتبرعين والتحصيل الشهري (المرحلة ٢)
--
-- الجداول كانت موجودة من 0001 ومحدش بيكتب فيها. بدل ما نفتح سياسات
-- كتابة على pledge_dues و donation_allocations، كل الكتابة بتمر من
-- دوال هنا بتتحقق من الدور وبتعمل كل خطوات العملية في معاملة واحدة.
-- النتيجة أضيق: مفيش طريق تاني يكتب في جداول الفلوس غير الدوال دي.
-- ============================================================

-- اسم الجمعية — بيظهر في الإيصالات ورسايل التذكير والتقارير
insert into settings (key, value) values ('org_name', '"الجمعية الخيرية"')
on conflict (key) do nothing;

-- ------------------------------------------------------------
-- استحقاقات الشهر: سطر لكل تعهد شهري نشط
-- الدالة تتنادى أكتر من مرة من غير ما تكرّر (on conflict do nothing)
-- ------------------------------------------------------------
create or replace function generate_month_dues(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare first_day date; last_day date; n int;
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'توليد استحقاقات الشهر لمسؤول المتبرعين أو الخزينة';
  end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;

  first_day := to_date(p_period || '-01', 'YYYY-MM-DD');
  last_day := (first_day + interval '1 month - 1 day')::date;

  insert into pledge_dues (pledge_id, period, due_date, expected_amount)
  select p.id, p_period,
         -- يوم الاستحقاق، وبنقصّه لو الشهر أقصر (٣٠ في فبراير مثلًا)
         first_day + (least(coalesce(p.due_day, 1), extract(day from last_day)::int) - 1),
         p.amount
    from pledges p
   where p.deleted_at is null and p.status = 'active' and p.frequency = 'monthly'
     and p.start_date <= last_day
     and (p.end_date is null or p.end_date >= first_day)
  on conflict (pledge_id, period) do nothing;

  get diagnostics n = row_count;
  return n;
end $$;

-- ------------------------------------------------------------
-- تسجيل تحصيل: التبرع + ربطه بالاستحقاق + تحديث حالته، عملية واحدة
-- p_due فاضية = تبرع لمرة واحدة من غير تعهد
-- ------------------------------------------------------------
create or replace function record_donation(
  p_donor uuid,
  p_amount numeric,
  p_method pay_method,
  p_due uuid default null,
  p_received_at timestamptz default now(),
  p_fund uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare d pledge_dues; pl pledges; fund uuid; don uuid; paid numeric;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تسجيل التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if p_donor is null or not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;

  if p_due is not null then
    select * into d from pledge_dues where id = p_due;
    if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
    if d.status = 'paid' then raise exception 'الاستحقاق ده متحصّل بالكامل'; end if;
    select * into pl from pledges where id = d.pledge_id;
    if pl.donor_id <> p_donor then raise exception 'الاستحقاق ده لمتبرع تاني'; end if;
    fund := pl.fund_id;
  end if;

  -- الصندوق: من التعهد، أو اللي اتبعت، أو صندوق الصدقات العامة
  fund := coalesce(fund, p_fund, (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));
  if fund is null then raise exception 'مفيش صندوق متسجّل — ضيف صندوق من الإعدادات'; end if;

  insert into donations (donor_id, amount, method, received_at, received_by, fund_id, created_by)
  values (p_donor, p_amount, p_method, coalesce(p_received_at, now()), auth.uid(), fund, auth.uid())
  returning id into don;

  if p_due is not null then
    insert into donation_allocations (donation_id, due_id, amount) values (don, p_due, p_amount);
    paid := d.paid_amount + p_amount;
    update pledge_dues
       set paid_amount = paid,
           status = case when paid >= d.expected_amount then 'paid'::due_status else 'partial'::due_status end
     where id = p_due;
  end if;

  return don;
end $$;

-- ------------------------------------------------------------
-- إلغاء تحصيل اتسجّل بالغلط — مفيش حذف، إلغاء بسبب والمبلغ بيرجع
-- ------------------------------------------------------------
create or replace function cancel_donation(p_donation uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare don donations; a donation_allocations; paid numeric; d pledge_dues;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into don from donations where id = p_donation;
  if don.id is null then raise exception 'التحصيل مش موجود'; end if;
  if don.cancelled_reason is not null then raise exception 'ملغي بالفعل'; end if;

  update donations set cancelled_reason = btrim(p_reason) where id = p_donation;

  -- نرجّع المبلغ على الاستحقاق لو كان مربوط بواحد
  for a in select * from donation_allocations where donation_id = p_donation loop
    select * into d from pledge_dues where id = a.due_id;
    paid := greatest(0, d.paid_amount - a.amount);
    update pledge_dues
       set paid_amount = paid,
           status = case when paid <= 0 then 'pending'::due_status
                         when paid >= d.expected_amount then 'paid'::due_status
                         else 'partial'::due_status end
     where id = a.due_id;
  end loop;
end $$;

-- ------------------------------------------------------------
-- إعفاء استحقاق (المتبرع اعتذر عن الشهر ده)
-- ------------------------------------------------------------
create or replace function waive_due(p_due uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'إعفاء الاستحقاق لمسؤول المتبرعين أو الخزينة';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الإعفاء'; end if;
  if exists (select 1 from pledge_dues where id = p_due and paid_amount > 0) then
    raise exception 'الاستحقاق ده متحصّل منه جزء — الغي التحصيل الأول';
  end if;
  update pledge_dues set status = 'waived' where id = p_due;
end $$;

-- ------------------------------------------------------------
-- ملخص الشهر في استدعاء واحد (security invoker: الـ RLS بتطبّق)
-- ------------------------------------------------------------
create or replace function month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'period', p_period,
    'expected', coalesce((select sum(expected_amount) from pledge_dues where period = p_period and status <> 'waived'), 0),
    'collected', coalesce((select sum(paid_amount) from pledge_dues where period = p_period), 0),
    'donors_total', (select count(*) from donors where deleted_at is null),
    'dues_total', (select count(*) from pledge_dues where period = p_period),
    'dues_paid', (select count(*) from pledge_dues where period = p_period and status = 'paid'),
    'dues_partial', (select count(*) from pledge_dues where period = p_period and status = 'partial'),
    'dues_pending', (select count(*) from pledge_dues where period = p_period and status = 'pending'),
    'dues_waived', (select count(*) from pledge_dues where period = p_period and status = 'waived'),
    'late', (select count(*) from pledge_dues where period = p_period
             and status in ('pending','partial') and due_date < current_date),
    -- تحصيل خارج التعهدات (تبرعات لمرة واحدة)
    'one_off', coalesce((select sum(d.amount) from donations d
      where d.cancelled_reason is null
        and to_char(d.received_at, 'YYYY-MM') = p_period
        and not exists (select 1 from donation_allocations a where a.donation_id = d.id)), 0)
  );
$$;

-- الدوال الجديدة لازم تتمنح صراحةً بعد الـ revoke اللي في 0008
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function needs_setup() to anon;

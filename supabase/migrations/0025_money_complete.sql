-- ============================================================
-- 0025: قفل التبرعات والموارد والمخزن
--
-- اللي كان غلط (اتشاف من شاشة المتبرعين في الإنتاج):
--  • استحقاق الشهر مكانش بيتولّد غير بزرار أو بعد حفظ المتبرع، فالمتبرع
--    المنتظم القديم كان يفضل «لسه ما اتولّدش»، وأي تحصيل يتسجّل له
--    يروح «لمرة واحدة» ومايتحسبش في المحصّل.
--  • التعهد اللي اتوقف أو اتكرر كان بيسيب استحقاقه شغال، فالمستحق
--    والمتأخر بيطلعوا بأرقام ناس مش موجودين.
--  • تعديل مبلغ التعهد مابيعدّلش استحقاق الشهر.
--  • مفيش اختيار يبدأ التعهد من الشهر ده ولا اللي بعده.
--  • الملاحظات على المتبرع مابتتحفظش.
--  • حدود الشهر كانت بتوقيت جرينتش — تبرع الساعة ١ بالليل أول الشهر
--    كان بيتحسب على الشهر اللي فات.
--  • المخزن: الصرف مابيقولش راح لمين غير لو أسرة، ومفيش سجل حركة عام.
--  • الفلوس اللي بتيجي من برّه المتبرعين، والمصروفات العامة، مالهمش مكان.
--
-- القاعدة: كل حاجة بتتحسب من الصفوف نفسها، ومفيش رقم بيتكتب باليد.
-- ============================================================

-- ------------------------------------------------------------
-- التوقيت: الجمعية في مصر، فالشهر واليوم بتوقيت القاهرة
-- ------------------------------------------------------------
create or replace function athar_today() returns date
language sql stable as $$ select (now() at time zone 'Africa/Cairo')::date $$;

create or replace function athar_period(p_ts timestamptz) returns text
language sql stable as $$ select to_char(p_ts at time zone 'Africa/Cairo', 'YYYY-MM') $$;

create or replace function period_first(p_period text) returns date
language sql immutable as $$ select to_date(p_period || '-01', 'YYYY-MM-DD') $$;

-- يوم الاستحقاق في شهر معيّن — والشهر القصير بياخد آخر يوم فيه
create or replace function due_date_for(p_period text, p_day int) returns date
language sql immutable as $$
  select period_first(p_period)
         + (least(greatest(coalesce(p_day, 1), 1),
                  extract(day from (period_first(p_period) + interval '1 month - 1 day'))::int) - 1)
$$;

-- ------------------------------------------------------------
-- أعمدة ناقصة
-- ------------------------------------------------------------
alter table donors add column if not exists notes text;

-- تبرع من حد مش متسجّل (فاعل خير، جهة) + ملاحظة على التحصيل
alter table donations add column if not exists source_name text;
alter table donations add column if not exists note text;
alter table donations drop constraint if exists donation_has_party;
alter table donations add constraint donation_has_party
  check (donor_id is not null or nullif(btrim(source_name), '') is not null);

-- المصروفات العامة (مش مساعدة لأسرة): الغرض وملاحظة
alter table disbursements add column if not exists purpose text;
alter table disbursements add column if not exists note text;

-- الاستحقاق اللي اتلغى لأن التعهد اتوقف أو بدايته اتأخرت.
-- مابيتمسحش (السجلات المالية مابتتمسحش)، بيتعلّم ملغي ويختفي من الحساب.
alter table pledge_dues add column if not exists voided_at timestamptz;

-- المخزن: الصرف لجهة أو شخص مش أسرة مسجّلة، ويوم الحركة الفعلي
alter table stock_moves add column if not exists recipient_name text;
alter table stock_moves add column if not exists moved_on date;
update stock_moves set moved_on = (created_at at time zone 'Africa/Cairo')::date where moved_on is null;
alter table stock_moves alter column moved_on set default athar_today();
alter table stock_moves alter column moved_on set not null;

create index if not exists pledge_dues_period_idx on pledge_dues (period) where voided_at is null;
create index if not exists donations_received_idx on donations (received_at);
create index if not exists stock_moves_family_idx on stock_moves (family_id) where family_id is not null;

-- ------------------------------------------------------------
-- توليد الاستحقاقات: دالة داخلية واحدة يستخدمها الكل
-- بتولّد كل شهر من بداية التعهد لحد p_upto، ولو الاستحقاق موجود
-- وملغي (التعهد رجع اتفعّل) بترجّعه — طالما مفيش عليه فلوس.
-- ------------------------------------------------------------
create or replace function _ensure_pledge_dues(p_upto text, p_pledge uuid default null, p_from text default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; pl pledges; m date; last_m date; per text;
begin
  for pl in select * from pledges
             where status = 'active' and deleted_at is null and frequency = 'monthly'
               and (p_pledge is null or id = p_pledge) loop
    m := greatest(date_trunc('month', pl.start_date)::date,
                  coalesce(period_first(p_from), date_trunc('month', pl.start_date)::date));
    last_m := period_first(p_upto);
    if pl.end_date is not null then last_m := least(last_m, date_trunc('month', pl.end_date)::date); end if;
    while m <= last_m loop
      per := to_char(m, 'YYYY-MM');
      insert into pledge_dues (pledge_id, period, due_date, expected_amount)
      values (pl.id, per, due_date_for(per, pl.due_day), pl.amount)
      on conflict (pledge_id, period) do update
         set voided_at = null, status = 'pending',
             expected_amount = excluded.expected_amount, due_date = excluded.due_date
       where pledge_dues.voided_at is not null and pledge_dues.paid_amount = 0;
      get diagnostics k = row_count;
      n := n + k;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return n;
end $$;
revoke execute on function _ensure_pledge_dues(text, uuid, text) from public, anon, authenticated;

-- الشاشة بتناديها قبل ما تعرض المتبرعين: الشهر الحالي وما قبله بيتولّدوا لوحدهم
create or replace function ensure_pledge_dues()
returns int language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then return 0; end if;
  return _ensure_pledge_dues(athar_period(now()));
end $$;

-- الزرار القديم: شهر واحد لكل التعهدات النشطة (لسه شغال للتوافق)
create or replace function generate_month_dues(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; k int; pl pledges;
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'توليد استحقاقات الشهر لمسؤول المتبرعين أو الخزينة';
  end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;
  for pl in select * from pledges
             where status = 'active' and deleted_at is null and frequency = 'monthly'
               and date_trunc('month', start_date)::date <= period_first(p_period)
               and (end_date is null or end_date >= period_first(p_period)) loop
    k := _ensure_pledge_dues(p_period, pl.id, p_period);
    n := n + k;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------
-- أي تغيير في التعهد بيظبط استحقاقاته — من الدالة أو من أي مكان
--  • وقف أو حذف: استحقاقات الشهر ده وما بعده اللي مافيهاش فلوس بتتلغي
--  • البداية اتأخرت: اللي قبلها ومافيهوش فلوس بيتلغي
--  • المبلغ أو اليوم اتغيّر: الشهر ده وما بعده بياخدوا الجديد
--    (الشهور اللي فاتت بتفضل زي ما اتسجّلت — ده تاريخ)
-- ------------------------------------------------------------
create or replace function pledge_sync() returns trigger
language plpgsql security definer set search_path = public as $$
declare cur text := athar_period(now());
begin
  if new.status <> 'active' or new.deleted_at is not null then
    update pledge_dues set voided_at = now()
     where pledge_id = new.id and voided_at is null and paid_amount = 0
       and status in ('pending', 'late') and period >= cur;
    return new;
  end if;

  if new.start_date is distinct from old.start_date then
    update pledge_dues set voided_at = now()
     where pledge_id = new.id and voided_at is null and paid_amount = 0
       and status in ('pending', 'late') and period < to_char(new.start_date, 'YYYY-MM');
  end if;

  if new.amount is distinct from old.amount or new.due_day is distinct from old.due_day
     or new.start_date is distinct from old.start_date or old.status <> 'active'
     or old.deleted_at is not null then
    update pledge_dues pd
       set expected_amount = new.amount,
           due_date = due_date_for(pd.period, new.due_day),
           status = case when pd.status = 'waived' then 'waived'::due_status
                         when pd.paid_amount >= new.amount then 'paid'::due_status
                         when pd.paid_amount > 0 then 'partial'::due_status
                         else 'pending'::due_status end
     where pd.pledge_id = new.id and pd.voided_at is null and pd.period >= cur;
  end if;
  return new;
end $$;

drop trigger if exists pledge_sync on pledges;
create trigger pledge_sync after update on pledges
  for each row execute function pledge_sync();

-- ------------------------------------------------------------
-- تصليح البيانات الموجودة
-- ------------------------------------------------------------
-- ١) متبرع عنده أكتر من تعهد نشط: الأحدث بيفضل والباقي بيتوقف
update pledges p set status = 'stopped', end_date = coalesce(p.end_date, athar_today())
 where p.status = 'active' and p.deleted_at is null
   and exists (select 1 from pledges x
                where x.donor_id = p.donor_id and x.status = 'active' and x.deleted_at is null
                  and (x.created_at > p.created_at or (x.created_at = p.created_at and x.id > p.id)));

-- ومن هنا ورايح مايبقاش فيه غير تعهد نشط واحد للمتبرع
create unique index if not exists pledges_one_active on pledges (donor_id)
  where status = 'active' and deleted_at is null;

-- ٢) بداية التعهد بقت «شهر» — أول يوم فيه.
-- التعهد الشغال: بدايته = أقدم شهر اتولّد له فعلًا، ولو مالوش ولا شهر
-- يبقى الشهر الحالي (أو بدايته لو في المستقبل). كده التوليد التلقائي
-- مايخترعش متأخرات عن شهور محدش كان بيتابعها قبل كده.
update pledges p set start_date = coalesce(
    (select period_first(min(pd.period)) from pledge_dues pd
      where pd.pledge_id = p.id and pd.voided_at is null),
    greatest(date_trunc('month', p.start_date)::date, period_first(athar_period(now()))))
 where p.status = 'active' and p.deleted_at is null
   and p.start_date is distinct from coalesce(
    (select period_first(min(pd.period)) from pledge_dues pd
      where pd.pledge_id = p.id and pd.voided_at is null),
    greatest(date_trunc('month', p.start_date)::date, period_first(athar_period(now()))));
update pledges set start_date = date_trunc('month', start_date)::date
 where start_date <> date_trunc('month', start_date)::date;

-- ٣) استحقاقات تعهدات متوقفة أو محذوفة من الشهر ده وما بعده، ومافيهاش فلوس
update pledge_dues pd set voided_at = now()
  from pledges p
 where p.id = pd.pledge_id and pd.voided_at is null and pd.paid_amount = 0
   and pd.status in ('pending', 'late') and pd.period >= athar_period(now())
   and (p.status <> 'active' or p.deleted_at is not null);

-- ٤) استحقاقات الشهر ده وما بعده بتاخد مبلغ التعهد الحالي
update pledge_dues pd
   set expected_amount = p.amount,
       due_date = due_date_for(pd.period, p.due_day),
       status = case when pd.status = 'waived' then 'waived'::due_status
                     when pd.paid_amount >= p.amount then 'paid'::due_status
                     when pd.paid_amount > 0 then 'partial'::due_status
                     else 'pending'::due_status end
  from pledges p
 where p.id = pd.pledge_id and p.status = 'active' and p.deleted_at is null
   and pd.voided_at is null and pd.period >= athar_period(now())
   and (pd.expected_amount <> p.amount or pd.due_date <> due_date_for(pd.period, p.due_day));

-- ٥) الشهر الحالي يتولّد لكل التعهدات النشطة
select _ensure_pledge_dues(athar_period(now()));

-- ------------------------------------------------------------
-- حفظ المتبرع وتعهده في عملية واحدة
-- p_start: الشهر اللي التعهد بيبدأ منه (الحالي لو فاضي)
-- ------------------------------------------------------------
create or replace function save_donor(
  p_name text,
  p_phone text default null,
  p_notes text default null,
  p_monthly numeric default 0,
  p_due_day int default 1,
  p_money_type money_type default 'sadaqa',
  p_start text default null,
  p_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare did uuid; nm text; pl pledges; st date; fund uuid; pid uuid;
begin
  if not has_any_role(array['admin','donor_officer']::app_role[]) then
    raise exception 'إدارة المتبرعين لمسؤول المتبرعين أو المدير';
  end if;
  nm := btrim(coalesce(p_name, ''));
  if char_length(nm) < 2 then raise exception 'اكتب اسم المتبرع'; end if;

  if p_id is null then
    insert into donors (name, phone, notes, created_by)
    values (nm, nullif(btrim(p_phone), ''), nullif(btrim(p_notes), ''), auth.uid())
    returning id into did;
  else
    update donors set name = nm, phone = nullif(btrim(p_phone), ''), notes = nullif(btrim(p_notes), ''),
                      updated_at = now()
     where id = p_id and deleted_at is null
    returning id into did;
    if did is null then raise exception 'المتبرع مش موجود'; end if;
  end if;

  select * into pl from pledges where donor_id = did and status = 'active' and deleted_at is null;

  if coalesce(p_monthly, 0) > 0 then
    if coalesce(p_due_day, 0) not between 1 and 31 then raise exception 'يوم الاستحقاق من ١ لـ ٣١'; end if;
    if p_start is not null and p_start !~ '^\d{4}-\d{2}$' then raise exception 'شهر البداية مش مظبوط'; end if;
    st := period_first(coalesce(p_start, athar_period(now())));

    -- مينفعش تأخّر البداية بعد شهر اتحصّل عنه فلوس
    if pl.id is not null and exists (
         select 1 from pledge_dues where pledge_id = pl.id and voided_at is null
            and paid_amount > 0 and period < to_char(st, 'YYYY-MM')) then
      raise exception 'فيه تحصيل متسجّل عن شهر قبل %، فالبداية مينفعش تتأخر عنه', to_char(st, 'YYYY-MM');
    end if;

    fund := coalesce(
      (select id from funds where kind::text = p_money_type::text and deleted_at is null order by created_at limit 1),
      (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));

    if pl.id is null then
      insert into pledges (donor_id, amount, frequency, due_day, money_type, fund_id, start_date, created_by)
      values (did, p_monthly, 'monthly', p_due_day, p_money_type, fund, st, auth.uid())
      returning id into pid;
    else
      update pledges set amount = p_monthly, due_day = p_due_day, money_type = p_money_type,
                         fund_id = fund, start_date = st, end_date = null, updated_at = now()
       where id = pl.id;
      pid := pl.id;
    end if;
    perform _ensure_pledge_dues(athar_period(now()), pid);

  elsif pl.id is not null then
    update pledges set status = 'stopped', end_date = athar_today(), updated_at = now() where id = pl.id;
  end if;

  return did;
end $$;

-- ------------------------------------------------------------
-- تسجيل تحصيل
--  • p_period: الدفعة دي عن أنهي شهر (متأخر، الحالي، أو مقدّم لشهر جاي)
--  • p_due: نفس الفكرة بالاستحقاق نفسه (النسخة القديمة)
--  • من غير شهر = تبرع زيادة / لمرة واحدة
--  • أكتر من الباقي على الشهر؟ الباقي بيتقفل والزيادة بتتحسب تبرع زيادة
--  • من غير متبرع مسجّل؟ لازم اسم (p_source)
-- ------------------------------------------------------------
drop function if exists record_donation(uuid, numeric, pay_method, uuid, timestamptz, uuid);

create or replace function record_donation(
  p_donor uuid,
  p_amount numeric,
  p_method pay_method,
  p_due uuid default null,
  p_received_at timestamptz default now(),
  p_fund uuid default null,
  p_period text default null,
  p_source text default null,
  p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare d pledge_dues; pl pledges; fund uuid; don uuid; rest numeric; alloc numeric; at timestamptz;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'تسجيل التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  at := coalesce(p_received_at, now());
  if (at at time zone 'Africa/Cairo')::date > athar_today() then
    raise exception 'تاريخ التحصيل مايصحّش يكون بعد النهارده';
  end if;

  if p_donor is null then
    if coalesce(btrim(p_source), '') = '' then raise exception 'اكتب مين اتبرع — متبرع مسجّل أو اسم'; end if;
    if p_due is not null or p_period is not null then
      raise exception 'الاستحقاق الشهري للمتبرعين المسجّلين بس';
    end if;
  elsif not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;

  if p_due is not null then
    select * into d from pledge_dues where id = p_due;
    if d.id is null then raise exception 'الاستحقاق مش موجود'; end if;
    select * into pl from pledges where id = d.pledge_id;
    if pl.donor_id <> p_donor then raise exception 'الاستحقاق ده لمتبرع تاني'; end if;
  elsif p_period is not null then
    if p_period !~ '^\d{4}-\d{2}$' then raise exception 'الشهر لازم يكون بصيغة 2026-10'; end if;
    select * into pl from pledges where donor_id = p_donor and status = 'active' and deleted_at is null;
    if pl.id is null then raise exception 'المتبرع ده مالوش تعهد شهري — سجّلها تبرع لمرة واحدة'; end if;
    if p_period < to_char(pl.start_date, 'YYYY-MM') then
      raise exception 'التعهد بيبدأ من % — مينفعش تدفع عن شهر قبله', to_char(pl.start_date, 'YYYY-MM');
    end if;
    -- دفع مقدّم لشهر لسه ماجاش: الاستحقاق بيتعمل دلوقتي
    perform _ensure_pledge_dues(p_period, pl.id, p_period);
    select * into d from pledge_dues where pledge_id = pl.id and period = p_period;
    if d.id is null then raise exception 'مفيش استحقاق للتعهد ده عن شهر %', p_period; end if;
  end if;

  if d.id is not null then
    if d.voided_at is not null then raise exception 'الاستحقاق ده اتلغى مع إيقاف التعهد'; end if;
    if d.status = 'paid' then raise exception 'الاستحقاق ده متحصّل بالكامل'; end if;
    fund := pl.fund_id;
  end if;

  if p_fund is not null and not exists (select 1 from funds where id = p_fund and deleted_at is null) then
    raise exception 'الصندوق مش موجود';
  end if;
  fund := coalesce(fund, p_fund,
    (select id from funds where kind = 'sadaqa' and deleted_at is null order by created_at limit 1));
  if fund is null then raise exception 'مفيش صندوق متسجّل — ضيف صندوق من الإعدادات'; end if;

  insert into donations (donor_id, amount, method, received_at, received_by, fund_id, created_by,
                         source_name, note)
  values (p_donor, p_amount, p_method, at, auth.uid(), fund, auth.uid(),
          case when p_donor is null then btrim(p_source) end, nullif(btrim(p_note), ''))
  returning id into don;

  if d.id is not null then
    rest := greatest(d.expected_amount - d.paid_amount, 0);
    alloc := least(p_amount, rest);
    if alloc > 0 then
      insert into donation_allocations (donation_id, due_id, amount) values (don, d.id, alloc);
      update pledge_dues
         set paid_amount = d.paid_amount + alloc,
             status = case when d.paid_amount + alloc >= d.expected_amount then 'paid'::due_status
                           else 'partial'::due_status end
       where id = d.id;
    end if;
  end if;

  return don;
end $$;

-- ------------------------------------------------------------
-- إلغاء تحصيل: المبلغ بيرجع على الاستحقاق — ولو التعهد اتوقف من
-- ساعتها، الاستحقاق اللي فضي بيتلغي بدل ما يفضل «متأخر» على الفاضي
-- ------------------------------------------------------------
create or replace function cancel_donation(p_donation uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare don donations; a donation_allocations; paid numeric; d pledge_dues; pl pledges;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء التحصيل لأمين الصندوق أو المدير';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  select * into don from donations where id = p_donation;
  if don.id is null then raise exception 'التحصيل مش موجود'; end if;
  if don.cancelled_reason is not null then raise exception 'ملغي بالفعل'; end if;

  update donations set cancelled_reason = btrim(p_reason) where id = p_donation;

  for a in select * from donation_allocations where donation_id = p_donation loop
    select * into d from pledge_dues where id = a.due_id;
    select * into pl from pledges where id = d.pledge_id;
    paid := greatest(0, d.paid_amount - a.amount);
    update pledge_dues
       set paid_amount = paid,
           status = case when paid <= 0 then 'pending'::due_status
                         when paid >= d.expected_amount then 'paid'::due_status
                         else 'partial'::due_status end,
           voided_at = case when paid <= 0 and d.period >= athar_period(now())
                              and (pl.status <> 'active' or pl.deleted_at is not null)
                            then now() end
     where id = a.due_id;
  end loop;
end $$;

-- الإعفاء وإلغاؤه
create or replace function waive_due(p_due uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'إعفاء الاستحقاق لمسؤول المتبرعين أو الخزينة';
  end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'اكتب سبب الإعفاء'; end if;
  if not exists (select 1 from pledge_dues where id = p_due and voided_at is null) then
    raise exception 'الاستحقاق مش موجود';
  end if;
  if exists (select 1 from pledge_dues where id = p_due and paid_amount > 0) then
    raise exception 'الاستحقاق ده متحصّل منه جزء — الغي التحصيل الأول';
  end if;
  update pledge_dues set status = 'waived' where id = p_due;
end $$;

create or replace function unwaive_due(p_due uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','donor_officer','treasurer']::app_role[]) then
    raise exception 'الإعفاء لمسؤول المتبرعين أو الخزينة';
  end if;
  update pledge_dues set status = 'pending' where id = p_due and status = 'waived' and voided_at is null;
  if not found then raise exception 'الشهر ده مش معفى'; end if;
end $$;

-- ------------------------------------------------------------
-- كشف المتبرعين لشهر: المتبرع + تعهده + استحقاق الشهر + اللي دفعه
-- فعلًا الشهر ده + المتأخرات — في استدعاء واحد
-- (security invoker: الصلاحيات من الـ RLS نفسها)
-- ------------------------------------------------------------
create or replace function donors_month(p_period text, p_q text default null)
returns json language sql stable security invoker set search_path = public as $$
  with q as (
    select nullif(btrim(coalesce(p_q, '')), '') s,
           regexp_replace(coalesce(p_q, ''), '\D', '', 'g') digits
  ),
  ds as (
    select d.* from donors d, q
     where d.deleted_at is null
       and (q.s is null
            or ar_norm(d.name) like '%' || ar_norm(q.s) || '%'
            or (char_length(q.digits) >= 3 and coalesce(d.phone, '') like '%' || q.digits || '%'))
  ),
  pl as (
    select p.* from pledges p join ds on ds.id = p.donor_id
     where p.status = 'active' and p.deleted_at is null
  ),
  dues as (
    select pd.*, pl.donor_id from pledge_dues pd join pl on pl.id = pd.pledge_id
     where pd.voided_at is null
  ),
  paid as (
    select x.donor_id, sum(x.amount) total, count(*) n, max(x.received_at) last_at
      from donations x join ds on ds.id = x.donor_id
     where x.cancelled_reason is null and athar_period(x.received_at) = p_period
     group by x.donor_id
  )
  select coalesce(json_agg(r order by r.name), '[]') from (
    select ds.id, ds.name, ds.phone, ds.notes, ds.created_at,
      (select row_to_json(p) from (
         select pl.id, pl.donor_id, pl.amount, pl.due_day, pl.money_type,
                to_char(pl.start_date, 'YYYY-MM') start_period, pl.status
           from pl where pl.donor_id = ds.id) p) pledge,
      (select row_to_json(x) from (
         select dues.id, dues.pledge_id, dues.period, dues.due_date, dues.expected_amount,
                dues.paid_amount, dues.status
           from dues where dues.donor_id = ds.id and dues.period = p_period) x) due,
      (select coalesce(json_agg(o order by o.period), '[]') from (
         select dues.id, dues.pledge_id, dues.period, dues.due_date, dues.expected_amount,
                dues.paid_amount, dues.status
           from dues where dues.donor_id = ds.id and dues.status in ('pending', 'partial')) o) open_dues,
      coalesce((select sum(dues.expected_amount - dues.paid_amount) from dues
                 where dues.donor_id = ds.id and dues.status in ('pending', 'partial')
                   and dues.period < p_period), 0) arrears,
      coalesce(paid.total, 0) month_paid,
      coalesce(paid.n, 0) month_count,
      paid.last_at month_last_at
    from ds left join paid on paid.donor_id = ds.id
  ) r;
$$;

-- ------------------------------------------------------------
-- ملخص الشهر
--  expected/collected: استحقاقات الشهر ده واللي اتدفع عنها (في أي وقت)
--  received: كل اللي دخل فعلًا في الشهر ده (بتاريخ الاستلام)
--    = for_this_month + for_other_months (متأخرات أو مقدّم) + one_off
-- ------------------------------------------------------------
create or replace function month_summary(p_period text)
returns json language sql stable security invoker set search_path = public as $$
  with dues as (
    select pd.* from pledge_dues pd join pledges p on p.id = pd.pledge_id
     where pd.voided_at is null and p.deleted_at is null
  ),
  cur as (select * from dues where period = p_period),
  dons as (
    select d.* from donations d
     where d.cancelled_reason is null and athar_period(d.received_at) = p_period
  ),
  alloc as (
    select a.amount, pd.period
      from donation_allocations a
      join dons on dons.id = a.donation_id
      join pledge_dues pd on pd.id = a.due_id
  )
  select json_build_object(
    'period', p_period,
    'expected', coalesce((select sum(expected_amount) from cur where status <> 'waived'), 0),
    'collected', coalesce((select sum(paid_amount) from cur), 0),
    'received', coalesce((select sum(amount) from dons), 0),
    'for_this_month', coalesce((select sum(amount) from alloc where period = p_period), 0),
    'for_other_months', coalesce((select sum(amount) from alloc where period <> p_period), 0),
    'one_off', coalesce((select sum(amount) from dons), 0) - coalesce((select sum(amount) from alloc), 0),
    'arrears', coalesce((select sum(expected_amount - paid_amount) from dues
                          where period < p_period and status in ('pending', 'partial')), 0),
    'donors_total', (select count(*) from donors where deleted_at is null),
    'dues_total', (select count(*) from cur),
    'dues_paid', (select count(*) from cur where status = 'paid'),
    'dues_partial', (select count(*) from cur where status = 'partial'),
    'dues_pending', (select count(*) from cur where status = 'pending'),
    'dues_waived', (select count(*) from cur where status = 'waived'),
    'late', (select count(*) from cur where status in ('pending', 'partial') and due_date < athar_today())
  );
$$;

-- ------------------------------------------------------------
-- سجل التحصيل لشهر + تفاصيل تحصيل واحد (للإيصال)
-- ------------------------------------------------------------
create or replace function donation_rows(p_period text default null, p_id uuid default null)
returns json language sql stable security invoker set search_path = public as $$
  select coalesce(json_agg(r order by r.received_at desc, r.receipt_no desc), '[]') from (
    select d.id, d.donor_id, coalesce(dn.name, d.source_name, '—') donor_name, d.source_name,
           d.amount, d.method, d.received_at, d.receipt_no, d.cancelled_reason, d.note,
           d.received_by, f.name fund_name, f.kind fund_kind,
           (select coalesce(json_agg(json_build_object('period', pd.period, 'amount', a.amount)
                                     order by pd.period), '[]')
              from donation_allocations a join pledge_dues pd on pd.id = a.due_id
             where a.donation_id = d.id) allocations
      from donations d
      left join donors dn on dn.id = d.donor_id
      left join funds f on f.id = d.fund_id
     where (p_id is null or d.id = p_id)
       and (p_period is null or athar_period(d.received_at) = p_period)
       and (p_id is not null or p_period is not null)
  ) r;
$$;

-- ------------------------------------------------------------
-- كشف حساب متبرع: كل شهر عليه (من كل تعهداته) وكل دفعة دفعها
-- ------------------------------------------------------------
create or replace function donor_statement(p_donor uuid)
returns json language sql stable security invoker set search_path = public as $$
  select json_build_object(
    'dues', (select coalesce(json_agg(x order by x.period desc), '[]') from (
       select pd.id, pd.pledge_id, pd.period, pd.due_date, pd.expected_amount, pd.paid_amount, pd.status,
              p.status = 'active' pledge_active
         from pledge_dues pd join pledges p on p.id = pd.pledge_id
        where p.donor_id = p_donor and p.deleted_at is null and pd.voided_at is null) x),
    'donations', (select coalesce(json_agg(y order by y.received_at desc), '[]') from (
       select d.id, d.amount, d.method, d.received_at, d.receipt_no, d.cancelled_reason, d.note,
              f.name fund_name,
              (select coalesce(json_agg(json_build_object('period', pd.period, 'amount', a.amount)
                                        order by pd.period), '[]')
                 from donation_allocations a join pledge_dues pd on pd.id = a.due_id
                where a.donation_id = d.id) allocations
         from donations d left join funds f on f.id = d.fund_id
        where d.donor_id = p_donor) y)
  );
$$;

-- ------------------------------------------------------------
-- المصروفات العامة (شراء، إيجار، نقل…) — المساعدات للأسر ليها شاشتها
-- ------------------------------------------------------------
create or replace function record_expense(
  p_fund uuid,
  p_amount numeric,
  p_purpose text,
  p_payee text default null,
  p_paid_at timestamptz default now(),
  p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare xid uuid; at timestamptz;
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'المصروفات للمدير أو أمين الصندوق';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'المبلغ لازم يكون أكبر من صفر'; end if;
  if coalesce(btrim(p_purpose), '') = '' then raise exception 'اكتب الفلوس اتصرفت في إيه'; end if;
  if p_fund is null or not exists (select 1 from funds where id = p_fund and deleted_at is null) then
    raise exception 'اختار الصندوق اللي هيتصرف منه';
  end if;
  at := coalesce(p_paid_at, now());
  if (at at time zone 'Africa/Cairo')::date > athar_today() then
    raise exception 'تاريخ الصرف مايصحّش يكون بعد النهارده';
  end if;
  insert into disbursements (fund_id, amount, kind, payee_name, purpose, note,
                             requested_by, paid_by, paid_at, created_by)
  values (p_fund, p_amount, 'expense', nullif(btrim(p_payee), ''), btrim(p_purpose), nullif(btrim(p_note), ''),
          auth.uid(), auth.uid(), at, auth.uid())
  returning id into xid;
  return xid;
end $$;

create or replace function cancel_expense(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_any_role(array['admin','treasurer']::app_role[]) then
    raise exception 'إلغاء المصروف للمدير أو أمين الصندوق';
  end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'اكتب سبب الإلغاء'; end if;
  update disbursements set cancelled_reason = btrim(p_reason)
   where id = p_id and kind = 'expense' and cancelled_reason is null;
  if not found then raise exception 'المصروف مش موجود أو ملغي بالفعل'; end if;
end $$;

-- ------------------------------------------------------------
-- حركة الفلوس لشهر: كل اللي دخل وكل اللي خرج، ومنين ولمين
-- ------------------------------------------------------------
create or replace function money_moves(p_period text)
returns json language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not has_any_role(array['admin','treasurer','auditor']::app_role[]) then
    return json_build_object('rows', '[]'::json, 'in_total', 0, 'out_total', 0);
  end if;
  with mv as (
    select d.id, 'in' dir, d.received_at at_ts, d.amount, f.name fund_name,
           coalesce(dn.name, d.source_name, '—') party,
           case when exists (select 1 from donation_allocations a where a.donation_id = d.id)
                then 'تحصيل تعهد' else 'تبرع' end detail,
           d.receipt_no, d.cancelled_reason, 'donation' kind, null::uuid family_id, d.note
      from donations d
      left join donors dn on dn.id = d.donor_id
      left join funds f on f.id = d.fund_id
     where athar_period(d.received_at) = p_period
    union all
    select x.id, 'out', coalesce(x.paid_at, x.created_at), x.amount, f.name,
           coalesce(fa.head_name, x.payee_name, '—'),
           case when x.kind = 'expense' then coalesce(x.purpose, 'مصروف')
                when ad.period is not null then 'مساعدة ' || ad.period
                else 'مساعدة' end,
           null, x.cancelled_reason, x.kind, x.family_id, x.note
      from disbursements x
      left join funds f on f.id = x.fund_id
      left join families fa on fa.id = x.family_id
      left join aid_dues ad on ad.id = x.aid_due_id
     where athar_period(coalesce(x.paid_at, x.created_at)) = p_period
  )
  select json_build_object(
    'rows', coalesce((select json_agg(mv order by at_ts desc) from mv), '[]'),
    'in_total', coalesce((select sum(amount) from mv where dir = 'in' and cancelled_reason is null), 0),
    'out_total', coalesce((select sum(amount) from mv where dir = 'out' and cancelled_reason is null), 0)
  ) into r;
  return r;
end $$;

-- ------------------------------------------------------------
-- ملخص الموارد
--  المنتظم = الجزء اللي اتربط باستحقاق تعهد · والباقي لمرة واحدة/زيادة
-- ------------------------------------------------------------
create or replace function resources_summary()
returns json language sql stable security invoker set search_path = public as $$
  with live as (select * from donations where cancelled_reason is null),
  reg as (select coalesce(sum(a.amount), 0) v from donation_allocations a join live on live.id = a.donation_id),
  outx as (select * from disbursements where cancelled_reason is null)
  select json_build_object(
    'cash_total', (select coalesce(sum(balance), 0) from fund_balances),
    'funds', (select coalesce(json_agg(json_build_object(
                'id', id, 'name', name, 'kind', kind, 'balance', balance) order by name), '[]')
              from fund_balances),
    'donated_total', (select coalesce(sum(amount), 0) from live),
    'spent_total', (select coalesce(sum(amount), 0) from outx),
    'aid_total', (select coalesce(sum(amount), 0) from outx where kind <> 'expense'),
    'expenses_total', (select coalesce(sum(amount), 0) from outx where kind = 'expense'),
    'regular_total', (select v from reg),
    'one_off_total', (select coalesce(sum(amount), 0) from live) - (select v from reg),
    'outside_total', (select coalesce(sum(amount), 0) from live where donor_id is null),
    'regular_donors', (select count(distinct p.donor_id) from pledges p
                       join donors d on d.id = p.donor_id and d.deleted_at is null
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
                        and to_char(moved_on, 'YYYY-MM') = athar_period(now()))
  );
$$;

-- ------------------------------------------------------------
-- المخزن: الاستلام والصرف بيوم الحركة، والصرف لازم يقول لمين
-- ------------------------------------------------------------
drop function if exists stock_in(uuid, numeric, uuid, text, text, numeric, date);
create or replace function stock_in(
  p_item uuid,
  p_qty numeric,
  p_donor uuid default null,
  p_source text default null,
  p_note text default null,
  p_value numeric default null,
  p_expires date default null,
  p_on date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الاستلام للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;
  if coalesce(p_value, 0) < 0 then raise exception 'القيمة مايصحّش تكون بالسالب'; end if;
  if p_donor is null and coalesce(btrim(p_source), '') = '' then
    raise exception 'اكتب مين تبرع بيها — متبرع مسجّل أو اسم';
  end if;
  if p_donor is not null and not exists (select 1 from donors where id = p_donor and deleted_at is null) then
    raise exception 'المتبرع مش موجود';
  end if;
  if p_on is not null and p_on > athar_today() then raise exception 'تاريخ الاستلام مايصحّش يكون بعد النهارده'; end if;

  insert into stock_moves (item_id, qty, direction, donor_id, source_name, note,
                           est_value, expires_on, ref_type, moved_on, created_by)
  values (p_item, p_qty, 'in', p_donor, case when p_donor is null then nullif(btrim(p_source), '') end,
          nullif(btrim(p_note), ''), coalesce(p_value, it.est_value * p_qty), p_expires, 'donation',
          coalesce(p_on, athar_today()), auth.uid())
  returning id into mid;
  return mid;
end $$;

drop function if exists stock_out(uuid, numeric, uuid, text);
create or replace function stock_out(
  p_item uuid,
  p_qty numeric,
  p_family uuid default null,
  p_note text default null,
  p_recipient text default null,
  p_on date default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid; have numeric; it items;
begin
  if not has_any_role(array['admin','treasurer','distributor']::app_role[]) then
    raise exception 'الصرف من المخزن للمدير أو أمين الصندوق أو الموزّع';
  end if;
  select * into it from items where id = p_item and deleted_at is null;
  if it.id is null then raise exception 'الصنف مش موجود'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'الكمية لازم تكون أكبر من صفر'; end if;
  if p_family is null and coalesce(btrim(p_recipient), '') = '' then
    raise exception 'اكتب الصرف راح لمين — أسرة مسجّلة أو اسم الجهة/الشخص';
  end if;
  if p_family is not null and not exists (select 1 from families where id = p_family and deleted_at is null) then
    raise exception 'الحالة مش موجودة';
  end if;
  if p_on is not null and p_on > athar_today() then raise exception 'تاريخ الصرف مايصحّش يكون بعد النهارده'; end if;

  -- القفل على الصنف عشان صرفين في نفس اللحظة مايعدّوش الرصيد
  perform 1 from items where id = p_item for update;
  select coalesce(sum(case when direction = 'in' then qty else -qty end), 0) into have
    from stock_moves where item_id = p_item and deleted_at is null;
  if p_qty > have then
    raise exception 'المتاح في المخزن % % بس', to_char(have, 'FM999999990.##'), it.unit;
  end if;

  insert into stock_moves (item_id, qty, direction, family_id, recipient_name, note, ref_type,
                           est_value, moved_on, created_by)
  values (p_item, p_qty, 'out', p_family,
          case when p_family is null then btrim(p_recipient) end,
          nullif(btrim(p_note), ''), 'aid', round(it.est_value * p_qty, 2),
          coalesce(p_on, athar_today()), auth.uid())
  returning id into mid;
  return mid;
end $$;

-- ------------------------------------------------------------
-- سجل حركة المخزن: صنف واحد، أو أسرة واحدة، أو شهر — بالأسماء
-- الحركات الملغية بتظهر متعلّمة، مش بتختفي
-- ------------------------------------------------------------
create or replace function stock_moves_list(
  p_item uuid default null,
  p_family uuid default null,
  p_period text default null,
  p_limit int default 300
) returns json language plpgsql stable security definer set search_path = public as $$
declare r json;
begin
  if not (has_any_role(array['admin','treasurer','auditor','distributor','supervisor']::app_role[])
          or (p_family is not null and p_item is null and can_see_family(p_family))) then
    return '[]'::json;
  end if;
  select coalesce(json_agg(x order by x.moved_on desc, x.created_at desc), '[]') into r from (
    select m.id, m.item_id, i.name item_name, i.unit, i.category, m.qty, m.direction, m.moved_on,
           m.created_at, pr.full_name created_by_name, m.donor_id, dn.name donor_name, m.source_name,
           m.family_id, f.head_name family_name, f.code family_code, m.recipient_name, m.note,
           m.est_value, m.deleted_at is not null cancelled
      from stock_moves m
      join items i on i.id = m.item_id
      left join profiles pr on pr.id = m.created_by
      left join donors dn on dn.id = m.donor_id
      left join families f on f.id = m.family_id
     where (p_item is null or m.item_id = p_item)
       and (p_family is null or m.family_id = p_family)
       and (p_period is null or to_char(m.moved_on, 'YYYY-MM') = p_period)
     order by m.moved_on desc, m.created_at desc
     limit greatest(1, least(coalesce(p_limit, 300), 1000))
  ) x;
  return r;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function _ensure_pledge_dues(text, uuid, text) from authenticated;
grant execute on function needs_setup() to anon;

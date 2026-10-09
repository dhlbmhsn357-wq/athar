-- ============================================================
-- 0011: يوم الاستحقاق من ١ لـ ٣١
--
-- القيد القديم كان ١–٢٨ عشان يضمن إن اليوم موجود في كل الشهور.
-- بس ده بيمنع متبرع بيحوّل يوم ٣٠ من إنه يسجّل يومه الحقيقي.
-- التوليد في generate_month_dues أصلًا بيقصّ اليوم على آخر يوم في
-- الشهر (least(due_day, آخر يوم))، فـ ٣١ في فبراير بتبقى ٢٨/٢٩.
-- ============================================================
alter table pledges drop constraint if exists pledges_due_day_check;
alter table pledges add constraint pledges_due_day_check
  check (due_day between 1 and 31);

-- ============================================================
-- 0007: سد ثغرات جداول المرحلة ٢ و٣ (اتكشفت بـ tests/db-money.test.mjs)
-- الجداول دي اتكتبت من بدري ومحدش جرّب سياساتها، فطلع فيها:
--  1) أرصدة الصناديق مكشوفة لأي حد — حتى الزائر غير المسجّل
--  2) مستحيل تسجّل أي تسليم في دورة توزيع، حتى للمدير
--  3) سجلات المتبرعين والتعهدات والحالات العاجلة ينفع تتحذف نهائي
-- ============================================================

-- ------------------------------------------------------------
-- 1) أرصدة الصناديق
-- fund_balances كانت view عادية: الـ view بتشتغل بصلاحية مالكها فبتتخطّى
-- الـ RLS، وSupabase بتدّي صلاحية القراءة لـ anon و authenticated تلقائيًا.
-- النتيجة: إجمالي تبرعات الجمعية ومصروفاتها مكشوف للإنترنت.
--
-- والحل مش security_invoker لوحده: عضو اللجنة بيشوف الصرف ومايشوفش التبرعات،
-- فكان هيطلعله رصيد سالب غلط. فالأحسن إن الـ view ترجع صفر صفوف لأي حد
-- مش شايف الطرفين، بدل ما ترجّع رقم مضلّل.
-- ------------------------------------------------------------
drop view if exists fund_balances;
create view fund_balances as
select f.id, f.name, f.kind,
  coalesce((select sum(amount) from donations d where d.fund_id = f.id and d.cancelled_reason is null), 0)
  - coalesce((select sum(amount) from disbursements x where x.fund_id = f.id and x.cancelled_reason is null), 0)
  as balance
from funds f
where f.deleted_at is null
  and has_any_role(array['admin','treasurer','auditor']::app_role[]);

revoke all on fund_balances from anon;
grant select on fund_balances to authenticated;

-- ------------------------------------------------------------
-- 2) التوزيع: كان فيه سياسة قراءة وتعديل ومفيش إضافة خالص،
--    يعني مفيش طريقة أصلًا تعمل كشف توزيع.
-- ------------------------------------------------------------
drop policy if exists di_insert on distribution_items;
create policy di_insert on distribution_items for insert to authenticated
  with check (has_any_role(array['admin','supervisor']::app_role[]));

-- ------------------------------------------------------------
-- 3) نفس قاعدة المشروع: السجلات اللي ليها أثر مالي ما تتحذفش نهائي،
--    بتتلغي بسبب. كانت مطبقة على التبرعات والصرف والتصويت، وناقصة
--    على المتبرعين والتعهدات والحالات العاجلة.
-- ------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['donors', 'pledges', 'pledge_dues', 'urgent_cases'] loop
    execute format('drop trigger if exists %I_no_delete on %I', t, t);
    execute format('create trigger %I_no_delete before delete on %I
                    for each row execute function forbid_delete()', t, t);
  end loop;
end $$;

-- ------------------------------------------------------------
-- ملاحظة مقصودة: pledge_dues و donation_allocations و custody و stock_moves
-- لسه قراءة بس — مفيش سياسات كتابة لأن الشاشات بتاعتها لسه ما اتعملتش.
-- لما تتبني المرحلة ٢ و٣، كل جدول بيحتاج سياسة كتابة + اختبار في
-- tests/db-money.test.mjs قبل ما يتوصل بشاشة.
-- ------------------------------------------------------------

-- ============================================================
-- 0016: تسجيل الحالة كان بيترفض دايمًا — والسبب RETURNING
--
-- المنصة بتسجّل الحالة وبتطلب رقمها في نفس الطلب
-- (insert ... returning id) عشان تفتح الملف على طول.
-- في Postgres، الـ RETURNING بيعدّي على سياسة القراءة كمان.
--
-- وسياسة القراءة كانت can_see_family(id)، والدالة دي بتروح تدوّر
-- على السطر في جدول families تاني:
--     exists (select 1 from families f where f.id = fid ...)
-- والسطر اللي لسه اتكتب في نفس الأمر مابيبانش للاستعلام ده
-- (snapshot الأمر الحالي)، فالنتيجة بتطلع false والسياسة بترفض.
--
-- النتيجة: كل محاولة تسجيل حالة من المنصة كانت بتفشل برسالة
-- "new row violates row-level security policy" مهما كانت صلاحياتك.
--
-- الحل: السياسة بتقرا أعمدة السطر نفسه بدل ما تدوّر عليه تاني.
-- نفس الصلاحيات بالظبط، من غير استعلام على الجدول.
-- ============================================================
drop policy if exists fam_read on families;
create policy fam_read on families for select to authenticated using (
  deleted_at is null
  and (
    has_any_role(array['admin','committee','auditor']::app_role[])
    or area_id in (select my_supervised_areas())
    or created_by = auth.uid()
    or exists (select 1 from tasks t
                where t.family_id = families.id and t.assignee_id = auth.uid()
                  and t.deleted_at is null)
    or exists (select 1 from assessments a
                where a.family_id = families.id and a.researcher_id = auth.uid())
  )
);

-- وعشان الباحث والمشرف يشوفوا الحالة اللي لسه سجّلوها، created_by
-- لازم تتحط من القاعدة. (نفس محتوى 0015 — مكرر هنا عشان يتصلّح
-- حتى لو 0015 ما اتشغلتش.)
do $$ declare t text; begin
  foreach t in array array['areas','volunteers','families','family_members','assessments',
    'documents','funds','aid_plans','urgent_cases','donors','pledges','donations',
    'disbursements','distribution_cycles','items','stock_moves','distribution_items',
    'custody','tasks','approval_requests','import_batches','member_invites'] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = t and column_name = 'created_by') then
      execute format('alter table %I alter column created_by set default auth.uid()', t);
    end if;
  end loop;
end $$;

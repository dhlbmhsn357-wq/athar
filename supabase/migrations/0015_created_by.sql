-- ============================================================
-- 0015: created_by بيتحدّد من القاعدة مش من المتصفح
--
-- سياسة التسجيل بتشترط created_by = auth.uid()، والمتصفح كان بيبعت
-- القيمة دي بنفسه. لو الجلسة اختلفت ولو بفارق بسيط بين الطلبين
-- (auth.getUser ثم الكتابة)، الشرط بيفشل والمستخدم بيشوف رسالة
-- "violates row-level security" من غير ما يفهم السبب.
--
-- القيمة دلوقتي default auth.uid() — القاعدة هي اللي بتحطها،
-- والمتصفح مابقاش يبعتها أصلًا، فمفيش فرصة لاختلاف.
-- ============================================================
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

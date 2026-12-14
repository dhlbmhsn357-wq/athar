-- ============================================================
-- 0028: حالة الزوج/الزوجة + نوع الفرد + ترتيب المولود
--  * families.spouse_status: present (موجود) | deceased (متوفى) | divorced (مطلق) | absent (غائب)
--    — للأرامل والمطلقات اللي عندهم أيتام: اسم الزوج المتوفى/المطلق + حالته
--  * family_members.gender: male | female  (بيتعبّى من صلة القرابة للأفراد الموجودين)
--  * family_members.birth_order: ترتيب الميلاد (1 = المولود الأول)
-- الملف بيضيف أعمدة بس، ومفيهوش حذف بيانات.
-- ============================================================
alter table families add column if not exists spouse_status text;
alter table families drop constraint if exists families_spouse_status_chk;
alter table families add constraint families_spouse_status_chk
  check (spouse_status is null or spouse_status in ('present', 'deceased', 'divorced', 'absent'));

alter table family_members add column if not exists gender text;
alter table family_members drop constraint if exists family_members_gender_chk;
alter table family_members add constraint family_members_gender_chk
  check (gender is null or gender in ('male', 'female'));

alter table family_members add column if not exists birth_order smallint;
alter table family_members drop constraint if exists family_members_birth_order_chk;
alter table family_members add constraint family_members_birth_order_chk
  check (birth_order is null or birth_order between 1 and 30);

-- تعبئة النوع للأفراد الموجودين من صلة القرابة (ابن/أخ/الزوج/الأب/جد = ذكر، ابنة/أخت/الزوجة/الأم/جدة = أنثى)
-- من غير ما نملا سجل التدقيق بتعديلات وهمية
alter table family_members disable trigger family_members_audit;
alter table families disable trigger families_audit;
update family_members set gender = 'male'
 where gender is null and deleted_at is null and relation in ('ابن', 'أخ', 'الزوج', 'الأب', 'جد');
update family_members set gender = 'female'
 where gender is null and deleted_at is null and relation in ('ابنة', 'أخت', 'الزوجة', 'الأم', 'جدة');
alter table families enable trigger families_audit;
alter table family_members enable trigger family_members_audit;

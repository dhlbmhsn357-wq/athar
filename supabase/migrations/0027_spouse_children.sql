-- ============================================================
-- 0027: بيانات الزوج/الزوجة + الرقم القومي لكل فرد + البحث فيهم
--  * families.spouse_name / spouse_national_id
--  * family_members.national_id
--  * البحث العادي بيلاقي الأسرة باسم الزوج، أو باسم أي فرد، أو برقمه القومي
--    (search_name بقى يشمل اسم الزوج، و search_kids بيتحدّث تلقائي من trigger الدرجة)
-- ============================================================
alter table families add column if not exists spouse_name text;
alter table families add column if not exists spouse_national_id text;
alter table family_members add column if not exists national_id text;

alter table families drop constraint if exists families_spouse_nid_chk;
alter table families add constraint families_spouse_nid_chk
  check (spouse_national_id is null or spouse_national_id ~ '^[0-9]{14}$');
alter table family_members drop constraint if exists family_members_nid_chk;
alter table family_members add constraint family_members_nid_chk
  check (national_id is null or national_id ~ '^[0-9]{14}$');

-- search_name: اسم رب الأسرة + اسم الزوج (عمود متولّد، فلازم يتعاد تعريفه)
drop index if exists families_search_name_trgm;
alter table families drop column if exists search_name;
alter table families add column search_name text
  generated always as (ar_norm(head_name || ' ' || coalesce(spouse_name, ''))) stored;
create index if not exists families_search_name_trgm on families using gin (search_name gin_trgm_ops);

-- search_kids: أسماء وأرقام قومية أفراد الأسرة (غير المحذوفين)
alter table families add column if not exists search_kids text not null default '';
create index if not exists families_search_kids_trgm on families using gin (search_kids gin_trgm_ops);

-- نفس trigger الدرجة (0004) + تحديث search_kids.
-- تعديل أي فرد بيلمس سطر الأسرة (fm_score)، فالعمود بيتحدّث لوحده.
create or replace function families_score() returns trigger
language plpgsql security definer set search_path = public as $$
declare codes text[]; orphans int;
begin
  select coalesce(array_agg(c.code), '{}') into codes
    from family_categories fc join categories c on c.id = fc.category_id
   where fc.family_id = new.id;
  select count(*) into orphans from family_members
   where family_id = new.id and is_orphan and deleted_at is null;
  new.need_score := compute_need_score(new.monthly_income, new.members_count, new.housing,
                                       new.rent, new.has_provider, codes, orphans);
  new.search_kids := coalesce((
    select string_agg(btrim(ar_norm(m.name) || ' ' || coalesce(m.national_id, '')), ' ')
      from family_members m where m.family_id = new.id and m.deleted_at is null), '');
  return new;
end $$;

-- تعبئة الأسر اللي عندها أفراد من الأول (من غير ما نملا سجل التدقيق بتعديلات وهمية)
alter table families disable trigger families_audit;
update families f set need_score = f.need_score
 where exists (select 1 from family_members m where m.family_id = f.id and m.deleted_at is null);
alter table families enable trigger families_audit;

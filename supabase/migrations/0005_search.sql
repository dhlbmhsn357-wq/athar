-- ============================================================
-- 0005: البحث العربي — «احمد» تلاقي «أحمد»
-- Postgres بيشوف الهمزة حرف مختلف، والناس بتكتب من غير همزات،
-- فالبحث كان بيفوّت أكتر من نص الأسماء. وكمان البحث بالتليفون كان
-- بيطلب الرقم كامل، فآخر ٤ أرقام ماكانتش بتنفع.
-- ============================================================

-- نفس منطق src/lib/arabic.ts بالحرف (فيه اختبار بيقارن الاتنين)
-- ملاحظة على translate: لما يكون النص الهدف أقصر من المصدر، الحروف الزيادة
-- بتتشال — وده اللي بنستغله عشان نشيل الهمزة المفردة (ء) في آخر القايمة.
create or replace function ar_norm(t text) returns text
language sql immutable parallel safe as $$
  select lower(btrim(regexp_replace(
    translate(
      regexp_replace(coalesce(t, ''), E'[ً-ْٰـ]', '', 'g'),  -- تشكيل وتطويل
      E'أإآٱىئؤةء',  -- أ إ آ ٱ ى ئ ؤ ة ء
      E'ااااييوه'         -- ا ا ا ا ي ي و ه  (و"ء" بتتشال)
    ),
    '\s+', ' ', 'g')));
$$;

-- array_to_string معرّفة stable، والأعمدة المتولدة بتطلب immutable.
-- التحويل من text[] لـ text حتمي، فالالتفاف ده آمن.
create or replace function phones_text(p text[]) returns text
language sql immutable parallel safe as $$
  select array_to_string(coalesce(p, '{}'), ' ');
$$;

alter table families add column if not exists search_name text
  generated always as (ar_norm(head_name)) stored;
alter table families add column if not exists search_phones text
  generated always as (phones_text(phones)) stored;

create index if not exists families_search_name_trgm on families using gin (search_name gin_trgm_ops);
create index if not exists families_search_phones_trgm on families using gin (search_phones gin_trgm_ops);
-- الفهرس القديم على الاسم الخام مابقاش مستخدم في البحث
drop index if exists families_name_trgm;

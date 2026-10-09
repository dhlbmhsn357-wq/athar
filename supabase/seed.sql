-- ============================================================
-- بيانات أولية: التصنيفات، المناطق، الإعدادات، الصناديق
-- مفيش حاجة تانية تعملها: أول واحد يسجّل من شاشة البداية في الموقع بيبقى المدير تلقائيًا.
-- ============================================================

insert into categories (code, name, is_zakat_eligible, sort) values
  ('cancer',     'مريض سرطان',            true, 1),
  ('chronic',    'مرض مزمن',              true, 2),
  ('widow',      'أرملة',                 true, 3),
  ('orphans',    'أيتام',                 true, 4),
  ('divorced',   'مطلقة تعول',            true, 5),
  ('elderly',    'كبير سن بلا عائل',      true, 6),
  ('disability', 'ذوي إعاقة',             true, 7),
  ('debtor',     'غارم',                  true, 8),
  ('student',    'طالب علم',              true, 9),
  ('poor',       'أسرة فقيرة',            true, 10)
on conflict (code) do nothing;

-- شجرة المناطق: عدّل الأسماء حسب البلد
with town as (
  insert into areas (name) values ('البلد') returning id
)
insert into areas (name, parent_id)
select n, town.id from town, unnest(array['الحي الشرقي','الحي الغربي','الحي القبلي','الحي البحري','العزبة']) n;

insert into settings (key, value) values
  ('quorum',           '{"mode":"count","normal":3,"urgent":2}'),
  ('review_months',    '6'),
  ('grace_days',       '7'),
  ('need_score_weights', '{"income":35,"illness":25,"housing":15,"provider":15,"orphans":10}')
on conflict (key) do nothing;

insert into funds (name, kind) values
  ('صندوق الزكاة', 'zakat'),
  ('الصدقات العامة', 'sadaqa'),
  ('كفالة الأيتام', 'orphan'),
  ('الحالات العاجلة', 'urgent');

# تقرير الفحص الشامل — أثر

فحص كامل للمشروع (٤٤٣٣ سطر TS/TSX + ١٨٧٦ سطر SQL) بتاريخ ٢٠٢٦-١٠-٠٩.
اللي عليه علامة **مُثبَت** اتجرّب فعليًا على Postgres حقيقي (PGlite) بنفس تخطيط Supabase
(أدوار `authenticated`/`anon`، `auth.uid()`، الصلاحيات) — مش استنتاج من قراءة الكود.

| # | المشكلة | الخطورة | الحالة | الإصلاح |
| --- | --- | --- | --- | --- |
| S1 | الحساب الموقوف يرجّع نفسه نشط | قاتلة | مُثبَت | `profiles_guard` + سياسة `prof_read` أضيق |
| S2 | تخطّي اعتماد اللجنة بتعديل مباشر | قاتلة | مُثبَت | `families_guard` + انتقالات محصورة |
| S3 | حلقة في شجرة المناطق تعلّق المنصة كلها | قاتلة | مُثبَت | `areas_no_cycle` + سقف عمق في `area_subtree` + القايمة |
| S4 | التسجيل الذاتي مفتوح + تسريب بيانات الأعضاء | عالية | مُثبَت | `member_invites` + `is_member()` |
| S5 | أي مستخدم يعلّق مستند على أي حالة | متوسطة | مُثبَت | `doc_insert` مربوطة بالحالة + سياسات التخزين |
| C1 | سبب تغيير حالة الملف بيتم تجاهله في الإنتاج | عالية | مؤكدة بالكود | `set_family_status` + عمود `status_note` |
| C2 | إعداد "إعادة التقييم كل X شهور" مش مستخدم | متوسطة | مؤكدة بالكود | `review_months()` |
| C3 | النصاب بالنسبة بيحسب الأعضاء الموقوفين | عالية | مُثبَت | استثناء الموقوفين + سقف النصاب |
| C4 | استيراد Excel بيفشل كله لو المكرر مش متخطّى | عالية | مؤكدة بالكود | إعادة المحاولة صف صف + عرض المرفوض |
| C5 | أرقام التليفون الأقصر من ١٠ أرقام بتتشال بالصمت | متوسطة | مؤكدة بالكود | تحذير وحجب الحفظ |
| C6 | الرقم القومي ١٤ رقم تحذير بس، مش شرط | متوسطة | مؤكدة بالكود | `nidBad` بتمنع الحفظ |
| C7 | درجة الاحتياج محسوبة في المتصفح والقاعدة بتستلمها كما هي | عالية | مُثبَت (مع S2) | `compute_need_score` في القاعدة |
| Q1 | `strict` مقفول في TypeScript | متوسطة | مؤكدة | `"strict": true` |
| Q2 | مفيش Error Boundary — أي خطأ = شاشة بيضاء | متوسطة | مؤكدة | `ErrorBoundary` |
| Q3 | مفيش حماية على المسارات (routes) | متوسطة | مؤكدة | `<Only when=…>` على كل مسار |
| Q4 | كلمات سر الأعضاء من `Math.random()` | متوسطة | مؤكدة | `crypto.getRandomValues` |
| Q5 | طبقة الصلاحيات (RLS) مش متغطية باختبارات | متوسطة | مؤكدة | `tests/db-security.test.mjs` (٤٠ فحص) |
| Q6 | استعلام لوحة التحكم بيتكرر مع كل تنقل | منخفضة | مؤكدة | بادج كل ٣٠ ثانية + استعلام واحد في المهام |
| Q7 | نص البحث مش منضّف بالكامل لـ PostgREST | منخفضة | مؤكدة | تنضيف أوسع للرموز |
| Q8 | ثغرة في `xlsx` + مفيش security headers + مفيش CI | منخفضة | مؤكدة | xlsx 0.20.3 + headers + robots + CI |
| Q9 | مفيش طريقة لسحب طلب من اللجنة | منخفضة | مؤكدة | `withdraw_request` + زرار |
| Q10 | الباحث يقدر يرفع للجنة (README بيقول المشرف) | منخفضة | مُثبَت | الرفع للمشرف والمدير |

---

## أولًا: ثغرات أمنية وسلامة بيانات

### S1 — الحساب الموقوف يقدر يرجّع نفسه نشط (قاتلة، مُثبَت)

سياسة `prof_self` في [0002_security.sql](supabase/migrations/0002_security.sql):

```sql
create policy prof_self on profiles for update to authenticated
  using (id = auth.uid() or has_role('admin'));
```

مفيش `with check` ومفيش تحديد للأعمدة، فـ Postgres بيستخدم نفس شرط `using` للتحقق —
يعني المستخدم يقدر يعدّل **أي عمود** في سطره، ومن بينهم `is_active`.

وبما إن `has_role()` معتمدة على `is_active`، فالمدير لما يوقف حساب، صاحب الحساب
يبعت طلب واحد لـ REST API (`PATCH /rest/v1/profiles?id=eq.<me>` بالتوكن اللي معاه)
ويرجع نشط بكل أدواره. الإيقاف بقى زينة.

نتيجة التجربة: `VULNERABLE P1 → is_active = true again, all roles restored`

### S2 — تخطّي اعتماد اللجنة (قاتلة، مُثبَت)

```sql
create policy fam_update on families for update to authenticated using (can_edit_family(id));
```

السياسة بتقول "تعدّل الحالة" — بس مفيش حصر للأعمدة. يعني أي مشرف منطقة (أو باحث على
حالة جديدة) يقدر يبعت `PATCH` ويحوّل الحالة لـ `approved` ويحدد `need_score = 100`
من غير أي تصويت. الواجهة بتعرض الاختيارات المحدودة بس، لكن الـ API مفتوح.

نتيجة التجربة: `VULNERABLE P2 → status=approved, need_score=100 (forged)`

ده أخطر واحد في القايمة من ناحية المعنى: كل منطق اللجنة والنصاب اللي اتبُني في
`resolve_request` ممكن يتخطّى بسطر واحد.

### S3 — حلقة في شجرة المناطق تعلّق المنصة كلها (قاتلة، مُثبَت)

`area_subtree` فيها `with recursive` من غير حماية من الحلقات:

```sql
with recursive t as (
  select id from areas where id = root
  union all select a.id from areas a join t on a.parent_id = t.id
) select id from t;
```

وشاشة **الإعدادات ← المناطق** بتسمح للمدير يخلّي منطقة تابعة لفرع من فروعها
(الفلتر `a.id !== edit.id` بيمنع الأب يبقى نفسه بس، مش بيمنع الأب يبقى ابنه):

```
البلد ← الحي الشرقي، وبعدين: البلد تابعة للحي الشرقي
```

ولأن `my_supervised_areas()` → `can_see_family()` بتتنادى في **كل** استعلام على
`families`، الحلقة دي بتوقف المنصة كلها لكل المستخدمين، مش بس صفحة المناطق.
في التجربة الاستعلام ماخلصش خلاص (قعد يلف لحد ما أوقفناه بعد ٥ دقايق،
و`statement_timeout` نفسه مانفعش).

### S4 — التسجيل الذاتي مفتوح وبيادي لتسريب بيانات الأعضاء (عالية، مُثبَت)

الـ README بيقول: «أول واحد يسجّل هو المدير، وبعد كده الشاشة دي بتختفي للأبد
**ومحدش يقدر يسجّل لوحده**». الجزء الأخير مش صحيح:

- `VITE_SUPABASE_URL` و anon key موجودين في ملف الجافاسكريبت المنشور (طبيعي في Supabase).
- Email provider لازم يفضل مفتوح عشان `createMember` تشتغل (المدير بيضيف الأعضاء بـ `signUp`).
- يعني أي حد على الإنترنت يقدر يعمل `signUp` ويبقى `authenticated` من غير أدوار.

ومن غير أدوار برضه بيقرا:

```sql
create policy prof_read on profiles for select to authenticated using (true);
create policy set_read  on settings for select to authenticated using (true);
create policy ref_read  on areas    for select to authenticated using (deleted_at is null);
```

نتيجة التجربة:
```
VULNERABLE P6  → 3 profiles readable, sample phone 01099999999
VULNERABLE P6b → areas=6, quorum={"mode":"count","normal":3,"urgent":2}
blocked    P6c → anonymous (not signed in) sees nothing
```

الحمد لله الزائر غير المسجّل مش بيشوف حاجة (كل السياسات `to authenticated`)،
فالثغرة محتاجة خطوة تسجيل — وهي متاحة حاليًا. بيانات الحالات نفسها محمية
(`can_see_family`)، اللي بيتسرّب هو **أسماء وتليفونات كل أعضاء الجمعية** وشجرة
المناطق وقواعد النصاب.

### S5 — أي مستخدم يعلّق مستند على أي حالة (متوسطة، مُثبَت)

```sql
create policy doc_insert on documents for insert to authenticated with check (created_by = auth.uid());
```

الشرط الوحيد إنك تكتب اسمك في `created_by`. مفيش `can_edit_family(owner_id)`.
في التجربة موزّع (مش شايف الحالة أصلًا) علّق عليها مستند بنجاح:

`VULNERABLE P3 → inserted (rows of that family visible to them: 0)`

وبالمثل سياسة التخزين `docs_upload` بتقبل أي رفع من أي مستخدم مسجّل لأي مسار جوه
الـ bucket، و`docs_read` بتدّي قراءة على **كل** الـ bucket لأربع أدوار من غير ربط
بالحالة — فمن ناحية الدفاع المتعدّد الطبقات، اللي بيحمي المستندات الحساسة حاليًا هو
إن المسار نفسه مخزّن في جدول محمي، مش التخزين.

---

## ثانيًا: أخطاء منطقية وفقدان بيانات

### C1 — سبب تغيير حالة الملف بيضيع في الإنتاج (عالية)

شاشة "إيقاف / إنهاء" بتفرض على المستخدم يكتب السبب:

```ts
if (!note.trim()) throw new Error('اكتب السبب')
await repo.setFamilyStatus(f.id, s, note.trim())
```

الواجهة في [repo.ts](src/lib/db/repo.ts) بتوعد بحفظه: `setFamilyStatus(id, status, note?)`.
و`demoRepo` فعلًا بيكتبه في السجل. لكن تنفيذ الإنتاج:

```ts
async setFamilyStatus(id: string, status: FamilyStatus) {   // ← note مش موجودة
  check(await this.sb.from('families').update({ status }).eq('id', id))
}
```

يعني الجمعية بتسأل الموظف "ليه أوقفت الأسرة دي؟" وبترمي الإجابة. سجل التدقيق
بيسجّل تغيير الحالة بس من غير السبب — وده بالتحديد اللي بيلزم عند أي مراجعة.

### C2 — إعداد إعادة التقييم مش مستخدم (متوسطة)

في الإعدادات فيه حقل "إعادة تقييم الحالة المعتمدة كل ___ شهور"، وبيتحفظ في
`settings.review_months`. وقاعدة البيانات بتتجاهله:

```sql
update families set status = 'approved', next_review_at = current_date + interval '6 months'
```

`demoRepo` بيحترم الإعداد، فالنسخة التجريبية والإنتاج بيتصرفوا بشكل مختلف.
(وبالمثل `grace_days` و`need_score_weights` في `seed.sql` مزروعين ومحدش بيقراهم.)

### C3 — النصاب بالنسبة بيحسب الموقوفين (عالية، مُثبَت)

```sql
select count(distinct user_id) into members from user_roles where role = 'committee';
```

من غير `join profiles on is_active` — بخلاف `has_role` اللي بتستثني الموقوف.
فلو اللجنة ٤ أعضاء واتنين اتوقفوا والنصاب ١٠٠٪، الطلب بيطلب ٤ أصوات ومش موجود
غير اتنين يقدروا يصوّتوا → **الطلب عالق للأبد** ومفيش طريقة لسحبه (شوف Q9).
نفس المشكلة في `committee_size()` اللي بتظهر للمستخدم "٤ أعضاء".

نتيجة التجربة: `VULNERABLE P4 → required=2 votes but only 1 member can actually vote`

### C4 — استيراد Excel بيفشل كله لو شيلت علامة "تخطّى المكرر" (عالية)

الواجهة بتعرض الخيار وبتقول في النتيجة «مكررة (اتضافت برضه)». لكن في
`importFamilies` لما `skipDuplicates = false` الصفوف المكررة بتدخل `toInsert`،
وبعدين:

```ts
check(await this.sb.from('families').insert(chunk.map(...)))   // دفعات ٢٠٠
```

والقاعدة فيها `unique index families_national_id_uq`. أول صف مكرر بيرمي
`23505 duplicate key` → **الدفعة كلها (٢٠٠ صف) بتتلغي**، والمستخدم بيشوف رسالة
Postgres بالإنجليزي. وأسوأ: لو الفشل حصل في دفعة متأخرة، الدفعات اللي قبلها
اتسجلت فعلًا وسطر `import_batches` فضل بأرقام غلط.

### C5 — أرقام التليفون القصيرة بتتشال بالصمت (متوسطة)

في [FamilyForm.tsx](src/pages/FamilyForm.tsx):

```ts
const phones = f.phones.map((p) => p.trim()).filter((p) => p.length >= 10)
```

نفس المتغير مستخدم لكشف التكرار **وللحفظ**. فلو الباحث كتب رقم أرضي ٨ أرقام
أو غلط في رقم، الحقل بيتحفظ فاضي من غير أي تنبيه — والرقم هو الطريقة الوحيدة
للوصول للأسرة.

### C6 — الرقم القومي: تحذير بس (متوسطة)

```ts
const nidBad = !!nid && !/^\d{14}$/.test(nid)
```

`nidBad` بتتعرض كنص أحمر تحت الحقل، وماحدش بيستخدمها في `disabled` بتاعة زر الحفظ
(اللي بيتحقق من `nidDup` و`head_name` بس). يعني رقم قومي ٦ أرقام بيتحفظ،
وكشف التكرار اللي كل النظام قايم عليه بيبقى غير موثوق.

### C7 — درجة الاحتياج محسوبة في المتصفح (عالية)

`needScore()` كلها TypeScript، والقاعدة بتقبل أي `need_score` جاي من العميل
(الحد الوحيد `check (need_score between 0 and 100)`). مع S2 ده معناه إن أي مشرف
يقدر يخلي أسرة في أول القايمة. وكمان الأوزان متكتوبة مرتين: في `needScore.ts`
وفي `settings.need_score_weights` اللي محدش بيقراه.

---

## ثالثًا: متانة وجودة

### Q1 — `strict` مقفول في TypeScript (متوسطة)

[tsconfig.app.json](tsconfig.app.json) فيه `noUnusedLocals` و`noFallthroughCasesInSwitch`
لكن **مفيش `strict`** — يعني `strictNullChecks` مقفول، في مشروع كل أنواعه
مليانة `| null`. أي `x.y` على قيمة فاضية هيطلع وقت التشغيل مش وقت البناء.

الخبر الحلو: شغّلت `tsc` بـ `strict: true` على الكود الحالي → **صفر أخطاء**.
يعني الكود مكتوب صح أصلًا، الإعداد بس ناقص.

### Q2 — مفيش Error Boundary (متوسطة)

مفيش `componentDidCatch` ولا `ErrorBoundary` في المشروع. أي خطأ في أي شاشة
= شاشة بيضاء فاضية، والباحث في الشارع مش هيعرف يعمل إيه.

### Q3 — مفيش حماية على المسارات (متوسطة)

`NAV` في [AppShell.tsx](src/components/AppShell.tsx) بيخفي اللينكات حسب الدور،
لكن `<Routes>` في [App.tsx](src/App.tsx) مفتوحة. أي مستخدم يكتب `#/members`
أو `#/settings` أو `#/import` بيشوف الشاشة كاملة بأزرارها. القاعدة هي اللي
بترفض في الآخر (الحمد لله)، فالنتيجة رسايل خطأ محتارة مش اختراق — لكنها تجربة
سيئة وبتخلي سطح الهجوم أوضح من اللازم.

### Q4 — كلمات سر الأعضاء من `Math.random()` (متوسطة)

```ts
const genPassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: 8 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}
```

`Math.random()` مش مولّد عشوائية آمن. والمتصفح فيه `crypto.getRandomValues`
جاهز ومجاني. دي كلمات السر الحقيقية اللي بيدخل بيها الفريق.

### Q5 — طبقة الصلاحيات مش متغطية باختبارات (متوسطة)

الاختباران في `tests/` ممتازين لكنهم بيشتغلوا بصلاحية مالك الجداول، يعني **RLS
مابتتفعّلش فيهم خلاص**. كل ثغرات S1–S5 فوق كانت هتتكشف من أول يوم باختبار واحد
بيعمل `set role authenticated`.

### Q6 — استعلامات مكررة (منخفضة)

- `AppShell` بينادي `repo.dashboard()` مع كل تغيير مسار — ودي دالة فيها ٩ استعلامات فرعية، عشان رقمين على البادج.
- `Tasks.tsx` فيه `useAsync(..., [data])` تاني بيجيب ٥٠٠ مهمة مع كل تغيير فلتر.

### Q7 — نص البحث مش منضّف بالكامل (منخفضة)

```ts
const s = f.q.trim().replace(/[%,()]/g, '')
q = q.or(`head_name.ilike.%${s}%,...,phones.cs.{${s}}`)
```

`{` و`}` و`\` و`*` مش متشالين، فالبحث عن `{` بيرجع 400 من PostgREST.
مش ثغرة حقن (الفاصلة والأقواس متشالين) لكنه كسر.

### Q8 — تبعيات وإعدادات نشر (منخفضة)

- `xlsx@0.18.5`: Prototype Pollution + ReDoS، و`npm audit` بيقول `fix: false`
  (النسخة المصلّحة على CDN بتاع SheetJS مش على npm). الملف اللي بيتقرا جاي من
  المستخدم، فالكود بيشغّل parser معروف إنه مثقوب على مدخل غير موثوق.
  (باقي الـ ٨ ثغرات كلها في أدوات البناء — tailwind/vite — ومش بتوصل للمتصفح.)
- `vercel.json` من غير أي security headers (`X-Frame-Options`، CSP، `Referrer-Policy`)،
  والكود نفسه فيه `const embedded = window.self !== window.top` يعني الفكرة واردة.
- مفيش CI: مفيش حاجة بتشغّل `build` و`test:db` على GitHub قبل الدمج.
- ٧ تحذيرات oxlint (نداء `Date` وقت الرسم، `setState` جوه `useEffect`، `key` ناقصة).
- مفيش `robots.txt` ولا `noindex` لمنصة خاصة.

### Q9 — مفيش طريقة لسحب طلب من اللجنة (منخفضة)

`request_status` فيه `withdrawn` ومفيش سياسة `UPDATE` على `approval_requests` خلاص،
فالقيمة دي مستحيل توصلها. ومع C3 (نصاب مش قابل للوصول) الحالة بتفضل
`pending_approval` للأبد من غير مخرج.

### Q10 — الباحث يقدر يرفع للجنة (منخفضة، مُثبَت)

`submit_family_for_approval` بتتحقق من `can_edit_family` اللي بترجع true للباحث
على الحالات `new`/`researching`. والـ README موزّع الأدوار كده: الباحث «يسجّل
حالات وبحث ميداني»، والمشرف هو اللي «يرفع للجنة».

`VULNERABLE P8 → request opened by a researcher`

---

## حاجات شُفت وطلعت سليمة

- `anon` مش شايف أي حاجة — كل السياسات `to authenticated` (اختبرتها).
- المكلَّف بمهمة **مش** قادر يسندها لحد تاني: `using` بتتطبق كـ `with check` كذلك
  فالتعديل اترفض (اختبرتها).
- منع الحذف النهائي للسجلات المالية والتصويت شغال فعلًا (`forbid_delete`).
- `handle_new_user` فيها `pg_advisory_xact_lock` صح، فمفيش مديرين اتنين لو
  سجّلوا في نفس اللحظة.
- `admin_set_password` بـ bcrypt من `extensions.crypt` ومحصورة على المدير (اختبرتها).
- `Modal` مبني على `<dialog>` + `showModal()` فالتركيز والـ Escape شغالين مجانًا.
- `HashRouter` فمفيش حاجة لـ rewrite في Vercel.
- التعامل مع الأرقام العربي والصفر اللي Excel بيشيله من أول التليفون معمول صح.

---

## الإصلاح — اتقفلت كلها

كل الـ ٢٢ نقطة اتحلّت واتأكدت. تفاصيل قاعدة البيانات في
[0004_hardening.sql](supabase/migrations/0004_hardening.sql).

### إزاي اتأكدنا

**٧٧ فحص بيعدّوا خضار** (`npm run test:db`) موزّعين على ٣ ملفات:

| الملف | بيغطّي |
| --- | --- |
| `db-accounts.test.mjs` | أول مدير، الدعوات، كلمات السر، الإيقاف، **S1**، **S4** |
| `db-committee.test.mjs` | النصاب، التصويت، كشف التكرار، منع الحذف النهائي |
| `db-security.test.mjs` (جديد) | **RLS نفسها** بدور `authenticated` — كل ثغرة فوق مع الأدوار الحقيقية |

ملف الأمان الجديد بيشتغل بدور `authenticated` زي العميل بالظبط (مش بصلاحية مالك
الجداول زي الاختبارات القديمة)، وفيه ٤٠ فحص. ومن ضمنهم فحص بيقارن
`compute_need_score` في SQL مع `needScore` في TypeScript على **٥٤٠٠ حالة** —
الاتنين بيطلعوا نفس الرقم بالظبط، فمفيش فرصة إن حساب الدرجة يتفرّق بين الاتنين.

**و٩ تأكيدات في المتصفح على النسخة التجريبية** (١٦٧ حالة):

- الرقم القومي الناقص والتليفون الناقص بيمنعوا الحفظ ويظهروا تحذير مكتوب.
- الباحث على `#/settings` و`#/members` و`#/import` بيشوف «الصفحة دي مش من صلاحيتك»،
  وفي نفس الوقت لسه شايف حالاته (٨٦ من ١٦٧).
- إيقاف حالة من غير سبب بيترفض، وبسبب بيتحفظ ويظهر في صفحة الحالة
  تحت «سبب آخر تغيير» — ده اللي كان بيترمي قبل كده.
- سحب طلب من اللجنة من غير سبب بيترفض، وبسبب بيتم والطلب بيختفي من قايمة الانتظار.

**وكمان:** `npm run build` خضرا، `npm run lint` **صفر تحذيرات** (كانت ٧)،
و`npm audit --omit=dev` = **صفر ثغرات** في اللي بيوصل للمتصفح.

### اللي قصدنا نسيبه

`npm audit` الكامل لسه بيطلع ٨ تنبيهات — كلها في `tailwindcss@3` و
`vite-plugin-singlefile` (أدوات بناء، `devDependencies`، مش بتوصل للمتصفح).
إصلاحهم معناه ترقية Tailwind لـ v4 اللي بيغيّر طريقة الإعداد كلها ويخاطر بشكل
المنصة — ده شغل ترقية مستقل، مش جزء من تحصين أمني.

// اختبار طبقة الصلاحيات نفسها (RLS) — بيشتغل بدور authenticated زي العميل بالظبط،
// مش بصلاحية مالك الجداول. كل حالة هنا كانت ثغرة مفتوحة قبل 0004 (شوف AUDIT.md).
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'
import { needScore } from '../src/lib/needScore.ts'

const root = process.argv[2] ?? process.cwd()
const db = new PGlite({ extensions: { pg_trgm, pgcrypto } })
await db.exec(`
  create schema extensions; create extension pgcrypto with schema extensions;
  create role authenticated; create role anon;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', encrypted_password text, updated_at timestamptz);
  create table auth._uid (v uuid);
  create function auth.uid() returns uuid language sql stable as $$ select v from auth._uid limit 1 $$;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
`)
await db.exec(fs.readFileSync(`${root}/supabase/setup.sql`, 'utf8'))
// نفس الصلاحيات اللي Supabase بتديها للأدوار دي
await db.exec(`grant usage on schema public, auth to authenticated, anon;
  grant all on all tables in schema public to authenticated, anon;
  -- المنحة الشاملة بتلغي الـ revoke اللي في 0008، فبنرجّعه عشان نطابق Supabase
  revoke execute on all functions in schema public from public, anon;
  grant execute on function needs_setup() to anon;
  grant all on all sequences in schema public to authenticated, anon;
  grant all on auth._uid to authenticated, anon;
  grant usage on schema storage to authenticated, anon;
  grant all on all tables in schema storage to authenticated, anon;`)

let fails = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) fails++ }
const q = async (s) => (await db.query(s)).rows
const one = async (s) => (await q(s))[0]
/** لازم ينفع */
const allow = async (m, sql) => { try { await db.exec(sql); ok(true, m) } catch (e) { ok(false, `${m} — ${e.message}`) } }
/** لازم يترفض */
const deny = async (m, sql) => { try { await db.exec(sql); ok(false, `${m} — اتنفّذ وكان المفروض يترفض`) } catch { ok(true, m) } }

const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const root_ = async (s) => { await db.exec(`reset role; ${s}`) }
const rootOne = async (sql) => { await db.exec('reset role'); return (await q(sql))[0] }
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }

// 1 مدير · 2 مشرف على حي · 3 باحث · 4 موزّع · 5 عضو لجنة · 6 حساب من غير أدوار
await root_(`insert into auth.users (id, email, raw_user_meta_data) values
  ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
const area = await one(`select id, name from areas where parent_id is not null order by name limit 1`)
await root_(`insert into member_invites (username, full_name, roles) values
   ('sup','مشرف','[{"role":"supervisor","area_id":"${area.id}"}]'),
   ('res','باحث','[{"role":"researcher"}]'),
   ('dis','موزّع','[{"role":"distributor"}]'),
   ('com','لجنة','[{"role":"committee"}]'),
   ('non','بلا دور','[]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','sup@athar.local','{"username":"sup"}'),
   ('${U(3)}','res@athar.local','{"username":"res"}'),
   ('${U(4)}','dis@athar.local','{"username":"dis"}'),
   ('${U(5)}','com@athar.local','{"username":"com"}'),
   ('${U(6)}','non@athar.local','{"username":"non"}');
  update profiles set phone = '01099999999' where id = '${U(1)}';`)

console.log('\n— S4: حساب من غير أدوار')
await as(6)
ok((await one(`select count(*)::int n from profiles`)).n === 1, 'a role-less account sees only its own profile')
ok((await one(`select count(*)::int n from areas`)).n === 0, 'a role-less account cannot read the area tree')
ok((await one(`select count(*)::int n from settings`)).n === 0, 'a role-less account cannot read the quorum rules')
await db.exec(`reset role; set role anon`)
ok((await one(`select count(*)::int n from profiles`)).n === 0, 'an anonymous visitor sees nothing')

console.log('\n— S2 + C7: الاعتماد ودرجة الاحتياج')
await as(1)
await allow('admin registers a case', `insert into families (head_name, area_id, monthly_income, members_count, housing, rent, has_provider, created_by)
  values ('أم محمد','${area.id}', 600, 4, 'rented', 400, false, '${U(1)}')`)
const fam = await one(`select id, need_score from families limit 1`)
ok(fam.need_score > 0, `need_score computed by the database = ${fam.need_score}`)
await as(2)
await deny('a supervisor cannot approve a case directly', `update families set status='approved' where id='${fam.id}'`)
await allow('a supervisor can still suspend a case', `update families set status='suspended' where id='${fam.id}'`)
await allow('a supervisor can re-open a case', `update families set status='researching' where id='${fam.id}'`)
await db.exec(`update families set need_score = 100 where id='${fam.id}'`)
ok((await one(`select need_score from families where id='${fam.id}'`)).need_score === fam.need_score,
  'a forged need_score is overwritten by the database')

console.log('\n— C7: درجة الاحتياج في القاعدة = نفسها في المتصفح')
const cats = await (async () => { await db.exec('reset role'); return q(`select id, code, name from categories`) })()
let mismatch = 0
const grid = []
for (const income of [0, 400, 1200, 2500, 4000])
  for (const members of [1, 3, 7])
    for (const housing of [null, 'owned', 'rented', 'family'])
      for (const rent of [0, 300, 900])
        for (const provider of [true, false])
          for (const codes of [[], ['cancer'], ['chronic'], ['disability'], ['widow', 'chronic']])
            for (const orphans of [0, 1, 3])
              grid.push({ income, members, housing, rent, provider, codes, orphans })
for (const g of grid) {
  const ids = cats.filter((c) => g.codes.includes(c.code)).map((c) => c.id)
  const ts = needScore({
    monthly_income: g.income, members_count: g.members, housing: g.housing, rent: g.rent,
    has_provider: g.provider, category_ids: ids, orphans: g.orphans,
  }, cats).total
  const pg = (await one(`select compute_need_score(${g.income}, ${g.members},
    ${g.housing ? `'${g.housing}'` : 'null'}::housing_type, ${g.rent}, ${g.provider},
    '{${g.codes.join(',')}}'::text[], ${g.orphans}) s`)).s
  if (ts !== pg) { if (mismatch < 3) console.log('   mismatch', JSON.stringify(g), `ts=${ts} pg=${pg}`); mismatch++ }
}
ok(mismatch === 0, `TypeScript and SQL agree on all ${grid.length} need-score cases`)

console.log('\n— S5: المستندات')
await as(4)
await deny('a distributor cannot attach a document to a case they cannot see',
  `insert into documents (owner_type, owner_id, kind, storage_path, created_by)
   values ('family','${fam.id}','national_id','x/y.jpg','${U(4)}')`)
await as(2)
await allow('the area supervisor can attach a document',
  `insert into documents (owner_type, owner_id, kind, storage_path, created_by)
   values ('family','${fam.id}','income','families/${fam.id}/a.jpg','${U(2)}')`)
await allow('the area supervisor uploads the file itself',
  `insert into storage.objects (bucket_id, name) values ('documents','families/${fam.id}/a.jpg')`)
ok((await one(`select count(*)::int n from storage.objects`)).n === 1, 'the supervisor can read the file they uploaded')
await as(4)
ok((await one(`select count(*)::int n from storage.objects`)).n === 0, 'a distributor cannot read files of a case they cannot see')
await as(1)
await allow('a sensitive document is attached by the admin',
  `insert into documents (owner_type, owner_id, kind, storage_path, is_sensitive, created_by)
   values ('family','${fam.id}','medical_report','families/${fam.id}/m.pdf', true, '${U(1)}');
   insert into storage.objects (bucket_id, name) values ('documents','families/${fam.id}/m.pdf')`)
await as(2)
ok((await one(`select count(*)::int n from storage.objects`)).n === 1,
  'a supervisor cannot reach the sensitive file even by guessing its path')

console.log('\n— S3: شجرة المناطق')
await as(1)
const town = await one(`select id from areas where parent_id is null limit 1`)
await deny('an area cannot become a child of its own branch',
  `update areas set parent_id = '${area.id}' where id = '${town.id}'`)
await deny('an area cannot be its own parent', `update areas set parent_id = id where id = '${town.id}'`)
ok((await one(`select count(*)::int n from area_subtree('${town.id}')`)).n >= 2, 'area_subtree still returns the branch')

console.log('\n— C3: النصاب')
await root_(`insert into member_invites (username, full_name, roles) values ('c2','لجنة ٢','[{"role":"committee"}]');
  insert into auth.users (id, email, raw_user_meta_data) values ('${U(7)}','c2@athar.local','{"username":"c2"}');
  update profiles set is_active = false where id = '${U(7)}';
  update settings set value = '{"mode":"percent","normal":100,"urgent":100}' where key = 'quorum';`)
await as(1)
ok((await one(`select committee_size() n`)).n === 1, 'committee_size ignores suspended members')
ok((await one(`select required_votes(false) n`)).n === 1, 'percent quorum ignores suspended members')
await root_(`update settings set value = '{"mode":"count","normal":9,"urgent":9}' where key = 'quorum'`)
await as(1)
ok((await one(`select required_votes(false) n`)).n === 1, 'a fixed quorum larger than the committee is capped')

console.log('\n— Q10 + C1 + C2 + Q9: الرفع للجنة والقرار')
await root_(`update settings set value = '{"mode":"count","normal":1,"urgent":1}' where key = 'quorum';
  update settings set value = '9' where key = 'review_months';`)
await as(3)
await deny('a researcher cannot submit a case to the committee',
  `select submit_family_for_approval('${fam.id}', 'ملخص', false)`)
await as(2)
await allow('the area supervisor submits the case', `select submit_family_for_approval('${fam.id}', 'ملخص', false)`)
await deny('the same case cannot be submitted twice',
  `select submit_family_for_approval('${fam.id}', 'ملخص', false)`)
await deny('the status cannot be changed while the committee holds the case',
  `select set_family_status('${fam.id}', 'suspended', 'محاولة')`)
const req = await one(`select id from approval_requests limit 1`)
await as(2)
await allow('the opener withdraws the request', `select withdraw_request('${req.id}', 'ناقص مستندات')`)
ok((await one(`select status from families where id='${fam.id}'`)).status === 'researching',
  'withdrawing puts the case back under research')
await as(1)  // سجل التدقيق للمدير والمراجع بس
const wnote = await one(`select new ->> 'status_note' as note from audit_log
  where table_name = 'families' and new ->> 'status_note' is not null order by id desc limit 1`)
ok(!!wnote?.note?.includes('ناقص مستندات'), 'the withdrawal reason is kept in the audit log')
await as(2)

await as(2)
await allow('the case is submitted again', `select submit_family_for_approval('${fam.id}', 'ملخص', false)`)
const req2 = await one(`select id from approval_requests where status='open' limit 1`)
await as(5)
await allow('a committee member votes', `insert into approvals (request_id, member_id, vote) values ('${req2.id}','${U(5)}','approve')`)
const approved = await one(`select status, next_review_at from families where id='${fam.id}'`)
ok(approved.status === 'approved', 'the case is approved once the quorum is reached')
const months = Math.round((new Date(approved.next_review_at) - new Date()) / 2.63e9)
ok(months === 9, `the review date follows the review_months setting (${months} months)`)

console.log('\n— C1: سبب تغيير حالة الملف')
await as(2)
await deny('a status change without a reason is refused', `select set_family_status('${fam.id}', 'suspended', '  ')`)
await deny('a supervisor cannot approve through the RPC either', `select set_family_status('${fam.id}', 'approved', 'سبب')`)
await allow('a supervisor suspends with a reason', `select set_family_status('${fam.id}', 'suspended', 'سافرت برّه البلد')`)
await as(1)
const note = await one(`select new ->> 'status_note' as note from audit_log
  where table_name = 'families' and new ->> 'status_note' is not null order by id desc limit 1`)
ok(note?.note === 'سافرت برّه البلد', 'the reason is written to the audit log')

console.log('\n— الحذف')
await as(2)
await deny('a supervisor cannot delete a case', `select delete_family('${fam.id}', 'سبب')`)
await as(1)
await deny('a case cannot be deleted without a reason', `select delete_family('${fam.id}', '   ')`)
await allow('the admin deletes a case with a reason', `select delete_family('${fam.id}', 'اتسجلت بالغلط مرتين')`)
ok((await one(`select count(*)::int n from families where id = '${fam.id}'`)).n === 0,
  'the deleted case disappears from every list')
ok((await rootOne(`select count(*)::int n from families where id = '${fam.id}' and deleted_at is not null`)).n === 1,
  'but the row is still in the database with its reason')
await as(1)
ok((await one(`select can_see_family('${fam.id}') v`)).v === false,
  'a direct link to a deleted case shows nothing')
// الرقم القومي بيترجع متاح عشان ينفع تسجّلها من جديد صح
await as(1)
await allow('the national id is free again', `
  update families set national_id = '29001011234567' where id = '${fam.id}';
  insert into families (head_name, national_id, area_id, created_by)
  values ('أم محمد (تسجيل صحيح)', '29001011234567', '${area.id}', '${U(1)}')`)
await allow('the admin restores a deleted case', `select restore_family('${fam.id}')`)
ok((await one(`select count(*)::int n from families where id = '${fam.id}'`)).n === 1, 'the restored case is back')

await as(1)
const doc = await one(`select id from documents where is_sensitive order by created_at desc limit 1`)
await as(4)
await deny('an outsider cannot remove a document', `select remove_document('${doc.id}', 'سبب')`)
await as(1)
await deny('a document cannot be removed without a reason', `select remove_document('${doc.id}', ' ')`)
await allow('the admin removes a document with a reason', `select remove_document('${doc.id}', 'صورة مش واضحة')`)
ok((await one(`select count(*)::int n from documents where id = '${doc.id}'`)).n === 0, 'the document is gone from the list')
const left = await one(`select count(*)::int n from storage.objects`)
const gone = await one(`select count(*)::int n from storage.objects where name like '%m.pdf'`)
ok(gone.n === 0 && left.n === 1,
  `and its file can no longer be opened from storage (the other file is still there: ${left.n})`)

console.log('\n— سجل التدقيق')
await root_('')
ok((await one(`select count(*)::int n from audit_log where table_name='profiles'`)).n > 0, 'profile changes are audited')
ok((await one(`select count(*)::int n from audit_log where table_name='documents'`)).n > 0, 'documents are audited')

console.log('\n— الدوال المكشوفة على الإنترنت (RPC)')
// PostgREST بيعرض أي دالة في public كـ endpoint، وPostgres بيدّي EXECUTE لـ PUBLIC
// تلقائيًا. الزائر المجهول مالوش غير الدالة اللي شاشة أول تشغيل محتاجاها.
await db.exec('reset role')
await db.exec('set role anon')
ok((await one(`select needs_setup() v`)).v === false, 'anon لسه يقدر ينادي needs_setup')
for (const [fn, call] of [
  ['find_family_duplicates', `select * from find_family_duplicates('29001011234567', '{}')`],
  ['committee_size', `select committee_size()`],
  ['required_votes', `select required_votes(false)`],
  ['review_months', `select review_months()`],
  ['compute_need_score', `select compute_need_score(0,1,null,0,false,'{}',0)`],
  ['ar_norm', `select ar_norm('x')`],
  ['is_member', `select is_member()`],
  ['has_role', `select has_role('admin')`],
]) {
  let blocked = false
  try { await db.query(call) } catch (e) { blocked = e.code === '42501' }
  ok(blocked, `anon cannot call ${fn}`)
}

// كشف التكرار بيتخطّى الـ RLS بالتصميم، فلازم يبقى محصور على اللي بيسجّل حالات
const dup = `select * from find_family_duplicates('29001011234567', '{}')`
await as(1)
await allow('the admin can check for duplicates', dup)
await as(3)
await allow('a researcher can check for duplicates', dup)
await as(4)
await deny('a distributor cannot probe national ids for beneficiary names', dup)
await as(5)
await deny('a committee member cannot probe national ids either', dup)

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)

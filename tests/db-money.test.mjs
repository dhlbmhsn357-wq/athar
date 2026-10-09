// جداول المرحلة ٢ (الفلوس) و٣ (التوزيع) ليها سياسات مكتوبة من بدري ومحدش جرّبها.
// الملف ده بيجرّبها بالأدوار الحقيقية قبل ما تتبني عليها شاشات.
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'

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
await db.exec(`grant usage on schema public, auth to authenticated, anon;
  grant all on all tables in schema public to authenticated, anon;
  -- المنحة الشاملة فوق بتلغي الـ revoke اللي في 0007 و 0008، فبنرجّعهم
  -- عشان بيئة الاختبار تطابق Supabase الحقيقية
  revoke all on fund_balances from anon;
  revoke execute on all functions in schema public from public, anon;
  grant execute on function needs_setup() to anon;
  grant all on all sequences in schema public to authenticated, anon;
  grant all on auth._uid to authenticated, anon;`)

let fails = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) fails++ }
const q = async (s) => (await db.query(s)).rows
const one = async (s) => (await q(s))[0]
/** قراءة بصلاحية المالك (خارج RLS) لما نحتاج id عشان الخطوة اللي بعدها */
const rootOne = async (sql) => { await db.exec('reset role'); return (await q(sql))[0] }
/** الرفض الصريح أو صفر صفوف، الاتنين معناهم "مش شايف حاجة" */
const deniedOrEmpty = async (t) => {
  try { return (await one(`select count(*)::int n from ${t}`)).n === 0 } catch { return true }
}
const allow = async (m, sql) => { try { await db.exec(sql); ok(true, m) } catch (e) { ok(false, `${m} — ${e.message}`) } }
/**
 * الكتابة الممنوعة بـ RLS بترجع "نجاح" بصفر صفوف، مش استثناء.
 * فالرفض الحقيقي = استثناء أو صفر صفوف اتأثرت.
 */
const deny = async (m, sql) => {
  try {
    const r = await db.query(sql)
    ok(!r.affectedRows, `${m}${r.affectedRows ? ` — اتأثر ${r.affectedRows} سطر وكان المفروض يترفض` : ''}`)
  } catch { ok(true, m) }
}

const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const root_ = async (s) => { await db.exec(`reset role; ${s}`) }
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }

// 1 مدير · 2 أمين صندوق · 3 مسؤول متبرعين · 4 باحث · 5 موزّع · 6 مراجع · 7 لجنة
await root_(`insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await root_(`insert into member_invites (username, full_name, roles) values
   ('tre','أمين الصندوق','[{"role":"treasurer"}]'),
   ('don','مسؤول المتبرعين','[{"role":"donor_officer"}]'),
   ('res','باحث','[{"role":"researcher"}]'),
   ('dis','موزّع','[{"role":"distributor"}]'),
   ('aud','مراجع','[{"role":"auditor"}]'),
   ('com','لجنة','[{"role":"committee"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','tre@athar.local','{"username":"tre"}'),
   ('${U(3)}','don@athar.local','{"username":"don"}'),
   ('${U(4)}','res@athar.local','{"username":"res"}'),
   ('${U(5)}','dis@athar.local','{"username":"dis"}'),
   ('${U(6)}','aud@athar.local','{"username":"aud"}'),
   ('${U(7)}','com@athar.local','{"username":"com"}');`)
const fund = await one(`select id, name from funds where kind = 'zakat' limit 1`)

console.log('\n— المتبرعين والتعهدات: مين يشوف')
await as(3)
await allow('the donor officer registers a donor',
  `insert into donors (name, phone, created_by) values ('حاج كريم','01000000000','${U(3)}')`)
const donor = await rootOne(`select id from donors limit 1`)
await as(3)
await allow('the donor officer records a pledge',
  `insert into pledges (donor_id, amount, frequency, money_type, fund_id, created_by)
   values ('${donor.id}', 500, 'monthly', 'zakat', '${fund.id}', '${U(3)}')`)
await as(4)
ok((await one(`select count(*)::int n from donors`)).n === 0, 'a researcher cannot see donors')
ok((await one(`select count(*)::int n from pledges`)).n === 0, 'a researcher cannot see pledges')
await as(5)
ok((await one(`select count(*)::int n from donors`)).n === 0, 'a distributor cannot see donors')
await as(2)
ok((await one(`select count(*)::int n from donors`)).n === 1, 'the treasurer can see donors')
await deny('the treasurer cannot edit donor records',
  `update donors set name = 'تعديل' where id = '${donor.id}'`)

console.log('\n— الخزينة: التحصيل والصرف')
await as(3)
await deny('the donor officer cannot record money received',
  `insert into donations (donor_id, amount, method, fund_id, created_by)
   values ('${donor.id}', 500, 'cash', '${fund.id}', '${U(3)}')`)
await as(2)
await allow('the treasurer records money received',
  `insert into donations (donor_id, amount, method, fund_id, received_by, created_by)
   values ('${donor.id}', 500, 'cash', '${fund.id}', '${U(2)}', '${U(2)}')`)
await deny('a donation of zero or less is refused',
  `insert into donations (donor_id, amount, method, fund_id, created_by)
   values ('${donor.id}', 0, 'cash', '${fund.id}', '${U(2)}')`)
await allow('the treasurer records a disbursement',
  `insert into disbursements (fund_id, amount, kind, created_by) values ('${fund.id}', 200, 'monthly_aid', '${U(2)}')`)
await as(4)
await deny('a researcher cannot record money received',
  `insert into donations (donor_id, amount, method, fund_id, created_by)
   values ('${donor.id}', 500, 'cash', '${fund.id}', '${U(4)}')`)
ok((await one(`select count(*)::int n from donations`)).n === 0, 'a researcher cannot see donations')
ok((await one(`select count(*)::int n from disbursements`)).n === 0, 'a researcher cannot see disbursements')
await as(7)
ok((await one(`select count(*)::int n from disbursements`)).n === 1, 'the committee sees every disbursement')
await as(6)
ok((await one(`select count(*)::int n from donations`)).n === 1, 'the auditor sees the money trail')

console.log('\n— أرصدة الصناديق')
await as(4)
ok(await deniedOrEmpty('fund_balances'),
  'a researcher cannot read fund balances')
await as(5)
ok(await deniedOrEmpty('fund_balances'),
  'a distributor cannot read fund balances')
await db.exec(`reset role; set role anon`)
ok(await deniedOrEmpty('fund_balances'),
  'an anonymous visitor cannot read fund balances')
await as(7)
ok(await deniedOrEmpty('fund_balances'),
  'the committee sees no balance rather than a misleading half-balance')
await as(6)
ok((await one(`select count(*)::int n from fund_balances`)).n > 0, 'the auditor reads balances')
await as(2)
const bal = await one(`select balance from fund_balances where id = '${fund.id}'`)
ok(Number(bal?.balance) === 300, `the treasurer reads the balance (500 - 200 = ${bal?.balance})`)

console.log('\n— مفيش حذف نهائي للفلوس')
await as(1)
await allow('an urgent case is opened',
  `insert into urgent_cases (title, needed_amount, created_by) values ('عملية قلب مستعجلة', 40000, '${U(1)}')`)
await as(2)
await deny('the treasurer cannot hard-delete a donation', `delete from donations`)
await deny('the treasurer cannot hard-delete a disbursement', `delete from disbursements`)
await as(1)
await deny('the admin cannot hard-delete an urgent case', `delete from urgent_cases`)
await as(3)
await deny('the donor officer cannot hard-delete a donor', `delete from donors`)
await deny('the donor officer cannot hard-delete a pledge', `delete from pledges`)
// وبصلاحية المالك كمان، يعني الـ trigger نفسه شغال مش الـ RLS بس
await root_('')
await deny('not even the table owner can hard-delete a donation', `delete from donations`)
const kept = await rootOne(`select
  (select count(*)::int from donations) d, (select count(*)::int from disbursements) x,
  (select count(*)::int from donors) n, (select count(*)::int from urgent_cases) u`)
ok(kept.d === 1 && kept.x === 1 && kept.n === 1 && kept.u === 1, 'every financial record survived')

console.log('\n— التوزيع (المرحلة ٣)')
await as(1)
const area = await rootOne(`select id from areas where parent_id is not null limit 1`)
await as(1)
await allow('a case and a distribution cycle exist', `
  insert into families (id, head_name, area_id, created_by)
  values ('11111111-1111-1111-1111-111111111111','أم محمد','${area.id}','${U(1)}');
  insert into distribution_cycles (name, period) values ('توزيع رمضان','2027-03');`)
const cycle = await rootOne(`select id from distribution_cycles limit 1`)
await as(1)
await allow('the admin schedules a delivery', `
  insert into distribution_items (cycle_id, family_id, amount, assignee_id)
  values ('${cycle.id}','11111111-1111-1111-1111-111111111111', 300, '${U(5)}')`)
await as(5)
ok((await one(`select count(*)::int n from distribution_items`)).n === 1, 'the distributor sees their own delivery')
await allow('the distributor marks it delivered',
  `update distribution_items set status = 'delivered', delivered_at = now() where assignee_id = '${U(5)}'`)
await as(4)
ok((await one(`select count(*)::int n from distribution_items`)).n === 0,
  'a researcher does not see deliveries assigned to others')
await as(1)
await deny('a delivery cannot be hard-deleted', `delete from distribution_items where true`)

console.log('\n— جداول لسه قراءة بس (مقصودة لحد ما تتبني شاشاتها)')
await as(2)
await deny('pledge_dues is still read-only on purpose',
  `insert into pledge_dues (pledge_id, period, due_date, expected_amount)
   select id, '2027-01', current_date, 100 from pledges limit 1`)
await deny('custody is still read-only on purpose',
  `insert into custody (cycle_id, volunteer_id) values ('${cycle.id}', '${U(5)}')`)
await deny('stock_moves is still read-only on purpose',
  `insert into stock_moves (item_id, qty, direction)
   select gen_random_uuid(), 1, 'in' where false`)

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)

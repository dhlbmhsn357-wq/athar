// المتبرعين والتحصيل الشهري: الصلاحيات + حساب المستحق والمحصّل + الإلغاء.
// كل الكتابة في جداول الفلوس بتمر من دوال، فالاختبار هنا بيغطي الطريق الوحيد.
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
  grant all on all sequences in schema public to authenticated, anon;
  grant all on auth._uid to authenticated, anon;
  revoke all on fund_balances from anon;
  revoke execute on all functions in schema public from public, anon;
  grant execute on function needs_setup() to anon;`)

let bad = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) bad++ }
const q = async (s) => (await db.query(s)).rows
const one = async (s) => (await q(s))[0]
const rootOne = async (s) => { await db.exec('reset role'); return (await q(s))[0] }
const allow = async (m, sql) => { try { await db.exec(sql); ok(true, m) } catch (e) { ok(false, `${m} — ${e.message}`) } }
const deny = async (m, sql) => {
  try { const r = await db.query(sql); ok(!r.affectedRows, `${m}${r.affectedRows ? ' — اتنفّذ' : ''}`) } catch { ok(true, m) }
}
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }

// 1 مدير · 2 أمين صندوق · 3 مسؤول متبرعين · 4 باحث
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('tre','أمين الصندوق','[{"role":"treasurer"}]'),
   ('don','مسؤول المتبرعين','[{"role":"donor_officer"}]'),
   ('res','باحث','[{"role":"researcher"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','tre@athar.local','{"username":"tre"}'),
   ('${U(3)}','don@athar.local','{"username":"don"}'),
   ('${U(4)}','res@athar.local','{"username":"res"}');`)
const zakat = await rootOne(`select id from funds where kind = 'zakat' limit 1`)

console.log('\n— تسجيل متبرع وتعهد شهري')
await as(3)
await allow('the donor officer registers a donor',
  `insert into donors (name, phone, created_by) values ('حاج كريم','01000000001','${U(3)}')`)
const donor = await rootOne(`select id from donors limit 1`)
await as(3)
await allow('a 500/month pledge due on the 5th', `
  insert into pledges (donor_id, amount, frequency, due_day, money_type, fund_id, start_date, created_by)
  values ('${donor.id}', 500, 'monthly', 5, 'zakat', '${zakat.id}', date '2027-01-01', '${U(3)}')`)
await as(4)
await deny('a researcher cannot register donors',
  `insert into donors (name, created_by) values ('حد','${U(4)}')`)

console.log('\n— استحقاقات الشهر')
await as(4)
await deny('a researcher cannot generate the month dues', `select generate_month_dues('2027-03')`)
await as(3)
ok((await one(`select generate_month_dues('2027-03') n`)).n === 1, 'generating March creates one due')
ok((await one(`select generate_month_dues('2027-03') n`)).n === 0, 'running it again creates nothing (idempotent)')
const due = await rootOne(`select id, due_date, expected_amount, status from pledge_dues limit 1`)
ok(due.due_date.toISOString().slice(0, 10) === '2027-03-05', `the due date follows due_day (${due.due_date.toISOString().slice(0, 10)})`)
ok(Number(due.expected_amount) === 500, 'the expected amount comes from the pledge')
// يوم الاستحقاق ممكن يكون لحد ٣١، والتوليد بيقصّه على آخر يوم في الشهر
await db.exec(`reset role; update pledges set due_day = 31; set role authenticated;`)
await as(3)
await db.query(`select generate_month_dues('2027-02')`)
const feb = await rootOne(`select due_date from pledge_dues where period = '2027-02'`)
ok(feb.due_date.toISOString().slice(0, 10) === '2027-02-28', `a 31st due day lands on the 28th in February (${feb.due_date.toISOString().slice(0, 10)})`)
await db.query(`select generate_month_dues('2027-04')`)
const apr = await rootOne(`select due_date from pledge_dues where period = '2027-04'`)
ok(apr.due_date.toISOString().slice(0, 10) === '2027-04-30', `and on the 30th in April (${apr.due_date.toISOString().slice(0, 10)})`)
await db.exec(`reset role`)
let dayOk = true
try { await db.query(`update pledges set due_day = 30`) } catch { dayOk = false }
ok(dayOk, 'the schema accepts a due day after the 28th')
let badDay = true
try { await db.query(`update pledges set due_day = 32`) } catch { badDay = false }
ok(!badDay, 'the schema still refuses a day outside the month')

console.log('\n— التحصيل')
await as(3)
await deny('the donor officer cannot record money received',
  `select record_donation('${donor.id}', 500, 'cash', '${due.id}')`)
await as(2)
await deny('a zero amount is refused', `select record_donation('${donor.id}', 0, 'cash', '${due.id}')`)
await allow('the treasurer records a partial 200',
  `select record_donation('${donor.id}', 200, 'cash', '${due.id}')`)
let d = await rootOne(`select paid_amount, status from pledge_dues where id = '${due.id}'`)
ok(Number(d.paid_amount) === 200 && d.status === 'partial', `after 200 of 500 -> ${d.status} (${d.paid_amount})`)
await as(2)
await allow('and then the remaining 300',
  `select record_donation('${donor.id}', 300, 'instapay', '${due.id}')`)
d = await rootOne(`select paid_amount, status from pledge_dues where id = '${due.id}'`)
ok(Number(d.paid_amount) === 500 && d.status === 'paid', `after the rest -> ${d.status} (${d.paid_amount})`)
await as(2)
await deny('a fully paid due cannot be collected again',
  `select record_donation('${donor.id}', 100, 'cash', '${due.id}')`)
const receipts = await rootOne(`select count(*)::int n, min(receipt_no) a, max(receipt_no) b from donations`)
ok(receipts.n === 2 && receipts.b > receipts.a, `every collection gets its own receipt number (${receipts.a} و ${receipts.b})`)

console.log('\n— التحصيل الخاطئ بيتلغي مش بيتحذف')
await as(2)
const donation = await rootOne(`select id from donations order by receipt_no desc limit 1`)
await as(2)
await deny('cancelling without a reason is refused', `select cancel_donation('${donation.id}', ' ')`)
await allow('the treasurer cancels with a reason',
  `select cancel_donation('${donation.id}', 'اتسجّل مرتين بالغلط')`)
d = await rootOne(`select paid_amount, status from pledge_dues where id = '${due.id}'`)
ok(Number(d.paid_amount) === 200 && d.status === 'partial', `the due goes back to ${d.status} (${d.paid_amount})`)
ok((await rootOne(`select count(*)::int n from donations`)).n === 2, 'the cancelled record is kept, not deleted')
await as(2)
await deny('it cannot be cancelled twice', `select cancel_donation('${donation.id}', 'تاني')`)

console.log('\n— تبرع لمرة واحدة من غير تعهد')
await as(2)
await deny('a collection dated in the future is refused',
  `select record_donation('${donor.id}', 1000, 'bank', null, timestamptz '2027-03-15')`)
await as(2)
await allow('a one-off donation with no pledge',
  `select record_donation('${donor.id}', 1000, 'bank')`)
const oneOff = await rootOne(`select d.id,
  (select count(*)::int from donation_allocations a where a.donation_id = d.id) allocs
  from donations d where d.amount = 1000`)
ok(oneOff.allocs === 0, 'it is not linked to any due')

console.log('\n— الإعفاء')
const feb2 = await rootOne(`select id from pledge_dues where period = '2027-02'`)
await as(4)
await deny('a researcher cannot waive a due', `select waive_due('${feb2.id}', 'سبب')`)
await as(3)
await deny('waiving without a reason is refused', `select waive_due('${feb2.id}', '  ')`)
await allow('the donor officer waives February', `select waive_due('${feb2.id}', 'المتبرع اعتذر الشهر ده')`)
ok((await rootOne(`select status from pledge_dues where id = '${feb2.id}'`)).status === 'waived', 'February is waived')
await as(3)
await deny('a due that was partly collected cannot be waived', `select waive_due('${due.id}', 'سبب')`)

console.log('\n— ملخص الشهر')
await as(2)
const sum = JSON.parse((await one(`select month_summary('2027-03')::text s`)).s)
ok(Number(sum.expected) === 500, `expected = ${sum.expected}`)
ok(Number(sum.collected) === 200, `collected after the cancellation = ${sum.collected}`)
ok(Number(sum.one_off) === 0, `nothing was received in March itself (one-off = ${sum.one_off})`)
// كل الفلوس اتقبضت الشهر ده: ٢٠٠ مقدّم عن مارس + ١٠٠٠ زيادة (و٣٠٠ ملغية)
const nowSum = JSON.parse((await one(`select month_summary(athar_period(now()))::text s`)).s)
ok(Number(nowSum.received) === 1200, `received this month = ${nowSum.received}`)
ok(Number(nowSum.for_other_months) === 200, `200 of it paid March in advance (${nowSum.for_other_months})`)
ok(Number(nowSum.one_off) === 1000, `and 1000 is a one-off (${nowSum.one_off})`)
ok(sum.dues_partial === 1 && sum.dues_paid === 0, 'the due counts are right')
await as(4)
const resSum = JSON.parse((await one(`select month_summary('2027-03')::text s`)).s)
ok(Number(resSum.expected) === 0 && Number(resSum.collected) === 0,
  'a researcher sees zeros — the summary respects RLS')

console.log('\n— اسم الجمعية للإيصالات')
await as(1)
ok((await one(`select value #>> '{}' v from settings where key = 'org_name'`)).v?.length > 0,
  'org_name is seeded for receipts and reminders')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

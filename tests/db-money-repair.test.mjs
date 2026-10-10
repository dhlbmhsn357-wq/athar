// 0025 على قاعدة فيها بيانات قديمة: نفس اللي اتشاف في الإنتاج.
// بنبني القاعدة لحد 0024، نحط البيانات الغلط، وبعدين نشغّل 0025 ونتأكد
// إنها اتصلّحت من غير ما أي فلوس تتلمس.
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'

const root = process.argv[2] ?? process.cwd()
const dir = `${root}/supabase/migrations`
const LAST = '0025_money_complete.sql'
const before = fs.readdirSync(dir).filter((f) => f.endsWith('.sql') && f < LAST).sort()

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
for (const f of before) await db.exec(fs.readFileSync(`${dir}/${f}`, 'utf8'))
await db.exec(fs.readFileSync(`${root}/supabase/seed.sql`, 'utf8'))

let bad = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) bad++ }
const one = async (s) => (await db.query(s)).rows[0]

const cur = (await one(`select to_char(now() at time zone 'Africa/Cairo', 'YYYY-MM') p`)).p
const fund = (await one(`select id from funds where kind = 'sadaqa' limit 1`)).id
const A = '11111111-1111-1111-1111-111111111111' // محسن: تعهدين نشطين، القديم عليه استحقاق
const B = '22222222-2222-2222-2222-222222222222' // تعهد اتسجّل ومحدش ولّد له استحقاق
const C = '33333333-3333-3333-3333-333333333333' // تعهد اتوقف وسايب استحقاق
const D = '44444444-4444-4444-4444-444444444444' // التعهد اتعدّل والاستحقاق فضل بالمبلغ القديم
const E = '55555555-5555-5555-5555-555555555555' // تعهد متوقف بعد ما اتدفع عنه
const F = '66666666-6666-6666-6666-666666666666' // تعهد قديم من ٣ شهور ومتولّد له الشهر ده بس
const G = '77777777-7777-7777-7777-777777777777' // تعهد قديم من ٣ شهور ومالوش ولا استحقاق

await db.exec(`
  insert into donors (id, name) values ('${A}','محسن'),('${B}','جديد'),('${C}','متوقف'),('${D}','اتعدّل'),('${E}','دفع ووقف'),('${F}','قديم ليه الشهر ده'),('${G}','قديم من غير استحقاق');

  insert into pledges (id, donor_id, amount, frequency, due_day, money_type, fund_id, start_date, created_at) values
   ('a0000000-0000-0000-0000-000000000001','${A}', 500, 'monthly', 9, 'sadaqa', '${fund}', current_date - 5, now() - interval '2 days'),
   ('a0000000-0000-0000-0000-000000000002','${A}', 1000, 'monthly', 10, 'sadaqa', '${fund}', current_date, now()),
   ('b0000000-0000-0000-0000-000000000001','${B}', 300, 'monthly', 5, 'sadaqa', '${fund}', current_date, now()),
   ('c0000000-0000-0000-0000-000000000001','${C}', 700, 'monthly', 1, 'sadaqa', '${fund}', current_date, now()),
   ('d0000000-0000-0000-0000-000000000001','${D}', 900, 'monthly', 3, 'sadaqa', '${fund}', current_date, now()),
   ('e0000000-0000-0000-0000-000000000001','${E}', 400, 'monthly', 2, 'sadaqa', '${fund}', current_date, now()),
   ('f0000000-0000-0000-0000-00000000000f','${F}', 250, 'monthly', 4, 'sadaqa', '${fund}', current_date - 100, now()),
   ('90000000-0000-0000-0000-000000000009','${G}', 150, 'monthly', 6, 'sadaqa', '${fund}', current_date - 100, now());

  insert into pledge_dues (id, pledge_id, period, due_date, expected_amount, paid_amount, status) values
   ('a1000000-0000-0000-0000-000000000001','a0000000-0000-0000-0000-000000000001','${cur}', date '${cur}-09', 500, 0, 'pending'),
   ('c1000000-0000-0000-0000-000000000001','c0000000-0000-0000-0000-000000000001','${cur}', date '${cur}-01', 700, 0, 'pending'),
   ('d1000000-0000-0000-0000-000000000001','d0000000-0000-0000-0000-000000000001','${cur}', date '${cur}-03', 600, 0, 'pending'),
   ('e1000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001','${cur}', date '${cur}-02', 400, 400, 'paid'),
   ('f1000000-0000-0000-0000-00000000000f','f0000000-0000-0000-0000-00000000000f','${cur}', date '${cur}-04', 250, 0, 'pending');

  update pledges set status = 'stopped' where id in ('c0000000-0000-0000-0000-000000000001','e0000000-0000-0000-0000-000000000001');

  -- تحصيل اتلغى على استحقاق محسن القديم (إيصال ١ في الإنتاج)
  insert into donations (id, donor_id, amount, method, fund_id, cancelled_reason)
  values ('f0000000-0000-0000-0000-000000000001','${A}', 500, 'cash', '${fund}', 'كان تجريبي');
  insert into donation_allocations (donation_id, due_id, amount)
  values ('f0000000-0000-0000-0000-000000000001','a1000000-0000-0000-0000-000000000001', 500);
  insert into donations (id, donor_id, amount, method, fund_id)
  values ('f0000000-0000-0000-0000-000000000002','${E}', 400, 'cash', '${fund}');
  insert into donation_allocations (donation_id, due_id, amount)
  values ('f0000000-0000-0000-0000-000000000002','e1000000-0000-0000-0000-000000000001', 400);
`)
const moneyBefore = await one(`select count(*)::int n, sum(amount) s from donations`)
const sumBefore = await one(`select month_summary('${cur}')::text j`)
const sb = JSON.parse(sumBefore.j)
console.log(`\nقبل 0025: المستحق ${sb.expected} · ${sb.dues_total} استحقاق`)

await db.exec(fs.readFileSync(`${dir}/${LAST}`, 'utf8'))
console.log('بعد 0025:\n')

const active = await one(`select count(*)::int n from pledges where donor_id = '${A}' and status = 'active'`)
ok(active.n === 1, 'the donor with two active pledges keeps one')
const kept = await one(`select amount from pledges where donor_id = '${A}' and status = 'active'`)
ok(Number(kept.amount) === 1000, `the newest one (${kept.amount})`)
const ghost = await one(`select voided_at, paid_amount from pledge_dues where id = 'a1000000-0000-0000-0000-000000000001'`)
ok(!!ghost.voided_at, 'the old pledge\'s due is voided — even with a cancelled payment on it')
const aDue = await one(`select expected_amount from pledge_dues where pledge_id = 'a0000000-0000-0000-0000-000000000002' and period = '${cur}'`)
ok(aDue && Number(aDue.expected_amount) === 1000, 'the kept pledge got its due for this month')
ok(!!(await one(`select 1 x from pledge_dues where pledge_id = 'b0000000-0000-0000-0000-000000000001' and period = '${cur}'`)),
  'the pledge nobody generated got its due')
ok(!!(await one(`select voided_at from pledge_dues where id = 'c1000000-0000-0000-0000-000000000001'`)).voided_at,
  'the stopped pledge\'s due is voided')
ok(Number((await one(`select expected_amount from pledge_dues where id = 'd1000000-0000-0000-0000-000000000001'`)).expected_amount) === 900,
  'the edited pledge\'s due took the new amount')
const paid = await one(`select voided_at, status from pledge_dues where id = 'e1000000-0000-0000-0000-000000000001'`)
ok(!paid.voided_at && paid.status === 'paid', 'a paid due of a stopped pledge is left alone')
ok((await one(`select count(*)::int n from pledges where start_date <> date_trunc('month', start_date)`)).n === 0,
  'every start date is the first of its month')
for (const [who, p] of [['an old pledge with only this month', 'f0000000-0000-0000-0000-00000000000f'],
                        ['an old pledge with no dues at all', '90000000-0000-0000-0000-000000000009']]) {
  const r = await one(`select count(*)::int n, min(period) m,
    (select to_char(start_date, 'YYYY-MM') from pledges where id = '${p}') st
    from pledge_dues where pledge_id = '${p}' and voided_at is null`)
  ok(r.n === 1 && r.m === cur && r.st === cur, `${who}: no past months invented (${r.n} due, starts ${r.st})`)
}

const moneyAfter = await one(`select count(*)::int n, sum(amount) s from donations`)
ok(moneyAfter.n === moneyBefore.n && Number(moneyAfter.s) === Number(moneyBefore.s), 'no money row was touched')
const sa = JSON.parse((await one(`select month_summary('${cur}')::text j`)).j)
// المستحق: محسن ١٠٠٠ + جديد ٣٠٠ + اتعدّل ٩٠٠ + دفع ووقف ٤٠٠ (مدفوع) + القديمين ٢٥٠ و١٥٠
ok(Number(sa.expected) === 3000, `the month's expected is now right (${sa.expected}, was ${sb.expected})`)
ok(Number(sa.collected) === 400, `and collected (${sa.collected})`)

let dup = true
try {
  await db.query(`insert into pledges (donor_id, amount, frequency, due_day, money_type) values ('${B}', 1, 'monthly', 1, 'sadaqa')`)
} catch { dup = false }
ok(!dup, 'a second active pledge can no longer be created')

// تشغيلها تاني مابيبوّظش حاجة
let again = true
try { await db.exec(fs.readFileSync(`${dir}/${LAST}`, 'utf8')) } catch (e) { again = false; console.log(e.message) }
ok(again, 'running 0025 a second time is safe')
const sa2 = JSON.parse((await one(`select month_summary('${cur}')::text j`)).j)
ok(Number(sa2.expected) === 3000, 'and changes nothing')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

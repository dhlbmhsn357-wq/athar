// supabase/demo-data.sql: بيانات العرض بتتضاف كاملة ومتطابقة، ومابتتكررش.
// بيتشغّل بصلاحية مالك القاعدة زي SQL Editor، و auth.uid() زي Supabase
// بتقرا الـ JWT claims اللي السكربت بيحطها.
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'

const root = process.argv[2] ?? process.cwd()
let bad = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) bad++ }

async function fresh(mode) {
  const db = new PGlite({ extensions: { pg_trgm, pgcrypto } })
  await db.exec(`
    create schema extensions; create extension pgcrypto with schema extensions;
    create role authenticated; create role anon;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', encrypted_password text, updated_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
  `)
  await db.exec(fs.readFileSync(`${root}/supabase/setup.sql`, 'utf8'))
  await db.exec(`insert into auth.users (id, email, raw_user_meta_data)
    values ('00000000-0000-0000-0000-000000000001','mohsen@athar.local','{"full_name":"محسن دحلب","username":"mohsen"}')`)
  if (mode) await db.exec(`update settings set value = '"${mode}"' where key = 'approval_mode'`)
  return db
}

const script = fs.readFileSync(`${root}/supabase/demo-data.sql`, 'utf8')
const db = await fresh()
const one = async (s) => (await db.query(s)).rows[0]
const asAdmin = `set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';`

console.log('\n— التشغيل')
let ran = true
try { await db.exec(script) } catch (e) { ran = false; console.log(e.message) }
ok(ran, 'the script runs as the database owner')

const cur = (await one(`select athar_period(now()) p`)).p
const fam = await one(`select count(*)::int n,
  count(*) filter (where status = 'approved')::int approved,
  count(*) filter (where status = 'pending_approval')::int pending,
  count(*) filter (where status = 'researching')::int researching,
  count(*) filter (where status = 'new')::int fresh from families`)
ok(fam.n === 7, `7 cases (${fam.n})`)
ok(fam.approved === 4 && fam.pending === 1 && fam.researching === 1 && fam.fresh === 1,
  `stages: 4 approved, 1 at the committee, 1 researching, 1 new (${JSON.stringify(fam)})`)
ok((await one(`select value #>> '{}' v from settings where key = 'approval_mode'`)).v === 'committee',
  'the approval setting is put back as it was')
ok((await one(`select count(*)::int n from families where need_score > 0`)).n === 7, 'every case got a need score')
const req = await one(`select count(*)::int n from approval_requests where status = 'open'`)
ok(req.n === 1, 'one request waits for the committee')

console.log('\n— المساعدات')
const aid = (await one(`select aid_month_summary('${cur}') s`)).s
ok(Number(aid.delivered_total) === 4300, `delivered this month 1000 + 300 + the 3000 one-off (${aid.delivered_total})`)
ok(aid.partial === 1, 'one partial delivery')
ok(aid.late >= 1, `Hanaa's aid is late (${aid.late})`)
const oneOff = await one(`select d.status, d.paid_amount from aid_dues d join families f on f.id = d.family_id
  where f.head_name like 'محمود%'`)
ok(oneOff.status === 'delivered' && Number(oneOff.paid_amount) === 3000, 'the one-off treatment aid was delivered')

console.log('\n— المتبرعين')
await db.exec(asAdmin)
const s = JSON.parse((await one(`select month_summary('${cur}')::text s`)).s)
// المستحق: سيد ١٠٠٠ + هالة ٥٠٠ + طارق ٢٠٠٠ + كريم ٣٠٠ (النيل بيبدأ الشهر الجاي)
ok(Number(s.expected) === 3800, `expected ${s.expected}`)
ok(Number(s.collected) === 1550, `collected against the month ${s.collected}`)
ok(Number(s.received) === 8850, `received this month ${s.received}`)
ok(Number(s.for_other_months) === 300, `300 paid next month in advance (${s.for_other_months})`)
ok(Number(s.one_off) === 7000, `one-off: 5000 + 2000 from someone unregistered (${s.one_off})`)
ok(s.late >= 1, `Tarek is late (${s.late})`)
const rows = JSON.parse((await one(`select donors_month('${cur}')::text j`)).j)
const by = (n) => rows.find((r) => r.name === n)
ok(by('شركة النيل للمقاولات').due === null && by('شركة النيل للمقاولات').pledge.start_period > cur, 'the company starts next month')
ok(by('أ. منى السيد').pledge === null && Number(by('أ. منى السيد').month_paid) === 5000, 'Mona is a one-off donor who gave 5000')
ok(by('د. هالة عبد العزيز').due.status === 'partial', 'Hala paid part')

console.log('\n— الفلوس والمخزن')
const bal = await one(`select balance from fund_balances where kind = 'sadaqa'`)
// صدقات: ٢٥٠ + ٥٠٠٠ + ٢٠٠٠ − (١٠٠٠ + ٣٠٠ + ٣٠٠٠ مساعدات + ١٥٠٠ مصروف)
ok(Number(bal.balance) === 1450, `the sadaqa fund balance adds up (${bal.balance})`)
ok(Number((await one(`select balance from fund_balances where kind = 'zakat'`)).balance) === 1000, 'zakat 1000')
ok(Number((await one(`select balance from fund_balances where kind = 'orphan'`)).balance) === 600, 'orphan sponsorship 600')
const lv = Object.fromEntries((await db.query(`select name, qty from stock_levels()`)).rows.map((r) => [r.name, Number(r.qty)]))
ok(lv['بطانية'] === 5 && lv['كرتونة مواد غذائية'] === 27 && lv['ثلاجة'] === 1 && lv['كرسي متحرك'] === 1 && lv['شنطة مدرسية'] === 11,
  `stock levels ${JSON.stringify(lv)}`)
const moves = JSON.parse((await one(`select stock_moves_list(null, null, '${cur}')::text j`)).j)
ok(moves.some((m) => m.recipient_name === 'دار رعاية المسنين'), 'a hand-out to a named place')
ok(moves.filter((m) => m.direction === 'out').every((m) => m.family_name || m.recipient_name), 'every hand-out says who got it')

console.log('\n— المهام والرئيسية')
const dash = (await one(`select dashboard_stats() s`)).s
ok(dash.tasks_overdue >= 1, `an overdue task (${dash.tasks_overdue})`)
ok(dash.my_open_tasks === 5, `5 open tasks for the admin (${dash.my_open_tasks})`)
ok(dash.aid_late >= 1, 'the late aid alert shows on the dashboard')
ok((await one(`select count(*)::int n from audit_log where user_id = '00000000-0000-0000-0000-000000000001'`)).n > 0,
  'the log records the admin as the one who did it')

console.log('\n— التكرار')
await db.exec('reset request.jwt.claims')
let twice = true
try { await db.exec(script) } catch { twice = false }
ok(!twice, 'running it a second time is refused')
ok((await one(`select count(*)::int n from families`)).n === 7, 'and nothing was duplicated')

console.log('\n— وضع الاعتماد المباشر')
const db2 = await fresh('direct')
let ran2 = true
try { await db2.exec(script) } catch (e) { ran2 = false; console.log(e.message) }
ok(ran2, 'it also runs when approval is direct')
const st2 = (await db2.query(`select count(*) filter (where status = 'researching')::int r,
  count(*) filter (where status = 'pending_approval')::int p from families`)).rows[0]
ok(st2.r === 2 && st2.p === 0, 'there, Samia stays researching (no committee to send to)')
ok((await db2.query(`select value #>> '{}' v from settings where key = 'approval_mode'`)).rows[0].v === 'direct',
  'and the setting stays direct')

console.log('\n— على قاعدة فيها بيانات قبل كده (زي الإنتاج)')
const db3 = await fresh()
await db3.exec(`set request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
  select save_item('ثلاجة', 'قطعة', 'أجهزة كهربائية', 5000);
  select save_item('حذاء', 'قطعة', 'ملابس', 200);
  select stock_in((select id from items where name = 'ثلاجة'), 2, null, 'متبرع قديم');
  select save_donor('محسن', '01227958232', null, 1000, 10, 'sadaqa', athar_period(now()));
  insert into families (head_name, created_by) values ('حالة قديمة', '00000000-0000-0000-0000-000000000001');
  reset request.jwt.claims;`)
let ran3 = true
try { await db3.exec(script) } catch (e) { ran3 = false; console.log(e.message) }
ok(ran3, 'it runs on top of existing data')
const fr = (await db3.query(`select count(*)::int n, sum(qty) q from stock_levels() where name = 'ثلاجة'`)).rows[0]
ok(fr.n === 1 && Number(fr.q) === 3, `the existing fridge item is reused, not duplicated (${fr.n} item, ${fr.q} in stock)`)
ok((await db3.query(`select count(*)::int n from families`)).rows[0].n === 8, 'old cases stay, 7 new ones added')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

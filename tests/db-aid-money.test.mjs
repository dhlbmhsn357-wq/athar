// المساعدة والفلوس: التسليم بيخصم من الصندوق، والجزئي، والإلغاء،
// والمساعدة اللي لمرة واحدة.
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
const refuse = async (m, sql) => { try { await db.query(sql); ok(false, `${m} — اتنفّذ`) } catch { ok(true, m) } }
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }
const balance = async () => Number((await rootOne(
  `select coalesce((select sum(amount) from donations where cancelled_reason is null), 0)
        - coalesce((select sum(amount) from disbursements where cancelled_reason is null), 0) as b`)).b)

// 1 مدير · 2 أمين صندوق · 3 موزّع
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('tre','أمين الصندوق','[{"role":"treasurer"}]'),
   ('dis','الموزّع','[{"role":"distributor"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','tre@athar.local','{"username":"tre"}'),
   ('${U(3)}','dis@athar.local','{"username":"dis"}');`)
await db.exec(`reset role; update settings set value = '"direct"' where key = 'approval_mode'`)

await as(1)
await db.exec(`insert into families (head_name) values ('أسرة المساعدة')`)
const fam = await rootOne(`select id from families limit 1`)
await as(1)
await db.exec(`select decide_family('${fam.id}', true, 'بحث مكتمل')`)

// تبرع ٥٠٠٠ عشان يبقى فيه رصيد
await as(1)
await db.exec(`insert into donors (id, name) values ('11111111-1111-1111-1111-111111111111','حاج كريم')`)
await as(2)
await db.exec(`select record_donation('11111111-1111-1111-1111-111111111111', 5000, 'cash')`)
ok(await balance() === 5000, 'the fund starts with the 5000 that came in')

console.log('\n— التسليم بيخصم من الصندوق')
await as(2)
await db.exec(`select save_aid_plan('${fam.id}', 'cash', 1000, 5::smallint, null, null)`)
await db.exec(`select generate_aid_dues('2027-03')`)
const due = await rootOne(`select id, amount, paid_amount, status from aid_dues limit 1`)
ok(Number(due.paid_amount) === 0, 'nothing is paid yet')

await as(3)
await allow('the distributor hands over 400 of the 1000', `select deliver_aid('${due.id}', null, now(), 'دفعة أولى', 400)`)
const after = await rootOne(`select paid_amount, status from aid_dues where id = '${due.id}'`)
ok(Number(after.paid_amount) === 400, 'the paid part is recorded')
ok(after.status === 'pending', 'and it is still open because a part is left')
ok(await balance() === 4600, `the fund dropped by exactly 400 (now ${await balance()})`)

await as(3)
await refuse('paying more than what is left is refused', `select deliver_aid('${due.id}', null, now(), null, 900)`)
await refuse('a zero payment is refused', `select deliver_aid('${due.id}', null, now(), null, 0)`)
await allow('then the rest is handed over', `select deliver_aid('${due.id}', null, now(), 'الباقي', 600)`)
const done = await rootOne(`select paid_amount, status from aid_dues where id = '${due.id}'`)
ok(Number(done.paid_amount) === 1000 && done.status === 'delivered', 'the due is closed once it is paid in full')
ok(await balance() === 4000, `the fund is down the full 1000 (now ${await balance()})`)
await as(3)
await refuse('a closed due cannot be paid again', `select deliver_aid('${due.id}')`)

const spent = await rootOne(`select count(*)::int n, sum(amount) t from disbursements where aid_due_id = '${due.id}'`)
ok(spent.n === 2 && Number(spent.t) === 1000, 'both payments are written as two spending lines')

console.log('\n— إلغاء التسليم')
await as(3)
await refuse('the distributor cannot cancel a delivery', `select cancel_aid_delivery('${due.id}', 'غلط')`)
await as(2)
await refuse('cancelling needs a reason', `select cancel_aid_delivery('${due.id}', '  ')`)
await allow('the treasurer cancels it with a reason', `select cancel_aid_delivery('${due.id}', 'اتسجّلت على الأسرة الغلط')`)
ok(await balance() === 5000, `the money came back to the fund (now ${await balance()})`)
const back = await rootOne(`select paid_amount, status, note from aid_dues where id = '${due.id}'`)
ok(Number(back.paid_amount) === 0 && back.status === 'pending', 'and the due is open again')
ok(back.note.includes('اتلغى التسليم'), 'with the reason on it')
const kept = await rootOne(`select count(*)::int n from disbursements where aid_due_id = '${due.id}'`)
ok(kept.n === 2, 'the spending lines stay on the record — cancelled, not deleted')

console.log('\n— مساعدة لمرة واحدة')
await as(3)
await refuse('a distributor cannot hand out a one-off aid',
  `select add_one_off_aid('${fam.id}', 'medicine', 350, null, 'علاج')`)
await as(2)
const oneOff = (await one(`select add_one_off_aid('${fam.id}', 'medicine', 350, null, 'علاج شهر') id`)).id
ok(!!oneOff, 'the treasurer books a one-off aid')
const od = await rootOne(`select amount, status, period from aid_dues where id = '${oneOff}'`)
ok(Number(od.amount) === 350 && od.status === 'pending', 'it is waiting to be handed over like any other')
await as(2)
ok((await q(`select generate_aid_dues('2027-12') n`))[0].n === 1,
   'the monthly generation still only picks the monthly plan, not the one-off')

await as(2)
await allow('and it gets delivered', `select deliver_aid('${oneOff}', null, now(), 'اتسلّم الدوا')`)
ok(await balance() === 4650, `the fund paid the 350 (now ${await balance()})`)

console.log('\n— المساعدة العينية')
await as(2)
const kind = (await one(`select add_one_off_aid('${fam.id}', 'in_kind', 0, null, 'كرتونة رمضان') id`)).id
await as(3)
await allow('an in-kind aid with no amount is delivered without touching money',
  `select deliver_aid('${kind}')`)
ok(await balance() === 4650, 'the fund did not move')
const k = await rootOne(`select status from aid_dues where id = '${kind}'`)
ok(k.status === 'delivered', 'and it is marked delivered')

console.log('\n— الأرصدة')
await as(2)
const fb = await q(`select kind, balance from fund_balances order by kind`)
ok(fb.length > 0 && Number(fb.find((x) => x.kind === 'sadaqa').balance) === 4650,
   'the fund balance view shows donations minus what was handed out')
await as(3)
ok((await q(`select 1 from fund_balances`)).length === 0, 'a distributor sees no balances')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

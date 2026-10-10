// المساعدات الشهرية: مين يخصّص، مين يسلّم، والاستحقاق بيتولّد مرة واحدة.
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

// 1 مدير · 2 أمين صندوق · 3 موزّع · 4 باحث
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('tre','أمين الصندوق','[{"role":"treasurer"}]'),
   ('dis','الموزّع','[{"role":"distributor"}]'),
   ('res','باحث','[{"role":"researcher"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','tre@athar.local','{"username":"tre"}'),
   ('${U(3)}','dis@athar.local','{"username":"dis"}'),
   ('${U(4)}','res@athar.local','{"username":"res"}');`)

await db.exec(`reset role; update settings set value = '"direct"' where key = 'approval_mode'`)
await as(1)
await db.exec(`insert into families (head_name) values ('أسرة معتمدة'), ('أسرة لسه جديدة')`)
const fam = await rootOne(`select id from families where head_name = 'أسرة معتمدة'`)
const newFam = await rootOne(`select id from families where head_name = 'أسرة لسه جديدة'`)
await as(1)
await db.exec(`select decide_family('${fam.id}', true, 'بحث مكتمل')`)
const zakat = await rootOne(`select id from funds where kind = 'zakat' limit 1`)

console.log('\n— تخصيص المساعدة')
await as(4)
await refuse('a researcher cannot allocate aid',
  `select save_aid_plan('${fam.id}', 'cash', 600, 1::smallint, null, null)`)
await as(2)
await refuse('a case that is not approved yet gets no aid',
  `select save_aid_plan('${newFam.id}', 'cash', 600, 1::smallint, null, null)`)
await refuse('a negative amount is refused',
  `select save_aid_plan('${fam.id}', 'cash', -5, 1::smallint, null, null)`)
await refuse('a due day outside the month is refused',
  `select save_aid_plan('${fam.id}', 'cash', 600, 40::smallint, null, null)`)
await allow('the treasurer allocates a monthly 600',
  `select save_aid_plan('${fam.id}', 'cash', 600, 9::smallint, '${zakat.id}', 'كفالة شهرية')`)
await refuse('a second active plan for the same case is refused',
  `select save_aid_plan('${fam.id}', 'in_kind', 100, 1::smallint, null, null)`)

const plan = await rootOne(`select id, amount, due_day, status from aid_plans`)
ok(Number(plan.amount) === 600 && plan.due_day === 9 && plan.status === 'active', 'the plan is saved as entered')

console.log('\n— استحقاقات الشهر')
await as(4)
await refuse('a researcher cannot generate the month', `select generate_aid_dues('2027-03')`)
await as(2)
ok((await one(`select generate_aid_dues('2027-03') n`)).n === 1, 'generating March creates one due')
ok((await one(`select generate_aid_dues('2027-03') n`)).n === 0, 'running it again creates nothing')
const due = await rootOne(`select id, due_date, amount, status from aid_dues`)
ok(due.due_date.toISOString().slice(0, 10) === '2027-03-09', `the due date follows the plan day (${due.due_date.toISOString().slice(0, 10)})`)
ok(due.status === 'pending', 'and it starts as not delivered yet')
// الشهر القصير بياخد آخر يوم فيه
await db.exec(`reset role; update aid_plans set due_day = 31; set role authenticated;`)
await as(2)
await db.exec(`select generate_aid_dues('2027-02')`)
const feb = await rootOne(`select due_date from aid_dues where period = '2027-02'`)
ok(feb.due_date.toISOString().slice(0, 10) === '2027-02-28', `a 31st falls back to the 28th in February (${feb.due_date.toISOString().slice(0, 10)})`)

console.log('\n— التسليم')
await as(4)
await refuse('a researcher cannot record a delivery', `select deliver_aid('${due.id}')`)
await as(3)
await refuse('the distributor cannot record it under someone else',
  `select deliver_aid('${due.id}', '${U(2)}')`)
await allow('the distributor records it under his own name', `select deliver_aid('${due.id}', null, now(), 'اتسلّمت لأم البيت')`)
const done = await rootOne(`select status, delivered_by, note from aid_dues where id = '${due.id}'`)
ok(done.status === 'delivered' && done.delivered_by === U(3), 'the delivery carries who handed it over')
ok(done.note.includes('أم البيت'), 'and the note is kept')
await as(3)
await refuse('it cannot be delivered twice', `select deliver_aid('${due.id}')`)
await refuse('and a delivered one cannot be marked as failed', `select fail_aid('${due.id}', 'رجوع')`)

const feb2 = await rootOne(`select id from aid_dues where period = '2027-02'`)
await as(3)
await refuse('marking it failed needs a reason', `select fail_aid('${feb2.id}', '  ')`)
await allow('the distributor marks a failed delivery with a reason',
  `select fail_aid('${feb2.id}', 'البيت مقفول والتليفون مقفول')`)

console.log('\n— ملخص الشهر')
await as(1)
const sum = (await one(`select aid_month_summary('2027-03') s`)).s
ok(sum.families === 1 && sum.delivered === 1 && Number(sum.delivered_total) === 600,
   `March: ${sum.families} family, ${sum.delivered} delivered, ${sum.delivered_total}`)
await as(4)
const blind = (await one(`select aid_month_summary('2027-03') s`)).s
ok(blind.families === 0, 'a researcher sees zeros — the summary respects RLS')

console.log('\n— إيقاف الخطة')
await as(2)
await db.exec(`select generate_aid_dues('2027-04')`)
await refuse('stopping without a reason is refused', `select stop_aid_plan('${plan.id}', '')`)
await allow('the treasurer stops the plan', `select stop_aid_plan('${plan.id}', 'الأسرة اتحسّنت')`)
const stopped = await rootOne(`select status, end_date from aid_plans where id = '${plan.id}'`)
ok(stopped.status === 'stopped' && stopped.end_date !== null, 'the plan is stopped and dated')
const april = await rootOne(`select status from aid_dues where period = '2027-04'`)
ok(april.status === 'failed', 'and this month pending due is closed with it')
await as(2)
ok((await q(`select generate_aid_dues('2027-05') n`))[0].n === 0, 'no new dues are generated after it stopped')
const kept = await rootOne(`select count(*)::int n from aid_dues where status = 'delivered'`)
ok(kept.n === 1, 'what was already delivered stays on the record')

console.log('\n— الحذف')
await as(1)
await refuse('a plan with a delivered aid cannot be deleted',
  `select delete_record('aid_plan', '${plan.id}', 'تجربة')`)

console.log('\n— البداية من شهر جاي')
await as(2)
await db.exec(`select save_aid_plan('${fam.id}', 'in_kind', 300, 1::smallint, null, 'كرتونة', null, '2027-09-01')`)
const later = await rootOne(`select id, start_date from aid_plans where status = 'active'`)
ok(later.start_date.toISOString().slice(0, 10) === '2027-09-01', `the plan starts on the month you picked (${later.start_date.toISOString().slice(0, 10)})`)
await as(2)
ok((await q(`select generate_aid_dues('2027-08') n`))[0].n === 0, 'no due is generated for a month before it starts')
ok((await q(`select generate_aid_dues('2027-09') n`))[0].n === 1, 'and the first due lands on its own month')
// البداية بتتظبط على أول الشهر مهما كتبت
await allow('a mid-month start is snapped to the first of that month',
  `select save_aid_plan('${fam.id}', 'in_kind', 300, 1::smallint, null, null, '${later.id}', '2027-11-17')`)
const snapped = await rootOne(`select start_date from aid_plans where id = '${later.id}'`)
ok(snapped.start_date.toISOString().slice(0, 10) === '2027-11-01', `snapped to ${snapped.start_date.toISOString().slice(0, 10)}`)

console.log('\n— إسناد المهام')
await as(4)
await allow('any team member can assign a task',
  `insert into tasks (title, assignee_id, assigned_by) values ('راجع الملف', '${U(1)}', '${U(4)}')`)
const t = await rootOne(`select assignee_id, assigned_by from tasks where title = 'راجع الملف'`)
ok(t.assignee_id === U(1), 'and the task can be assigned to the admin himself')
await as(4)
let faked = 0
try { faked = (await db.query(`insert into tasks (title, assignee_id, assigned_by) values ('مزوّرة', '${U(1)}', '${U(2)}')`)).affectedRows } catch { faked = 0 }
ok(!faked, 'but nobody can assign a task under someone else name')
await as(1)
ok((await q(`select 1 from tasks where title = 'راجع الملف'`)).length === 1, 'the admin sees the task assigned to him')

console.log('\n— تأجيل البداية بيشيل القديم')
await as(1)
await db.exec(`insert into families (head_name) values ('أسرة التأجيل')`)
const f3 = await rootOne(`select id from families where head_name = 'أسرة التأجيل'`)
await as(1)
await db.exec(`select decide_family('${f3.id}', true, 'تمام')`)
await as(2)
const p3 = (await one(`select save_aid_plan('${f3.id}', 'cash', 500, 1::smallint, null, null, null, '2028-01-01') id`)).id
await db.exec(`select generate_aid_dues('2028-01')`)
ok((await q(`select 1 from aid_dues where plan_id = '${p3}' and deleted_at is null`)).length === 1, 'January is generated')
// بنأجّلها لفبراير — يناير المفتوح لازم يختفي
await as(2)
await allow('the start is pushed to February',
  `select save_aid_plan('${f3.id}', 'cash', 500, 1::smallint, null, null, '${p3}', '2028-02-01')`)
ok((await q(`select 1 from aid_dues where plan_id = '${p3}' and deleted_at is null`)).length === 0,
   'the January due that nobody collected is cleared, so it stops showing as late')
await as(2)
ok((await q(`select generate_aid_dues('2028-01') n`))[0].n === 0, 'and January is not generated again')
await db.exec(`select generate_aid_dues('2028-02')`)
ok((await q(`select 1 from aid_dues where plan_id = '${p3}' and period = '2028-02' and deleted_at is null`)).length === 1,
   'February is the first month now')

// واللي اتسلّم مابيتشالش
await as(2)
const feb3 = await rootOne(`select id from aid_dues where plan_id = '${p3}' and period = '2028-02'`)
await as(2)
await db.exec(`select deliver_aid('${feb3.id}')`)
await as(2)
await allow('the start is pushed again after a delivery',
  `select save_aid_plan('${f3.id}', 'cash', 500, 1::smallint, null, null, '${p3}', '2028-05-01')`)
ok((await q(`select 1 from aid_dues where id = '${feb3.id}' and deleted_at is null`)).length === 1,
   'what was already handed over is never cleared')

console.log('\n— معرّفات الرئيسية')
await as(1)
const dash = (await one(`select dashboard_stats() s`)).s
ok(Array.isArray(dash.by_category), 'the dashboard returns the category breakdown')
ok(dash.by_category.every((c) => !!c.id), 'and every row carries its id so it can link to the cases')
ok(dash.by_area.every((a) => !!a.id), 'same for the areas')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

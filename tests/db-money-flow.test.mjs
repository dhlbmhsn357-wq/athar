// دورة الفلوس كاملة: المتبرع المنتظم ولمرة واحدة، بداية التعهد، التوليد
// التلقائي، التحصيل قبل وبعد ميعاده وبالزيادة، وقف التعهد وتعديله، الحذف
// والاسترجاع، الفلوس من برّه المتبرعين، المصروفات، وحركة المخزن بالأسماء.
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
const json = async (sql) => { const r = await one(`select (${sql})::text j`); return JSON.parse(r.j) }
const row = async (period, name) => (await json(`donors_month('${period}')`)).find((r) => r.name === name)
const due = (id, period) => rootOne(`select pd.* from pledge_dues pd join pledges p on p.id = pd.pledge_id
  where p.donor_id = '${id}' and pd.period = '${period}'`)

// 1 مدير · 2 أمين صندوق · 3 مسؤول متبرعين · 4 باحث · 5 موزّع
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('tre','أمين الصندوق','[{"role":"treasurer"}]'),
   ('don','مسؤول المتبرعين','[{"role":"donor_officer"}]'),
   ('res','باحث','[{"role":"researcher"}]'),
   ('dis','الموزّع','[{"role":"distributor"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','tre@athar.local','{"username":"tre"}'),
   ('${U(3)}','don@athar.local','{"username":"don"}'),
   ('${U(4)}','res@athar.local','{"username":"res"}'),
   ('${U(5)}','dis@athar.local','{"username":"dis"}');`)

const cur = (await one(`select athar_period(now()) p`)).p
const shift = async (n) => (await one(`select to_char(period_first('${cur}') + interval '${n} month', 'YYYY-MM') p`)).p
const next = await shift(1)
const prev = await shift(-1)
const sadaqa = await rootOne(`select id from funds where kind = 'sadaqa' limit 1`)
const balance = async () => Number((await rootOne(`select balance from fund_balances where id = '${sadaqa.id}'`)).balance)

console.log(`\n— متبرع منتظم بيبدأ الشهر ده (${cur})`)
await as(2)
await refuse('a treasurer cannot register donors', `select save_donor('حد', null, null, 100)`)
await as(3)
await refuse('a name is required', `select save_donor(' ')`)
await refuse('the due day stays between 1 and 31', `select save_donor('محسن', null, null, 1000, 32)`)
const mohsen = (await one(`select save_donor('محسن', '01227958232', 'بيدفع كاش', 1000, 10, 'sadaqa', '${cur}') id`)).id
let r = await row(cur, 'محسن')
ok(r.pledge?.amount == 1000 && r.pledge.start_period === cur, 'the pledge starts this month')
ok(r.due && Number(r.due.expected_amount) === 1000 && r.due.status === 'pending',
  'and this month\'s due is there right away — no button needed')
ok(r.notes === 'بيدفع كاش', 'the notes are saved')

console.log(`\n— متبرع منتظم بيبدأ الشهر الجاي (${next})`)
await as(3)
const nour = (await one(`select save_donor('نور', null, null, 500, 1, 'zakat', '${next}') id`)).id
r = await row(cur, 'نور')
ok(r.pledge?.start_period === next && r.due === null, 'no due this month — the pledge starts next month')
ok(!(await rootOne(`select 1 x from pledge_dues pd join pledges p on p.id = pd.pledge_id where p.donor_id = '${nour}'`)),
  'nothing was generated before the start month')

console.log('\n— تعهد قديم مالوش استحقاق (المشكلة اللي ظهرت في الإنتاج)')
await db.exec(`reset role; insert into donors (id, name) values ('22222222-2222-2222-2222-222222222222', 'تعهد قديم');
  insert into pledges (donor_id, amount, frequency, due_day, money_type, fund_id, start_date)
  values ('22222222-2222-2222-2222-222222222222', 300, 'monthly', 5, 'sadaqa', '${sadaqa.id}', period_first('${cur}'))`)
ok(!(await due('22222222-2222-2222-2222-222222222222', cur)), 'before: no due for this month')
await as(4)
ok((await one(`select ensure_pledge_dues() n`)).n === 0, 'a researcher cannot trigger generation')
await as(3)
await db.exec(`select ensure_pledge_dues()`)
ok(!!(await due('22222222-2222-2222-2222-222222222222', cur)), 'after opening the screen: the due exists')
await as(3)
ok((await one(`select ensure_pledge_dues() n`)).n === 0, 'and running it again creates nothing')

console.log('\n— تعهد واحد نشط لكل متبرع')
await refuse('a second active pledge for the same donor is refused', `
  insert into pledges (donor_id, amount, frequency, due_day, money_type, start_date)
  values ('${mohsen}', 50, 'monthly', 1, 'sadaqa', current_date)`)

console.log('\n— التحصيل عن الشهر، والدفعة الجديدة')
await as(3)
await refuse('the donor officer cannot record money', `select record_donation('${mohsen}', 1000, 'cash', null, now(), null, '${cur}')`)
await as(2)
await allow('the treasurer records 400 for this month',
  `select record_donation('${mohsen}', 400, 'cash', null, now(), null, '${cur}')`)
let d = await due(mohsen, cur)
ok(Number(d.paid_amount) === 400 && d.status === 'partial', `partial (${d.paid_amount})`)
await as(2)
r = await row(cur, 'محسن')
ok(Number(r.month_paid) === 400 && r.month_count === 1, 'the row shows what was recorded this month')
await as(2)
await allow('a new payment of 1000 closes the month and the rest is extra',
  `select record_donation('${mohsen}', 1000, 'instapay', null, now(), null, '${cur}')`)
d = await due(mohsen, cur)
ok(Number(d.paid_amount) === 1000 && d.status === 'paid', `the due is paid exactly (${d.paid_amount})`)
const extra = await rootOne(`select d.amount, coalesce(sum(a.amount), 0) alloc from donations d
  left join donation_allocations a on a.donation_id = d.id where d.method = 'instapay' group by d.id`)
ok(Number(extra.alloc) === 600, `only 600 went to the due, 400 is an extra (${extra.alloc})`)
await as(2)
await refuse('a paid month cannot be paid again',
  `select record_donation('${mohsen}', 10, 'cash', null, now(), null, '${cur}')`)
await as(2)
await allow('but a new donation with no month is fine',
  `select record_donation('${mohsen}', 250, 'cash')`)
await as(2)
r = await row(cur, 'محسن')
ok(Number(r.month_paid) === 1650 && r.month_count === 3, `three payments this month (${r.month_paid})`)

console.log('\n— الدفع مقدّم لشهر جاي')
await as(2)
await allow('paying next month in advance',
  `select record_donation('${mohsen}', 1000, 'cash', null, now(), null, '${next}')`)
d = await due(mohsen, next)
ok(d && d.status === 'paid', 'next month\'s due was created and paid')
await as(2)
await refuse('paying a month before the pledge starts is refused',
  `select record_donation('${nour}', 500, 'cash', null, now(), null, '${cur}')`)
await as(2)
await refuse('a future collection date is refused',
  `select record_donation('${mohsen}', 10, 'cash', null, now() + interval '3 days')`)

console.log('\n— ملخص الشهر')
await as(2)
const s = await json(`month_summary('${cur}')`)
// المستحق: محسن ١٠٠٠ + التعهد القديم ٣٠٠ (نور لسه مابدأش)
ok(Number(s.expected) === 1300, `expected = ${s.expected}`)
ok(Number(s.collected) === 1000, `collected against this month = ${s.collected}`)
ok(Number(s.received) === 2650, `received this month = ${s.received}`)
ok(Number(s.for_other_months) === 1000, `1000 of it paid next month (${s.for_other_months})`)
ok(Number(s.one_off) === 650, `and 650 is extra (${s.one_off})`)
ok(Number(s.received) === Number(s.for_this_month) + Number(s.for_other_months) + Number(s.one_off),
  'the three parts add up to what was received')

console.log('\n— تحصيل متأخر عن شهر فات')
await as(3)
const late = (await one(`select save_donor('متأخر', null, null, 200, 1, 'sadaqa', '${prev}') id`)).id
await as(3)
r = await row(cur, 'متأخر')
ok(Number(r.arrears) === 200 && r.open_dues.length === 2, `last month shows as arrears (${r.arrears})`)
await as(2)
await allow('paying last month now', `select record_donation('${late}', 200, 'cash', null, now(), null, '${prev}')`)
await as(2)
r = await row(cur, 'متأخر')
ok(Number(r.arrears) === 0 && r.open_dues.length === 1, 'the arrears are gone, this month is still open')

console.log('\n— تعديل المبلغ')
await as(3)
await db.exec(`select save_donor('متأخر', null, null, 350, 1, 'sadaqa', '${prev}', '${late}')`)
ok(Number((await due(late, cur)).expected_amount) === 350, 'this month takes the new amount')
ok(Number((await due(late, prev)).expected_amount) === 200, 'last month stays as it was — that is history')
await as(3)
await db.exec(`select save_donor('محسن', '01227958232', 'بيدفع كاش', 1500, 10, 'sadaqa', '${cur}', '${mohsen}')`)
d = await due(mohsen, cur)
ok(Number(d.expected_amount) === 1500 && d.status === 'partial', `a raised amount reopens the month (${d.status})`)
await as(3)
await refuse('the start cannot move past a month that was paid',
  `select save_donor('متأخر', null, null, 350, 1, 'sadaqa', '${cur}', '${late}')`)

console.log('\n— وقف التعهد')
await as(3)
await db.exec(`select save_donor('تعهد قديم', null, null, 0, 1, 'sadaqa', null, '22222222-2222-2222-2222-222222222222')`)
ok(!!(await due('22222222-2222-2222-2222-222222222222', cur)).voided_at, 'an unpaid due of a stopped pledge is voided')
await as(2)
r = await row(cur, 'تعهد قديم')
ok(r.pledge === null && r.due === null, 'and he shows as a one-off donor now')
await as(2)
ok(Number((await json(`month_summary('${cur}')`)).expected) === 1850,
  'the stopped pledge no longer counts in what is expected')
// وقف بعد دفع جزء: الاستحقاق بيفضل لأن عليه فلوس
await as(3)
await db.exec(`select save_donor('محسن', '01227958232', null, 0, 1, 'sadaqa', null, '${mohsen}')`)
d = await due(mohsen, cur)
ok(!d.voided_at && Number(d.paid_amount) === 1000, 'a due with money on it is never voided')
// إلغاء التحصيل بعد الوقف: الاستحقاق فضي فبيتلغي
const first = await rootOne(`select d.id from donations d join donation_allocations a on a.donation_id = d.id
  join pledge_dues pd on pd.id = a.due_id where pd.id = '${d.id}' order by d.receipt_no limit 1`)
const second = await rootOne(`select d.id from donations d join donation_allocations a on a.donation_id = d.id
  join pledge_dues pd on pd.id = a.due_id where pd.id = '${d.id}' order by d.receipt_no desc limit 1`)
await as(2)
await db.exec(`select cancel_donation('${first.id}', 'تجربة')`)
await db.exec(`select cancel_donation('${second.id}', 'تجربة')`)
d = await due(mohsen, cur)
ok(Number(d.paid_amount) === 0 && !!d.voided_at, 'cancelling the money of a stopped pledge voids its empty due')

console.log('\n— الحذف والاسترجاع')
await as(1)
await db.exec(`select delete_record('donor', '${late}', 'اتسجّل غلط')`)
ok(!!(await due(late, cur)).voided_at, 'deleting the donor voids his open due')
await as(1)
await db.exec(`select restore_record('donor', '${late}')`)
await as(3)
await db.exec(`select ensure_pledge_dues()`)
d = await due(late, cur)
ok(!d.voided_at && d.status === 'pending', 'restoring him brings this month back')

console.log('\n— فلوس من برّه المتبرعين')
await as(2)
await refuse('no donor and no name is refused', `select record_donation(null, 500, 'cash')`)
await refuse('a name-only donation cannot target a month',
  `select record_donation(null, 500, 'cash', null, now(), null, '${cur}', 'فاعل خير')`)
const b0 = await balance()
await as(2)
await allow('a donation from someone not registered',
  `select record_donation(null, 5000, 'cash', null, now(), null, null, 'فاعل خير', 'ظرف في الجامع')`)
ok(await balance() === b0 + 5000, 'it lands in the fund')
await as(2)
const lst = await json(`donation_rows('${cur}')`)
ok(lst.some((x) => x.donor_name === 'فاعل خير' && x.note === 'ظرف في الجامع'), 'and shows by name in the log')
// حدود الشهر بتوقيت القاهرة: ١٠:٣٠ مساءً جرينتش آخر يوم = ١:٣٠ صباحًا أول الشهر الجاي
ok((await one(`select athar_period(timestamptz '2026-09-30 22:30:00+00') p`)).p === '2026-10',
  'the month boundary follows Cairo time')

console.log('\n— المصروفات')
await as(4)
await refuse('a researcher cannot record an expense', `select record_expense('${sadaqa.id}', 100, 'نقل')`)
await as(2)
await refuse('the purpose is required', `select record_expense('${sadaqa.id}', 100, ' ')`)
const b1 = await balance()
await as(2)
const exp = (await one(`select record_expense('${sadaqa.id}', 800, 'شراء بطاطين', 'محل الأمانة') id`)).id
ok(await balance() === b1 - 800, 'the expense comes out of the fund')
await as(2)
const mm = await json(`money_moves('${cur}')`)
ok(mm.rows.some((x) => x.dir === 'out' && x.party === 'محل الأمانة' && x.detail === 'شراء بطاطين'),
  'the money log says where it went and why')
ok(mm.rows.some((x) => x.dir === 'in' && x.party === 'فاعل خير'), 'and where money came from')
await as(2)
await db.exec(`select cancel_expense('${exp}', 'اتسجّل مرتين')`)
ok(await balance() === b1, 'cancelling it puts the money back')
await as(4)
ok((await json(`money_moves('${cur}')`)).rows.length === 0, 'a researcher sees no money log')

console.log('\n— كشف حساب المتبرع')
await as(2)
const st = await json(`donor_statement('${late}')`)
ok(st.dues.length === 2 && st.dues.every((x) => x.pledge_active), `two months on his pledge (${st.dues.length})`)
ok(st.donations.length === 1 && st.donations[0].allocations[0].period === prev, 'and his payment, tied to last month')
await as(4)
ok((await json(`donor_statement('${late}')`)).dues.length === 0, 'a researcher sees nothing')

console.log('\n— المخزن: الصرف لمين')
await db.exec(`reset role; update settings set value = '"direct"' where key = 'approval_mode'`)
await as(1)
await db.exec(`insert into families (head_name) values ('أسرة أم محمد')`)
const fam = await rootOne(`select id from families limit 1`)
await as(1)
await db.exec(`select decide_family('${fam.id}', true, 'تمام')`)
await db.exec(`select save_item('بطانية', 'قطعة', 'مفروشات', 150)`)
const blanket = await rootOne(`select id from items where name = 'بطانية'`)
await as(5)
await db.exec(`select stock_in('${blanket.id}', 10.5, '${mohsen}')`)
await refuse('handing out with no recipient is refused', `select stock_out('${blanket.id}', 1)`)
await refuse('a future date is refused',
  `select stock_out('${blanket.id}', 1, '${fam.id}', null, null, current_date + 5)`)
await allow('two go to a registered family', `select stock_out('${blanket.id}', 2, '${fam.id}', 'شتا')`)
await allow('three go to a named place', `select stock_out('${blanket.id}', 3, null, 'توزيع الجامع', 'مسجد النور')`)
await as(5)
const moves = await json(`stock_moves_list('${blanket.id}')`)
ok(moves.some((m) => m.direction === 'out' && m.family_name === 'أسرة أم محمد'), 'the log names the family')
ok(moves.some((m) => m.direction === 'out' && m.recipient_name === 'مسجد النور'), 'and the named place')
ok(moves.some((m) => m.direction === 'in' && m.donor_name === 'محسن'), 'and who gave it')
ok(moves.every((m) => !!m.created_by_name), 'and who recorded each move')
const level = await one(`select qty from stock_levels() where name = 'بطانية'`)
ok(Number(level.qty) === 5.5, `fractions work (${level.qty})`)
await as(1)
const outMove = moves.find((m) => m.recipient_name === 'مسجد النور')
await db.exec(`select cancel_stock_move('${outMove.id}', 'اتسجّلت غلط')`)
await as(1)
const after = await json(`stock_moves_list('${blanket.id}')`)
ok(after.find((m) => m.id === outMove.id)?.cancelled === true, 'a cancelled move stays in the log, marked')
await as(1)
const famMoves = await json(`stock_moves_list(null, '${fam.id}')`)
ok(famMoves.length === 1 && famMoves[0].item_name === 'بطانية', 'the family page can list what it received')
await as(4)
ok((await json(`stock_moves_list('${blanket.id}')`)).length === 0, 'a researcher cannot read the store log')

console.log('\n— الصلاحيات على الكشف')
await as(4)
ok((await json(`donors_month('${cur}')`)).length === 0, 'a researcher sees no donors')
await as(3)
ok((await json(`donors_month('${cur}', 'محس')`)).length === 1, 'the search finds by part of the name')
ok((await json(`donors_month('${cur}', '7958')`)).length === 1, 'and by part of the phone')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

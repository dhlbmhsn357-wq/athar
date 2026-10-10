// المخزن: الاستلام والصرف والرصيد، ومين تبرع بالحاجة، والموارد.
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

// 1 مدير · 2 موزّع · 3 باحث
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('dis','الموزّع','[{"role":"distributor"}]'),
   ('res','باحث','[{"role":"researcher"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','dis@athar.local','{"username":"dis"}'),
   ('${U(3)}','res@athar.local','{"username":"res"}');`)
await db.exec(`reset role; update settings set value = '"direct"' where key = 'approval_mode'`)
await as(1)
await db.exec(`insert into families (head_name) values ('أسرة المخزن')`)
const fam = await rootOne(`select id from families limit 1`)
await as(1)
await db.exec(`select decide_family('${fam.id}', true, 'بحث مكتمل')`)
await db.exec(`insert into donors (id, name) values ('11111111-1111-1111-1111-111111111111','الحاج كريم')`)

console.log('\n— الأصناف')
await as(3)
await refuse('a researcher cannot add an item', `select save_item('ثلاجة')`)
await as(2)
await refuse('an item with no name is refused', `select save_item('   ')`)
await allow('the distributor adds a fridge under أجهزة كهربائية',
  `select save_item('ثلاجة', 'قطعة', 'أجهزة كهربائية', 4000)`)
await refuse('the same item name twice is refused', `select save_item('ثلاجة')`)
await allow('and a second item', `select save_item('كرتونة مواد غذائية', 'كرتونة', 'مواد غذائية', 300)`)
const fridge = await rootOne(`select id, unit, category from items where name = 'ثلاجة'`)
ok(fridge.category === 'أجهزة كهربائية' && fridge.unit === 'قطعة', 'the item keeps its unit and category')

console.log('\n— الاستلام')
await as(2)
await refuse('receiving with no source is refused', `select stock_in('${fridge.id}', 1)`)
await refuse('a zero quantity is refused',
  `select stock_in('${fridge.id}', 0, '11111111-1111-1111-1111-111111111111')`)
await allow('two fridges come in from a registered donor',
  `select stock_in('${fridge.id}', 2, '11111111-1111-1111-1111-111111111111', null, 'تبرع عيني')`)
await allow('and one more from a walk-in with just a name',
  `select stock_in('${fridge.id}', 1, null, 'أبو أحمد من الحي الشرقي')`)
const lvl = await one(`select qty, in_qty, out_qty from stock_levels() where name = 'ثلاجة'`)
ok(Number(lvl.qty) === 3 && Number(lvl.in_qty) === 3, `the stock shows 3 fridges (${lvl.qty})`)
const src = await rootOne(`select count(*) filter (where donor_id is not null) d,
                                  count(*) filter (where source_name is not null) s
                           from stock_moves where direction = 'in'`)
ok(Number(src.d) === 1 && Number(src.s) === 1, 'and we know who gave each one')

console.log('\n— الصرف')
await as(3)
await refuse('a researcher cannot hand stock out', `select stock_out('${fridge.id}', 1, '${fam.id}')`)
await as(2)
await refuse('handing out more than we have is refused', `select stock_out('${fridge.id}', 9, '${fam.id}')`)
await allow('one fridge goes to the family', `select stock_out('${fridge.id}', 1, '${fam.id}', 'اتسلّمت للأسرة')`)
const lvl2 = await one(`select qty, out_qty from stock_levels() where name = 'ثلاجة'`)
ok(Number(lvl2.qty) === 2 && Number(lvl2.out_qty) === 1, `two left after handing one out (${lvl2.qty})`)

console.log('\n— إلغاء حركة')
const inMove = await rootOne(`select id from stock_moves where direction = 'in' and qty = 2`)
await as(2)
await refuse('a distributor cannot cancel a move', `select cancel_stock_move('${inMove.id}', 'غلط')`)
await as(1)
await refuse('cancelling needs a reason', `select cancel_stock_move('${inMove.id}', ' ')`)
await allow('the admin cancels the two-fridge receipt', `select cancel_stock_move('${inMove.id}', 'اتسجّلت مرتين')`)
const lvl3 = await one(`select qty from stock_levels() where name = 'ثلاجة'`)
ok(Number(lvl3.qty) === 0, `the stock went back down to 0 (${lvl3.qty})`)
// ومابينفعش نلغي استلام اتصرف خلاص
await as(2)
await db.exec(`select stock_in('${fridge.id}', 1, null, 'متبرع تاني')`)
await db.exec(`select stock_out('${fridge.id}', 1, '${fam.id}')`)
const lastIn = await rootOne(`select id from stock_moves where direction = 'in' and deleted_at is null and source_name = 'متبرع تاني'`)
await as(1)
await refuse('a receipt whose stock was already handed out cannot be cancelled',
  `select cancel_stock_move('${lastIn.id}', 'تجربة')`)

console.log('\n— حذف الصنف')
await as(2)
await db.exec(`select stock_in('${fridge.id}', 1, null, 'متبرع تالت')`)
await as(1)
await refuse('an item that still has stock cannot be deleted',
  `select delete_record('item', '${fridge.id}', 'مش محتاجينه')`)
await as(2)
await db.exec(`select stock_out('${fridge.id}', 1, '${fam.id}')`)
await as(1)
await allow('once the stock is out it can be deleted',
  `select delete_record('item', '${fridge.id}', 'مش محتاجينه')`)
ok((await q(`select 1 from items where id = '${fridge.id}'`)).length === 0, 'and it is gone from the list')
await allow('and it comes back from the trash', `select restore_record('item', '${fridge.id}')`)

console.log('\n— الموارد')
await as(1)
await db.exec(`select record_donation('11111111-1111-1111-1111-111111111111', 2000, 'cash')`)
const r = (await one(`select resources_summary() s`)).s
ok(Number(r.cash_total) === 2000, `the cash is the donations minus what went out (${r.cash_total})`)
ok(Number(r.one_off_total) === 2000 && Number(r.regular_total) === 0,
   'the 2000 counts as a one-off because it is not tied to a pledge')
ok(r.items_count === 2, 'and the item count is right')
await as(3)
const blind = (await one(`select resources_summary() s`)).s
ok(Number(blind.cash_total) === 0, 'a researcher sees no money — the summary respects RLS')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

// الحذف والاسترجاع: مين يقدر يحذف، وإيه اللي بيتمنع، والمحذوف بيختفي فعلًا.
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
const rootOne = async (s) => { await db.exec('reset role'); return (await q(s))[0] }
const allow = async (m, sql) => { try { await db.exec(sql); ok(true, m) } catch (e) { ok(false, `${m} — ${e.message}`) } }
const refuse = async (m, sql) => {
  try { await db.query(sql); ok(false, `${m} — اتنفّذ`) } catch { ok(true, m) }
}
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }

// 1 مدير · 2 مدير تاني · 3 مشرف · 4 مسؤول متبرعين
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('admin2','مدير تاني','[{"role":"admin"}]'),
   ('sup','مشرف','[{"role":"supervisor"}]'),
   ('don','مسؤول المتبرعين','[{"role":"donor_officer"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','admin2@athar.local','{"username":"admin2"}'),
   ('${U(3)}','sup@athar.local','{"username":"sup"}'),
   ('${U(4)}','don@athar.local','{"username":"don"}');`)

console.log('\n— مين يقدر يحذف')
await as(4)
await refuse('a donor officer cannot delete a donor',
  `select delete_record('donor', '${U(1)}', 'تجربة')`)
await as(3)
await refuse('a supervisor cannot delete a member',
  `select delete_record('member', '${U(4)}', 'تجربة')`)

console.log('\n— المتبرع')
await as(4)
await db.exec(`insert into donors (id, name, phone, created_by)
  values ('11111111-1111-1111-1111-111111111111','حاج كريم','01000000001','${U(4)}')`)
const fund = await rootOne(`select id from funds where kind = 'sadaqa' limit 1`)
await as(4)
await db.exec(`insert into pledges (donor_id, amount, frequency, due_day, money_type, fund_id, created_by)
  values ('11111111-1111-1111-1111-111111111111', 500, 'monthly', 9, 'sadaqa', '${fund.id}', '${U(4)}')`)
await as(1)
await refuse('deleting with no reason is refused',
  `select delete_record('donor', '11111111-1111-1111-1111-111111111111', '  ')`)
await allow('the admin deletes the donor',
  `select delete_record('donor', '11111111-1111-1111-1111-111111111111', 'اتسجّل بالغلط مرتين')`)
await as(4)
ok((await q(`select 1 from donors where deleted_at is null`)).length === 0,
  'the deleted donor is gone from the list')
const pl = await rootOne(`select status, deleted_at from pledges limit 1`)
ok(pl.deleted_at !== null && pl.status === 'stopped', 'his pledge stopped with him — no dues next month')
await as(1)
ok((await q(`select generate_month_dues('2027-05') n`))[0].n === 0, 'no dues are generated for him')
await refuse('deleting him twice is refused',
  `select delete_record('donor', '11111111-1111-1111-1111-111111111111', 'تاني')`)

console.log('\n— الاسترجاع')
const del = await rootOne(`select label, note from deletions where entity = 'donor'`)
ok(del.label.includes('حاج كريم') && del.note.includes('بالغلط'), 'the trash keeps the name and the reason')
await as(3)
await refuse('a supervisor cannot restore', `select restore_record('donor', '11111111-1111-1111-1111-111111111111')`)
await as(1)
await allow('the admin restores him', `select restore_record('donor', '11111111-1111-1111-1111-111111111111')`)
ok((await q(`select 1 from donors where deleted_at is null`)).length === 1, 'he is back in the list')
const pl2 = await rootOne(`select status, deleted_at from pledges limit 1`)
ok(pl2.deleted_at === null && pl2.status === 'active', 'and his pledge came back active')
await as(1)
await refuse('restoring twice is refused', `select restore_record('donor', '11111111-1111-1111-1111-111111111111')`)

console.log('\n— العضو')
await as(1)
await refuse('the admin cannot delete his own account', `select delete_record('member', '${U(1)}', 'تجربة')`)
await db.exec(`insert into tasks (title, assignee_id, created_by) values ('زيارة', '${U(3)}', '${U(1)}')`)
await refuse('a member with open tasks cannot be deleted',
  `select delete_record('member', '${U(3)}', 'ساب الجمعية')`)
await db.exec(`update tasks set status = 'done', done_at = now()`)
await allow('once his tasks are closed he can be deleted',
  `select delete_record('member', '${U(3)}', 'ساب الجمعية')`)
const gone = await rootOne(`select is_active, deleted_at from profiles where id = '${U(3)}'`)
ok(gone.deleted_at !== null && gone.is_active === false, 'the deleted member is suspended too')

// أهم اختبار: المحذوف يفقد صلاحياته فورًا
await as(3)
ok((await q(`select has_role('supervisor') r`))[0].r === false,
   'the deleted member lost his role immediately')
await refuse('and he cannot write any more',
  `insert into donors (name, created_by) values ('من محذوف', '${U(3)}')`)

console.log('\n— آخر مدير')
await as(1)
await allow('the second admin can be deleted while one admin is left',
  `select delete_record('member', '${U(2)}', 'نقل لفرع تاني')`)
await refuse('but the last admin cannot be deleted by himself — he is the only one',
  `select delete_record('member', '${U(1)}', 'تجربة')`)
await allow('and the second admin comes back', `select restore_record('member', '${U(2)}')`)
await as(2)
ok((await q(`select has_role('admin') r`))[0].r === true, 'his role came back with him')

console.log('\n— المنطقة')
await as(1)
await db.exec(`insert into areas (id, name, created_by) values ('22222222-2222-2222-2222-222222222222','المنشية','${U(1)}')`)
await db.exec(`insert into families (head_name, area_id, created_by)
  values ('أسرة', '22222222-2222-2222-2222-222222222222', '${U(1)}')`)
await refuse('an area with cases in it cannot be deleted',
  `select delete_record('area', '22222222-2222-2222-2222-222222222222', 'دمج')`)
const fam = await rootOne(`select id from families limit 1`)
await as(1)
await allow('the case itself is deleted first', `select delete_record('family', '${fam.id}', 'مكرر')`)
await allow('then the area goes', `select delete_record('area', '22222222-2222-2222-2222-222222222222', 'دمج')`)
ok((await q(`select 1 from areas where id = '22222222-2222-2222-2222-222222222222' and deleted_at is null`)).length === 0, 'the area is gone')

console.log('\n— الحالة')
ok((await q(`select 1 from families where deleted_at is null`)).length === 0, 'the deleted case is gone from the list')
await allow('and it can be restored', `select restore_record('family', '${fam.id}')`)
ok((await q(`select 1 from families where deleted_at is null`)).length === 1, 'the case is back')

console.log('\n— شاشة المحذوفات')
const trash = await q(`select * from deleted_records()`)
ok(trash.length === 2, `the trash shows only what is still deleted (${trash.length})`)
ok(trash.every((r) => r.deleted_by_name === 'المدير'), 'and says who deleted it')
await as(4)
ok((await q(`select * from deleted_records()`)).length === 0, 'a donor officer sees nothing in the trash')
ok((await q(`select 1 from deletions`)).length === 0, 'and cannot read the deletions table either')

console.log('\n— التصنيفات')
await as(4)
await refuse('a donor officer cannot add a category', `select save_category('تصنيف من غير صلاحية')`)
await as(1)
await refuse('an empty category name is refused', `select save_category('   ')`)
await allow('the admin adds his own category', `select save_category('مريض كلوي')`)
await refuse('the same name twice is refused', `select save_category('مريض كلوي')`)
// المقارنة بتتجاهل الهمزات والتشكيل، فـ «أسرة شهيد» و«اسرة شهيد» واحد
await allow('a second category goes in', `select save_category('أسرة شهيد')`)
await refuse('and the same name with different hamzas is caught', `select save_category('اسرة شهيد')`)
const cat = await rootOne(`select id, code, name from categories where name = 'مريض كلوي'`)
ok(!!cat && cat.code.startsWith('c_'), 'the code is generated, the user only types a name')

await as(1)
await db.exec(`insert into families (id, head_name, created_by) values ('33333333-3333-3333-3333-333333333333','أسرة متصنّفة','${U(1)}')`)
await db.exec(`insert into family_categories (family_id, category_id) values ('33333333-3333-3333-3333-333333333333','${cat.id}')`)
await refuse('a category still used by a case cannot be deleted',
  `select delete_record('category', '${cat.id}', 'مش مستخدم')`)
await allow('the case is deleted first', `select delete_record('family', '33333333-3333-3333-3333-333333333333', 'تجربة')`)
await allow('then the category goes', `select delete_record('category', '${cat.id}', 'اتكتب غلط')`)
ok((await q(`select 1 from categories where id = '${cat.id}'`)).length === 0, 'the deleted category is gone from the list')
await allow('and it can be restored', `select restore_record('category', '${cat.id}')`)
ok((await q(`select 1 from categories where id = '${cat.id}'`)).length === 1, 'the category is back')

console.log('\n— المسح النهائي')
await as(1)
// صنف نضيف: اتحذف ومفيش عليه حركة
await db.exec(`select save_item('كرسي متحرك', 'قطعة', 'أدوات طبية', 1500)`)
const chair = await rootOne(`select id from items where name = 'كرسي متحرك'`)
await as(1)
await refuse('a record that is not in the trash cannot be purged',
  `select purge_record('item', '${chair.id}')`)
await db.exec(`select delete_record('item', '${chair.id}', 'اتسجّل بالغلط')`)
await as(4)
await refuse('a donor officer cannot purge', `select purge_record('item', '${chair.id}')`)
await as(1)
await allow('the admin purges it for good', `select purge_record('item', '${chair.id}')`)
ok((await rootOne(`select count(*)::int n from items where id = '${chair.id}'`)).n === 0,
   'the row is really gone from the database')
await as(1)
ok((await q(`select * from deleted_records() where row_id = '${chair.id}'`)).length === 0,
   'and it left the trash')
await as(1)
await refuse('it cannot be restored after a purge', `select restore_record('item', '${chair.id}')`)

// الفلوس محميّة
await as(1)
await db.exec(`insert into donors (id, name) values ('44444444-4444-4444-4444-444444444444','متبرع له تبرع')`)
const zak = await rootOne(`select id from funds where kind = 'zakat' limit 1`)
await db.exec(`reset role; insert into donations (donor_id, amount, method, fund_id) values ('44444444-4444-4444-4444-444444444444', 100, 'cash', '${zak.id}')`)
await as(1)
await db.exec(`select delete_record('donor', '44444444-4444-4444-4444-444444444444', 'تجربة')`)
await refuse('a donor who already gave money is never purged',
  `select purge_record('donor', '44444444-4444-4444-4444-444444444444')`)
ok((await rootOne(`select count(*)::int n from donations`)).n === 1, 'and the donation is untouched')

// العضو مابيتمسحش
await as(1)
await refuse('members are never purged — their name is tied to the record',
  `select purge_record('member', '${U(2)}')`)

// ومنع الحذف النهائي لسه شغال برّه الدالة
await db.exec('reset role')
let hard = true
try { await db.query(`delete from donations`) } catch { hard = false }
ok(!hard, 'deleting money rows directly is still blocked for everyone')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

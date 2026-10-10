// تسجيل حالة من المنصة = insert ... returning، والـ RETURNING بيعدّي
// على سياسة القراءة. الملف ده بيقفل الباب ده: لازم كل واحد من صلاحيته
// يسجّل حالة يقدر يسجّلها ويقرا رقمها في نفس الطلب.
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
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }

// نفس اللي المنصة بتعمله: insert ... returning id
const create = async (name) => {
  const r = await db.query(`insert into families (head_name) values ('${name}') returning id`)
  if (!r.rows.length) throw new Error('returned no row')
  return r.rows[0].id
}
const canCreate = async (m, name) => {
  try { await create(name); ok(true, m) } catch (e) { ok(false, `${m} — ${e.message}`) }
}
const cannotCreate = async (m, name) => {
  try { await create(name); ok(false, `${m} — اتنفّذ`) } catch { ok(true, m) }
}

// 1 مدير · 2 مشرف · 3 باحث · 4 أمين صندوق
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into areas (id, name) values ('aaaaaaaa-0000-0000-0000-000000000001','المنشية')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('sup','مشرف','[{"role":"supervisor","area_id":"aaaaaaaa-0000-0000-0000-000000000001"}]'),
   ('res','باحث','[{"role":"researcher"}]'),
   ('tre','أمين الصندوق','[{"role":"treasurer"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','sup@athar.local','{"username":"sup"}'),
   ('${U(3)}','res@athar.local','{"username":"res"}'),
   ('${U(4)}','tre@athar.local','{"username":"tre"}');`)

console.log('\n— تسجيل حالة بنفس طريقة المنصة')
await as(1)
await canCreate('the admin registers a case and gets its id back', 'أسرة المدير')
await as(2)
await canCreate('the supervisor registers a case and gets its id back', 'أسرة المشرف')
await as(3)
await canCreate('the researcher registers a case and gets its id back', 'أسرة الباحث')
await as(4)
await cannotCreate('the treasurer still cannot register a case', 'أسرة الخزينة')

console.log('\n— created_by بتتحط من القاعدة')
const rows = await rootOne(`select count(*) filter (where created_by is null) nulls, count(*) n from families`)
ok(Number(rows.nulls) === 0 && Number(rows.n) === 3, `every case carries its author (${rows.n} cases, ${rows.nulls} without an author)`)
const mine = await rootOne(`select created_by from families where head_name = 'أسرة الباحث'`)
ok(mine.created_by === U(3), 'and the author is the one who registered it, not what the browser claimed')

console.log('\n— القراءة لسه مضبوطة')
await as(4)
ok((await q(`select 1 from families`)).length === 0, 'the treasurer sees no cases at all')
await as(3)
ok((await q(`select head_name from families`)).length === 1, 'the researcher sees only the one he registered')
await as(2)
const sup = await q(`select head_name from families`)
ok(sup.length === 1 && sup[0].head_name === 'أسرة المشرف', 'the supervisor sees his own area only')
await as(1)
ok((await q(`select 1 from families`)).length === 3, 'the admin sees all three')

console.log('\n— المحذوف مايتقراش')
await as(1)
const gone = await rootOne(`select id from families where head_name = 'أسرة المدير'`)
await as(1)
await db.exec(`select delete_record('family', '${gone.id}', 'تجربة')`)
ok((await q(`select 1 from families where id = '${gone.id}'`)).length === 0, 'a deleted case stays hidden from everyone')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

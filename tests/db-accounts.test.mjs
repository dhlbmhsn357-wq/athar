import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'
const root = process.argv[2] ?? process.cwd()
const db = new PGlite({ extensions: { pg_trgm, pgcrypto } })
// Supabase layout: pgcrypto lives in the "extensions" schema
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
`)
let fails = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) fails++ }
const sql = fs.readFileSync(`${root}/supabase/setup.sql`, 'utf8')
try { await db.exec(sql); ok(true, 'setup.sql runs on a clean database') } catch (e) { ok(false, 'setup.sql: ' + e.message); process.exit(1) }

const one = async (q) => (await db.query(q)).rows[0]
ok((await one(`select needs_setup() v`)).v === true, 'needs_setup = true before anyone registers')

const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${U(1)}','mahmoud@athar.local','{"full_name":"محمود","username":"mahmoud"}')`)
ok((await one(`select role from user_roles where user_id='${U(1)}'`))?.role === 'admin', 'first registered user becomes admin')
ok((await one(`select username from profiles where id='${U(1)}'`)).username === 'mahmoud', 'username saved on profile')
ok((await one(`select needs_setup() v`)).v === false, 'needs_setup = false after the first admin')

// التسجيل الذاتي مقفول بعد أول مدير — الدخول بدعوة من المدير بس [S4]
let openSignup = true
try { await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${U(8)}','stranger@athar.local','{"username":"stranger"}')`) }
catch { openSignup = false }
ok(!openSignup, 'a stranger cannot sign up once an admin exists')

await db.exec(`insert into member_invites (username, full_name, phone, roles)
  values ('yousef','يوسف','01000000000','[{"role":"researcher"}]')`)
await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${U(2)}','yousef@athar.local','{"username":"yousef"}')`)
ok((await one(`select role from user_roles where user_id='${U(2)}'`))?.role === 'researcher', 'invite grants exactly the invited role')
ok((await one(`select full_name, phone from profiles where id='${U(2)}'`)).phone === '01000000000', 'invite fills the profile')
ok((await one(`select used_at is not null v from member_invites where username='yousef'`)).v, 'invite is marked used')
let reuse = true
try { await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${U(7)}','yousef2@athar.local','{"username":"yousef"}')`) }
catch { reuse = false }
ok(!reuse, 'a used invite cannot be reused')

const as = (n) => db.exec(`delete from auth._uid; insert into auth._uid values ('${U(n)}');`)
await as(2)
try { await db.query(`select admin_set_password('${U(1)}', 'hacked123')`); ok(false, 'non-admin can change passwords') } catch { ok(true, 'non-admin cannot change passwords') }
await as(1)
await db.query(`select admin_set_password('${U(2)}', 'newpass1')`)
const pw = await one(`select encrypted_password = extensions.crypt('newpass1', encrypted_password) good from auth.users where id='${U(2)}'`)
ok(pw.good === true, 'admin resets a member password (bcrypt)')
try { await db.query(`select admin_set_password('${U(2)}', '123')`); ok(false, 'short password accepted') } catch { ok(true, 'short password rejected') }

ok((await one(`select has_role('admin') v`)).v === true, 'active admin has role')
await db.exec(`update profiles set is_active = false where id='${U(1)}'`)
ok((await one(`select has_role('admin') v`)).v === false, 'deactivated account loses its roles')

// [S1] الحساب الموقوف كان بيقدر يرجّع نفسه نشط بتعديل سطره
await as(1)
let selfReactivated = true
try { await db.exec(`update profiles set is_active = true where id='${U(1)}'`) }
catch { selfReactivated = false }
ok(!selfReactivated, 'a suspended account cannot re-activate itself')
await as(2)
let roleGrab = true
try { await db.exec(`update profiles set username = 'admin2', is_active = true where id='${U(2)}'`) }
catch { roleGrab = false }
ok(!roleGrab, 'a member cannot change their own username or account state')
await db.exec(`update profiles set full_name = 'يوسف محمد', phone = '01000000001' where id='${U(2)}'`)
ok((await one(`select full_name from profiles where id='${U(2)}'`)).full_name === 'يوسف محمد', 'a member can still fix their own name and phone')
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')

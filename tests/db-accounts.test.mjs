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

await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${U(2)}','yousef@athar.local','{"full_name":"يوسف","username":"yousef"}')`)
ok((await one(`select count(*)::int n from user_roles where user_id='${U(2)}'`)).n === 0, 'second user gets no role automatically')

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
console.log(fails ? `${fails} FAILED` : 'ALL PASSED')

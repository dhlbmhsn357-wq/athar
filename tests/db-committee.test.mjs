import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'

const root = process.argv[2] ?? process.cwd()
const db = new PGlite({ extensions: { pg_trgm, pgcrypto } })

// Minimal stand-in for Supabase's auth + storage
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

const run = async (label, sql) => {
  try { await db.exec(sql); console.log('OK  ', label) }
  catch (e) { console.log('FAIL', label, '\n   ', e.message); process.exitCode = 1 }
}
await run('setup.sql', fs.readFileSync(`${root}/supabase/setup.sql`, 'utf8'))

// ---- Behavioural checks: users, committee voting, duplicates ----
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
await run('users', `
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}');
`)
// بعد ما يبقى فيه مدير، التسجيل بقى بدعوة والأدوار بتتحدد من الدعوة [S4]
await run('members join by invite', `
  insert into member_invites (username, full_name, roles) values
   ('c1','عضو ١','[{"role":"committee"}]'),
   ('c2','عضو ٢','[{"role":"committee"}]'),
   ('c3','عضو ٣','[{"role":"committee"}]'),
   ('r','باحث','[{"role":"researcher"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','c1@athar.local','{"username":"c1"}'),
   ('${U(3)}','c2@athar.local','{"username":"c2"}'),
   ('${U(4)}','c3@athar.local','{"username":"c3"}'),
   ('${U(5)}','r@athar.local','{"username":"r"}');
`)
const roles = (await db.query(`select count(*)::int n from user_roles where role='committee'`)).rows[0].n
console.log(roles === 3 ? 'OK   invite granted the roles automatically' : `FAIL committee roles = ${roles}`)
try {
  await db.exec(`insert into auth.users (id, email, raw_user_meta_data) values ('${U(9)}','x@athar.local','{"username":"x"}')`)
  console.log('FAIL self signup without an invite was allowed')
} catch { console.log('OK   signup without an invite is refused') }
const as = (n) => db.exec(`delete from auth._uid; insert into auth._uid values ('${U(n)}');`)

await as(1)
await run('create family', `
  insert into families (head_name, national_id, phones, created_by)
  values ('أم محمد', '29001011234567', '{01000000001}', '${U(1)}');
`)
const fid = (await db.query(`select id, code from families limit 1`)).rows[0]
console.log('     family code =', fid.code)

const dup = await db.query(`select * from find_family_duplicates('29001011234567', '{}')`)
console.log(dup.rows.length === 1 ? 'OK   duplicate by national id' : 'FAIL duplicate by national id')
const dup2 = await db.query(`select * from find_family_duplicates(null, '{01000000001,01111}')`)
console.log(dup2.rows.length === 1 ? 'OK   duplicate by phone' : 'FAIL duplicate by phone')

await run('submit for approval', `select submit_family_for_approval('${fid.id}', 'أرملة ولديها ٣ أيتام')`)
const req = (await db.query(`select id, required_votes from approval_requests`)).rows[0]
console.log('     required votes =', req.required_votes)

for (const [n, v] of [[2, 'approve'], [3, 'approve']]) {
  await as(n)
  await run(`vote ${n}`, `insert into approvals (request_id, member_id, vote) values ('${req.id}', '${U(n)}', '${v}')`)
}
let st = (await db.query(`select status from families where id = '${fid.id}'`)).rows[0].status
console.log(st === 'pending_approval' ? 'OK   still pending after 2/3' : `FAIL status ${st}`)
await as(4)
await run('vote 4', `insert into approvals (request_id, member_id, vote) values ('${req.id}', '${U(4)}', 'approve')`)
st = (await db.query(`select status, next_review_at from families where id = '${fid.id}'`)).rows[0]
console.log(st.status === 'approved' ? `OK   approved after 3/3, review on ${st.next_review_at.toISOString().slice(0,10)}` : `FAIL status ${st.status}`)

await run('percent quorum', `update settings set value='{"mode":"percent","normal":50,"urgent":34}' where key='quorum'`)
const pv = (await db.query(`select required_votes(false) n, required_votes(true) u`)).rows[0]
console.log(pv.n === 2 && pv.u === 2 ? 'OK   percent quorum (3 members: 50%→2, 34%→2)' : `FAIL ${JSON.stringify(pv)}`)

const audit = (await db.query(`select count(*)::int n from audit_log`)).rows[0].n
console.log(audit > 0 ? `OK   audit log rows = ${audit}` : 'FAIL audit empty')

try { await db.exec(`delete from approvals`); console.log('FAIL delete allowed') }
catch { console.log('OK   hard delete blocked on approvals') }

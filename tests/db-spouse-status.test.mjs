// حالة الزوج + نوع الفرد + ترتيب المولود + الترقية على قاعدة فيها بيانات
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'

const root = process.argv[2] ?? process.cwd()
const PRE = `
  create schema extensions; create extension pgcrypto with schema extensions;
  create role authenticated; create role anon;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}', encrypted_password text, updated_at timestamptz);
  create table auth._uid (v uuid);
  create function auth.uid() returns uuid language sql stable as $$ select v from auth._uid limit 1 $$;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;`
const fresh = async () => { const d = new PGlite({ extensions: { pg_trgm, pgcrypto } }); await d.exec(PRE); return d }

let bad = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) bad++ }
const refuse = async (db, m, sql) => { try { await db.query(sql); ok(false, `${m} — اتنفّذ`) } catch { ok(true, m) } }

console.log('\n— الترقية على قاعدة فيها بيانات')
const up = await fresh()
const all = fs.readdirSync(`${root}/supabase/migrations`).filter((f) => f.endsWith('.sql')).sort()
const last = all.find((f) => f.startsWith('0028'))
ok(!!last, 'migration 0028 exists')
for (const f of all.filter((x) => x < last)) await up.exec(fs.readFileSync(`${root}/supabase/migrations/${f}`, 'utf8'))
await up.exec(`insert into families (head_name) values ('أرملة قديمة');
  insert into family_members (family_id, name, relation, is_orphan)
    select id, x.n, x.r, true from families, (values ('إسراء', 'ابنة'), ('محمود', 'ابن'), ('جدة الأسرة', 'جدة'), ('قريب', 'آخر')) as x(n, r)
    where head_name = 'أرملة قديمة';`)
const auditCount = async (t) => (await up.query(`select count(*)::int n from audit_log where table_name = '${t}'`)).rows[0].n
const [aF, aM] = [await auditCount('families'), await auditCount('family_members')]
const scoreBefore = (await up.query(`select need_score s from families where head_name = 'أرملة قديمة'`)).rows[0].s
await up.exec(fs.readFileSync(`${root}/supabase/migrations/${last}`, 'utf8'))
const g = Object.fromEntries((await up.query(`select name, gender from family_members`)).rows.map((r) => [r.name, r.gender]))
ok(g['إسراء'] === 'female' && g['محمود'] === 'male' && g['جدة الأسرة'] === 'female', 'gender is back-filled from the relation')
ok(g['قريب'] === null, 'a neutral relation stays undecided')
ok((await up.query(`select need_score s from families where head_name = 'أرملة قديمة'`)).rows[0].s === scoreBefore, 'need score is untouched')
ok((await auditCount('families')) === aF && (await auditCount('family_members')) === aM, 'the back-fill leaves no fake edits in the audit log')
ok((await up.query(`select count(*)::int n from pg_trigger where tgname in ('families_audit', 'family_members_audit') and tgenabled = 'O'`)).rows[0].n === 2,
  'the audit triggers are enabled again')

console.log('\n— القيود')
const db = await fresh()
await db.exec(fs.readFileSync(`${root}/supabase/setup.sql`, 'utf8'))
for (const st of ['present', 'deceased', 'divorced', 'absent', null]) {
  try { await db.query(`insert into families (head_name, spouse_name, spouse_status) values ('s', 'z', ${st ? `'${st}'` : 'null'})`); ok(true, `spouse_status ${st} accepted`) }
  catch { ok(false, `spouse_status ${st} refused`) }
}
await refuse(db, 'unknown spouse_status is refused', `insert into families (head_name, spouse_status) values ('x', 'dead')`)
const id = (await db.query(`insert into families (head_name, spouse_name, spouse_status) values ('هدى', 'علي', 'deceased') returning id`)).rows[0].id
ok((await db.query(`select spouse_status s from families where id = '${id}'`)).rows[0].s === 'deceased', 'a widow with a deceased husband is stored')
await db.exec(`insert into family_members (family_id, name, relation, gender, birth_order, is_orphan) values
  ('${id}', 'سلمى', 'ابنة', 'female', 2, true), ('${id}', 'عمر', 'ابن', 'male', 1, true)`)
const ord = (await db.query(`select name from family_members where family_id = '${id}' order by birth_order`)).rows.map((r) => r.name)
ok(ord.join() === 'عمر,سلمى', 'children can be ordered by birth order')
await refuse(db, 'unknown gender is refused', `insert into family_members (family_id, name, relation, gender) values ('${id}', 'q', 'ابن', 'x')`)
await refuse(db, 'birth order 0 is refused', `insert into family_members (family_id, name, relation, birth_order) values ('${id}', 'q', 'ابن', 0)`)
await refuse(db, 'birth order 31 is refused', `insert into family_members (family_id, name, relation, birth_order) values ('${id}', 'q', 'ابن', 31)`)
ok((await db.query(`select count(*)::int n from family_members where family_id = '${id}' and gender is null`)).rows[0].n === 0, 'new members keep what was saved')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

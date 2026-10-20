// تنزيل المستندات المجمّع: كل واحد بياخد اللي مسموحله بس، والتنزيل بيتسجّل، ومفيش حاجة بتتغيّر.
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
await db.exec(`grant usage on schema public, auth, storage to authenticated, anon;
  grant all on all tables in schema public to authenticated, anon;
  grant all on all sequences in schema public to authenticated, anon;
  grant all on auth._uid to authenticated, anon;
  grant select on storage.objects to authenticated, anon;
  revoke all on fund_balances from anon;
  revoke execute on all functions in schema public from public, anon;
  grant execute on function needs_setup() to anon;`)

let bad = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) bad++ }
const q = async (s) => (await db.query(s)).rows
const rootQ = async (s) => { await db.exec('reset role'); return q(s) }
const refuse = async (m, sql) => {
  try { await db.query(sql); ok(false, `${m} — اتنفّذ`) } catch { ok(true, m) }
}
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }

// 1 مدير · 2 مشرف (كل المناطق) · 3 موزّع
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('sup','مشرف','[{"role":"supervisor"}]'),
   ('dist','موزّع','[{"role":"distributor"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','sup@athar.local','{"username":"sup"}'),
   ('${U(3)}','dist@athar.local','{"username":"dist"}');`)

const [fam] = await rootQ(`insert into families (head_name, phones, area_id) values ('حالة تجربة', '{}', (select id from areas limit 1)) returning id`)
await db.exec(`reset role; insert into documents (owner_type, owner_id, kind, storage_path, is_sensitive, file_name) values
  ('family', '${fam.id}', 'national_id', 'families/${fam.id}/a.webp', true,  'بطاقة'),
  ('family', '${fam.id}', 'rent_contract', 'families/${fam.id}/b.webp', false, 'عقد'),
  ('family', '${fam.id}', 'other', 'families/${fam.id}/c.webp', false, 'اتشال');
  update documents set deleted_at = now() where storage_path like '%/c.webp';
  insert into storage.objects (bucket_id, name) values
  ('documents', 'families/${fam.id}/a.webp'), ('documents', 'families/${fam.id}/b.webp'), ('documents', 'families/${fam.id}/c.webp');`)
const before = (await rootQ(`select (select count(*) from documents)::int d, (select count(*) from storage.objects)::int o,
  (select string_agg(storage_path || coalesce(deleted_at::text,''), ',' order by storage_path) from documents) sig`))[0]

// نفس الاستعلام اللي بيعمله التنزيل
const docsQ = `select storage_path from documents where owner_type = 'family' and owner_id = '${fam.id}' and deleted_at is null order by storage_path`
const objQ = `select name from storage.objects where bucket_id = 'documents' order by name`

console.log('\n— كل واحد بياخد اللي مسموحله')
await as(1)
ok((await q(docsQ)).length === 2, 'admin: both documents, including the sensitive one')
ok((await q(objQ)).length === 2, 'admin: can download both files — the deleted one cannot be downloaded')
await as(2)
const sup = await q(docsQ)
ok(sup.length === 1 && sup[0].storage_path.endsWith('b.webp'), 'supervisor: the sensitive document does not show up')
const supObj = await q(objQ)
ok(supObj.length === 1 && supObj[0].name.endsWith('b.webp'), 'supervisor: cannot download the sensitive file even with its path')
await as(3)
ok((await q(docsQ)).length === 0, 'distributor: no family documents')

console.log('\n— التسجيل')
await as(1)
await q(`select log_documents_export('filter:أرملة أو مطلقة', 80, 240, 2)`)
const [log] = await rootQ(`select * from audit_log where action = 'export' order by id desc limit 1`)
ok(log && log.table_name === 'documents' && log.user_id === U(1), 'the download is recorded under the admin name')
ok(log?.new?.files === 240 && log?.new?.failed === 2 && log?.new?.families === 80 && log?.new?.scope === 'filter:أرملة أو مطلقة', 'with the count of cases and files')
await db.exec(`reset role; delete from auth._uid; set role authenticated;`)
await refuse('no recording without login', `select log_documents_export('x', 1, 1, 0)`)
await db.exec(`reset role; set role anon;`)
await refuse('anonymous cannot call it', `select log_documents_export('x', 1, 1, 0)`)
await as(1)
await q(`select log_documents_export(repeat('x', 5000), -5, null, 0)`)
const [log2] = await rootQ(`select new from audit_log where action = 'export' order by id desc limit 1`)
ok(log2.new.scope.length === 300 && log2.new.families === 0 && log2.new.files === 0, 'odd values are trimmed and capped')

console.log('\n— مفيش حاجة اتغيّرت')
const after = (await rootQ(`select (select count(*) from documents)::int d, (select count(*) from storage.objects)::int o,
  (select string_agg(storage_path || coalesce(deleted_at::text,''), ',' order by storage_path) from documents) sig`))[0]
ok(after.d === before.d && after.o === before.o && after.sig === before.sig, 'documents and files exactly as they were')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

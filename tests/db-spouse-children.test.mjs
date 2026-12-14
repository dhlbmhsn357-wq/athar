// بيانات الزوج + الرقم القومي للأفراد + البحث فيهم + الترقية على قاعدة فيها بيانات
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

// ---------- 1) ترقية قاعدة فيها بيانات (زي الإنتاج) ----------
console.log('\n— الترقية على قاعدة فيها بيانات')
const up = await fresh()
const all = fs.readdirSync(`${root}/supabase/migrations`).filter((f) => f.endsWith('.sql')).sort()
const last = all.find((f) => f.startsWith('0027'))
const files = all.filter((f) => f < last)
ok(!!last, 'migration 0027 exists')
for (const f of files) await up.exec(fs.readFileSync(`${root}/supabase/migrations/${f}`, 'utf8'))
await up.exec(`insert into families (head_name) values ('أرملة قديمة'), ('أسرة من غير أفراد');
  insert into family_members (family_id, name, relation, is_orphan)
    select id, 'إسراء محمود', 'ابنة', true from families where head_name = 'أرملة قديمة';`)
const auditBefore = (await up.query(`select count(*)::int n from audit_log where table_name = 'families'`)).rows[0].n
const scoreBefore = (await up.query(`select need_score s from families where head_name = 'أرملة قديمة'`)).rows[0].s
await up.exec(fs.readFileSync(`${root}/supabase/migrations/${last}`, 'utf8'))
const old = (await up.query(`select search_kids k, need_score s from families where head_name = 'أرملة قديمة'`)).rows[0]
ok(old.k.includes((await up.query(`select ar_norm('إسراء محمود') n`)).rows[0].n), 'existing children become searchable right after the upgrade')
ok(old.s === scoreBefore, 'need score is untouched')
ok((await up.query(`select count(*)::int n from audit_log where table_name = 'families'`)).rows[0].n === auditBefore,
  'the back-fill leaves no fake edits in the audit log')
ok((await up.query(`select search_kids k from families where head_name = 'أسرة من غير أفراد'`)).rows[0].k === '', 'a family without members gets an empty search text')

// ---------- 2) السلوك على القاعدة الكاملة ----------
console.log('\n— الزوج والأفراد والبحث')
const db = await fresh()
await db.exec(fs.readFileSync(`${root}/supabase/setup.sql`, 'utf8'))
const one = async (s) => (await db.query(s)).rows[0]
const [fam] = (await db.query(`insert into families (head_name, spouse_name, spouse_national_id)
  values ('منى سعيد إبراهيم', 'أحمد عبد الله', '29001011234567') returning id`)).rows
const id = fam.id
ok((await one(`select search_name like '%' || ar_norm('منى سعيد') || '%' and search_name like '%' || ar_norm('أحمد عبد الله') || '%' as m from families where id = '${id}'`)).m,
  'searching the husband name finds the family (hamza-insensitive)')

await db.exec(`insert into family_members (family_id, name, relation, national_id, education) values
  ('${id}', 'يوسف أحمد', 'ابن', '31001011234561', 'الصف الرابع الابتدائي'),
  ('${id}', 'ليلى أحمد', 'ابنة', '31201011234562', 'الصف الأول الإعدادي')`)
let k = (await one(`select search_kids k from families where id = '${id}'`)).k
ok(k.includes('يوسف احمد') && k.includes('احمد') && k.includes('31001011234561'), 'children names and national ids are searchable')
ok((await one(`select count(*)::int n from families where search_kids like '%31201011234562%'`)).n === 1, 'search by a child national id finds exactly that family')

await db.exec(`update family_members set name = 'سلمى أحمد' where name = 'ليلى أحمد'`)
k = (await one(`select search_kids k from families where id = '${id}'`)).k
ok(k.includes((await db.query(`select ar_norm('سلمى أحمد') n`)).rows[0].n) && !k.includes((await db.query(`select ar_norm('ليلى') n`)).rows[0].n), 'renaming a child updates the search text')

await db.exec(`update family_members set deleted_at = now() where name = 'يوسف أحمد'`)
k = (await one(`select search_kids k from families where id = '${id}'`)).k
ok(!k.includes('يوسف') && !k.includes('31001011234561'), 'a removed child no longer matches')

ok((await one(`select count(*)::int n from families f where exists (select 1 from family_members m where m.family_id = f.id
    and m.relation = 'ابنة' and m.deleted_at is null)`)).n === 1, 'the girls filter finds the family')
ok((await one(`select count(*)::int n from families f where exists (select 1 from family_members m where m.family_id = f.id
    and m.relation = 'ابن' and m.deleted_at is null)`)).n === 0, 'the boys filter does not (the only boy was removed)')

console.log('\n— الأرقام القومية')
await refuse(db, 'a member national id must be 14 digits', `insert into family_members (family_id, name, relation, national_id) values ('${id}', 'س', 'ابن', '123')`)
await refuse(db, 'a spouse national id must be 14 digits', `update families set spouse_national_id = '12ab' where id = '${id}'`)
await db.exec(`insert into family_members (family_id, name, relation) values ('${id}', 'من غير رقم', 'ابن')`)
ok(true, 'a member without a national id is fine')
await db.exec(`update families set spouse_name = null, spouse_national_id = null where id = '${id}'`)
ok(true, 'the spouse can be cleared')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

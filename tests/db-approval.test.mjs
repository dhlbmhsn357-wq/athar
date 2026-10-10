// طريقة الاعتماد: تصويت اللجنة أو قرار المدير المباشر.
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
const refuse = async (m, sql) => { try { await db.query(sql); ok(false, `${m} — اتنفّذ`) } catch { ok(true, m) } }
const U = (n) => `00000000-0000-0000-0000-00000000000${n}`
const as = async (n) => { await db.exec(`reset role; delete from auth._uid; insert into auth._uid values ('${U(n)}'); set role authenticated;`) }
const mode = async (m) => { await db.exec(`reset role; update settings set value = '"${m}"' where key = 'approval_mode'`) }

// 1 مدير · 2 مشرف · 3 عضو لجنة
await db.exec(`reset role; insert into auth.users (id, email, raw_user_meta_data)
  values ('${U(1)}','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
await db.exec(`insert into member_invites (username, full_name, roles) values
   ('sup','مشرف','[{"role":"supervisor"}]'),
   ('c1','عضو لجنة','[{"role":"committee"}]');
  insert into auth.users (id, email, raw_user_meta_data) values
   ('${U(2)}','sup@athar.local','{"username":"sup"}'),
   ('${U(3)}','c1@athar.local','{"username":"c1"}');`)

console.log('\n— الافتراضي: تصويت اللجنة')
ok((await rootOne(`select approval_mode() m`)).m === 'committee', 'the default stays committee voting — nothing changes for anyone who had it')
await as(1)
await db.exec(`insert into families (head_name, created_by) values ('أسرة ١','${U(1)}')`)
const f1 = await rootOne(`select id from families limit 1`)
await as(1)
await refuse('a direct decision is refused while the mode is committee',
  `select decide_family('${f1.id}', true, 'محتاجة فعلًا')`)
await allow('and the case still goes to the committee',
  `select submit_family_for_approval('${f1.id}', 'بحث ميداني تمام', false)`)
ok((await rootOne(`select status from families where id = '${f1.id}'`)).status === 'pending_approval',
   'the case is waiting for the committee')

console.log('\n— القرار المباشر')
await mode('direct')
await as(2)
await refuse('a supervisor cannot decide directly', `select decide_family('${f1.id}', true, 'تمام')`)
await as(1)
await refuse('a decision with no reason is refused', `select decide_family('${f1.id}', true, '   ')`)
await allow('the admin approves the case himself', `select decide_family('${f1.id}', true, 'الحالة واضحة والبحث مكتمل')`)

const fam = await rootOne(`select status, status_note, next_review_at from families where id = '${f1.id}'`)
ok(fam.status === 'approved', 'the case is approved with no votes at all')
ok(fam.status_note.includes('اعتمدها المدير') && fam.status_note.includes('البحث مكتمل'), 'the reason is written on the case')
ok(fam.next_review_at !== null, 'and the review date is set like any approval')

const req = await rootOne(`select status, required_votes, summary, decided_at from approval_requests where entity_id = '${f1.id}'`)
ok(req.status === 'approved', 'the open committee request was closed by the decision')
ok(req.decided_at !== null && req.summary.includes('اعتمدها المدير'), 'and it records who decided and why')

console.log('\n— الرفع للجنة وهي مقفولة')
await as(1)
await db.exec(`insert into families (head_name, created_by) values ('أسرة ٢','${U(1)}')`)
const f2 = await rootOne(`select id from families where head_name = 'أسرة ٢'`)
await as(1)
await refuse('submitting to the committee is refused in direct mode',
  `select submit_family_for_approval('${f2.id}', null, false)`)
await allow('a case with no request at all can be approved directly',
  `select decide_family('${f2.id}', true, 'أسرة معروفة للجمعية')`)
const r2 = await rootOne(`select status, required_votes, title from approval_requests where entity_id = '${f2.id}'`)
ok(r2 && r2.status === 'approved' && r2.required_votes === 0,
   'a decided record is written so the history stays complete')
ok(r2.title.includes('قرار مباشر'), 'and it is labelled a direct decision, not a vote')

console.log('\n— الرفض والتكرار')
await as(1)
await refuse('approving twice is refused', `select decide_family('${f2.id}', true, 'تاني')`)
await allow('but it can be reversed to rejected', `select decide_family('${f2.id}', false, 'اتضح إن ليها دخل كافي')`)
const f2b = await rootOne(`select status, next_review_at from families where id = '${f2.id}'`)
ok(f2b.status === 'rejected' && f2b.next_review_at === null, 'the rejection clears the review date')

console.log('\n— الرجوع لتصويت اللجنة')
await mode('committee')
await as(1)
await refuse('direct decisions stop working again', `select decide_family('${f2.id}', true, 'رجوع')`)
await allow('and the committee route is open again', `select submit_family_for_approval('${f2.id}', null, false)`)

console.log('\n— الإعداد نفسه')
await as(2)
// RLS بترفض الكتابة بصفر صفوف مش باستثناء، فبنقيس عدد الصفوف
let wrote = 0
try { wrote = (await db.query(`update settings set value = '"direct"' where key = 'approval_mode'`)).affectedRows } catch { wrote = 0 }
ok(!wrote, 'a supervisor cannot change the approval mode')
ok((await rootOne(`select approval_mode() m`)).m === 'committee', 'the mode is still committee')

console.log(bad ? `\n${bad} FAILED` : '\nALL PASSED')
process.exit(bad ? 1 : 0)

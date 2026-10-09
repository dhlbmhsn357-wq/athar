// البحث العربي: SQL و TypeScript لازم يطبّعوا النص بنفس الطريقة بالظبط،
// وإلا المستخدم يكتب حاجة والقاعدة تدوّر على حاجة تانية.
import { PGlite } from '@electric-sql/pglite'
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'
import { arNorm } from '../src/lib/arabic.ts'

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
`)
await db.exec(fs.readFileSync(`${root}/supabase/setup.sql`, 'utf8'))

let fails = 0
const ok = (c, m) => { console.log(c ? 'OK  ' : 'FAIL', m); if (!c) fails++ }
const q = async (s) => (await db.query(s)).rows
const one = async (s) => (await q(s))[0]

// ---------- تطابق TypeScript و SQL ----------
const SAMPLES = [
  'أحمد عبد الله خليل', 'احمد عبد الله خليل', 'إبراهيم منصور', 'ابراهيم منصور',
  'يحيى عبد الرحمن', 'يحيي عبد الرحمن', 'فاطمة الزهراء', 'فاطمه الزهراء',
  'مُحَمَّد', 'محمد', 'رائد', 'رايد', 'مؤمن', 'مومن', 'هَنَاء', 'هناء', 'هنا',
  'عـــلاء', 'علاء', 'آمال', 'امال', 'ٱلحسن', 'الحسن', 'سُعاد  السيد', 'سعاد السيد',
  '  مسافات   زيادة  ', 'Ahmed Ali', 'ahmed ali', '', '   ', 'شارع ١٥ مايو',
  'عبد الرحمن بن عوف', 'أم كلثوم', 'ام كلثوم', 'ذو الفقار', 'نورهان إسماعيل',
]
let mismatch = 0
for (const sample of SAMPLES) {
  const ts = arNorm(sample)
  const pg = (await one(`select ar_norm($$${sample}$$) v`)).v
  if (ts !== pg) { if (mismatch < 5) console.log(`   mismatch ${JSON.stringify(sample)} ts=${JSON.stringify(ts)} pg=${JSON.stringify(pg)}`); mismatch++ }
}
ok(mismatch === 0, `TypeScript and SQL normalise all ${SAMPLES.length} samples identically`)

// التطبيع بيوحّد الصيغ اللي الناس بتكتبها
const same = async (a, b) => (await one(`select ar_norm($$${a}$$) = ar_norm($$${b}$$) v`)).v
ok(await same('أحمد', 'احمد'), 'أ and ا collapse')
ok(await same('إبراهيم', 'ابراهيم'), 'إ and ا collapse')
ok(await same('آمال', 'امال'), 'آ and ا collapse')
ok(await same('يحيى', 'يحيي'), 'ى and ي collapse')
ok(await same('فاطمة', 'فاطمه'), 'ة and ه collapse')
ok(await same('مؤمن', 'مومن'), 'ؤ and و collapse')
ok(await same('رائد', 'رايد'), 'ئ and ي collapse')
ok(await same('مُحَمَّد', 'محمد'), 'tashkeel is stripped')
ok(await same('عـــلاء', 'علاء'), 'tatweel is stripped')
ok(!(await same('حسن', 'حسين')), 'different names stay different')

// ---------- البحث نفسه على بيانات حقيقية ----------
await db.exec(`insert into auth.users (id, email, raw_user_meta_data)
  values ('00000000-0000-0000-0000-000000000001','admin@athar.local','{"full_name":"المدير","username":"admin"}')`)
const area = await one(`select id from areas where parent_id is not null limit 1`)
await db.exec(`insert into families (head_name, national_id, phones, area_id, created_by) values
  ('أحمد عبد الله خليل','29001011234567','{01275074987}','${area.id}','00000000-0000-0000-0000-000000000001'),
  ('إبراهيم منصور سيد', null, '{01012345678,0233334444}','${area.id}','00000000-0000-0000-0000-000000000001'),
  ('يحيى عبد الرحمن', null, '{01555556666}','${area.id}','00000000-0000-0000-0000-000000000001'),
  ('فاطمة السيد حسن', null, '{}','${area.id}','00000000-0000-0000-0000-000000000001')`)

const search = async (typed) => {
  const norm = arNorm(typed)
  const digits = typed.replace(/\D/g, '')
  const parts = []
  if (norm) parts.push(`search_name like '%${norm}%'`)
  if (digits.length >= 3) parts.push(`national_id like '%${digits}%'`, `search_phones like '%${digits}%'`)
  if (!parts.length) return []
  return (await q(`select head_name from families where ${parts.join(' or ')}`)).map((r) => r.head_name)
}
const finds = async (typed, expected) => {
  const r = await search(typed)
  ok(r.includes(expected), `searching "${typed}" finds "${expected}"${r.includes(expected) ? '' : ` (got ${JSON.stringify(r)})`}`)
}
await finds('احمد', 'أحمد عبد الله خليل')
await finds('أحمد', 'أحمد عبد الله خليل')
await finds('عبد الله', 'أحمد عبد الله خليل')
await finds('ابراهيم', 'إبراهيم منصور سيد')
await finds('يحيي', 'يحيى عبد الرحمن')
await finds('فاطمه', 'فاطمة السيد حسن')
await finds('فاطمة', 'فاطمة السيد حسن')
await finds('4987', 'أحمد عبد الله خليل')          // آخر أرقام التليفون
await finds('01275074987', 'أحمد عبد الله خليل')
await finds('0233334444', 'إبراهيم منصور سيد')      // تليفون أرضي، رقم تاني في نفس الأسرة
await finds('1234567', 'أحمد عبد الله خليل')        // جزء من الرقم القومي
ok((await search('حسين')).length === 0, 'an unrelated search returns nothing')

// العمود المتولد بيتحدّث لوحده مع أي تعديل
await db.exec(`update families set head_name = 'أمينة فؤاد' where head_name = 'فاطمة السيد حسن'`)
await finds('امينه فواد', 'أمينة فؤاد')
await db.exec(`update families set phones = '{01099998888}' where head_name = 'أمينة فؤاد'`)
await finds('9888', 'أمينة فؤاد')

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED')
process.exit(fails ? 1 : 0)

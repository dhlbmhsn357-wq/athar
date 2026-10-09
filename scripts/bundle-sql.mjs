// يجمع ملفات قاعدة البيانات في ملف واحد supabase/setup.sql
// عشان تلصقه في Supabase SQL Editor مرة واحدة.
import fs from 'node:fs'

const parts = [
  'supabase/migrations/0001_schema.sql',
  'supabase/migrations/0002_security.sql',
  'supabase/migrations/0003_rpc.sql',
  'supabase/seed.sql',
]
const header = `-- ============================================================
-- أثر — ملف التجهيز الكامل لقاعدة البيانات
-- الصقه كله في Supabase → SQL Editor → Run (مرة واحدة على مشروع جديد)
-- الملف ده متولّد من supabase/migrations و seed.sql — عدّل هناك وشغّل npm run db:bundle
-- ============================================================
`
const body = parts.map((p) => `\n-- >>>>>>>>>> ${p}\n${fs.readFileSync(p, 'utf8')}`).join('\n')
fs.writeFileSync('supabase/setup.sql', header + body)
console.log('supabase/setup.sql written')

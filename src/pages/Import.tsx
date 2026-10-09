import clsx from 'clsx'
import { CheckCircle2, Download, FileSpreadsheet } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Check, Field, PageHeader, Panel } from '../components/ui'
import { repo } from '../lib/db'
import { date } from '../lib/labels'
import { useApp, userName } from '../lib/store'
import type { ImportResult, ImportRow } from '../lib/types'
import { useAction, useAsync } from '../lib/useAsync'

type Key = keyof Omit<ImportRow, 'phones' | 'category_names'> | 'phones' | 'categories'
const FIELDS: { key: Key; label: string; required?: boolean; guess: RegExp }[] = [
  { key: 'head_name', label: 'اسم رب/ربة الأسرة', required: true, guess: /اسم|الاسم/ },
  { key: 'national_id', label: 'الرقم القومي', guess: /قومي|بطاقة/ },
  { key: 'phones', label: 'التليفون', guess: /تليفون|تلفون|موبايل|هاتف|محمول/ },
  { key: 'address', label: 'العنوان', guess: /عنوان/ },
  { key: 'area_name', label: 'المنطقة', guess: /منطقة|الحي|حي|المنطقه/ },
  { key: 'members_count', label: 'عدد الأفراد', guess: /أفراد|افراد|عدد/ },
  { key: 'monthly_income', label: 'الدخل الشهري', guess: /دخل/ },
  { key: 'categories', label: 'التصنيف', guess: /تصنيف|الفئة|نوع الحالة|النوع/ },
  { key: 'notes', label: 'ملاحظات', guess: /ملاحظ/ },
]

const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
function normPhone(p: string) {
  let d = latin(p).replace(/\D/g, '')
  if (d.startsWith('20') && d.length === 12) d = d.slice(2)
  if (d.length === 10 && d.startsWith('1')) d = `0${d}` // Excel بيشيل الصفر اللي على الشمال
  return d
}

const embedded = (() => { try { return window.self !== window.top } catch { return true } })()

export default function ImportPage() {
  const { areas, categories, refreshRefs } = useApp()
  const { busy, act } = useAction()
  const batches = useAsync(() => repo.listImportBatches(), [])
  const [fileName, setFileName] = useState('')
  const [headers, setHeaders] = useState<string[]>([])
  const [raw, setRaw] = useState<Record<string, unknown>[]>([])
  const [map, setMap] = useState<Partial<Record<Key, string>>>({})
  const [skip, setSkip] = useState(true)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [readErr, setReadErr] = useState('')

  const onFile = async (file: File) => {
    setReadErr(''); setResult(null)
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.read(await file.arrayBuffer())
      const sheet = wb.Sheets[wb.SheetNames[0]]
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false })
      if (!rows.length) throw new Error('الشيت الأول فاضي')
      const hs = Object.keys(rows[0])
      setFileName(file.name); setRaw(rows); setHeaders(hs)
      const guess: Partial<Record<Key, string>> = {}
      FIELDS.forEach((f) => { const h = hs.find((x) => f.guess.test(x) && !Object.values(guess).includes(x)); if (h) guess[f.key] = h })
      setMap(guess)
    } catch (e) {
      setReadErr(`مقدرناش نقرا الملف: ${e instanceof Error ? e.message : e}`)
    }
  }

  const rows: ImportRow[] = useMemo(() => raw.map((r) => {
    const get = (k: Key) => (map[k] ? String(r[map[k]!] ?? '').trim() : '')
    const nid = latin(get('national_id')).replace(/\D/g, '')
    return {
      head_name: get('head_name'),
      national_id: nid || null,
      phones: get('phones').split(/[/,،\-\s]+/).map(normPhone).filter((p) => p.length >= 10),
      address: get('address') || null,
      area_name: get('area_name') || null,
      members_count: Number(latin(get('members_count')).replace(/\D/g, '')) || 1,
      monthly_income: Number(latin(get('monthly_income')).replace(/[^\d.]/g, '')) || 0,
      category_names: get('categories').split(/[،,+/]/).map((s) => s.trim()).filter(Boolean),
      notes: get('notes') || null,
    }
  }), [raw, map])

  // فحص قبل الحفظ: الناقص، الرقم القومي الغلط، المكرر داخل الملف، المناطق والتصنيفات اللي مش معروفة
  const check = useMemo(() => {
    const seen = new Map<string, number>()
    const issues: { row: number; text: string; level: 'bad' | 'warn' }[] = []
    const unknownAreas = new Set<string>()
    const unknownCats = new Set<string>()
    rows.forEach((r, i) => {
      const n = i + 2
      if (!r.head_name) issues.push({ row: n, text: 'الاسم فاضي — هيتشال', level: 'bad' })
      if (r.national_id && r.national_id.length !== 14) issues.push({ row: n, text: `الرقم القومي ${r.national_id.length} رقم بدل ١٤`, level: 'warn' })
      if (r.national_id) {
        if (seen.has(r.national_id)) issues.push({ row: n, text: `نفس الرقم القومي في صف ${seen.get(r.national_id)!.toLocaleString('ar-EG')}`, level: 'bad' })
        else seen.set(r.national_id, n)
      }
      if (r.area_name && !areas.some((a) => a.name === r.area_name)) unknownAreas.add(r.area_name)
      r.category_names.forEach((c) => { if (!categories.some((x) => x.name === c || x.code === c)) unknownCats.add(c) })
    })
    return { issues, unknownAreas: [...unknownAreas], unknownCats: [...unknownCats] }
  }, [rows, areas, categories])

  const run = () => act(async () => {
    if (!map.head_name) throw new Error('حدد عمود الاسم')
    setResult(await repo.importFamilies(fileName, rows, skip))
    batches.reload(); refreshRefs()
  }, 'خلص الاستيراد')

  const template = async () => {
    const XLSX = await import('xlsx')
    const ws = XLSX.utils.aoa_to_sheet([
      ['الاسم', 'الرقم القومي', 'التليفون', 'العنوان', 'المنطقة', 'عدد الأفراد', 'الدخل الشهري', 'التصنيف', 'ملاحظات'],
      ['فاطمة محمد علي حسن', '28501011234567', '01012345678', 'شارع الجامع', areas.find((a) => a.parent_id)?.name ?? '', 4, 900, 'أرملة، أيتام', ''],
    ])
    ws['!cols'] = [30, 18, 14, 24, 14, 10, 12, 18, 24].map((w) => ({ wch: w }))
    const wb = XLSX.utils.book_new(); wb.Workbook = { Views: [{ RTL: true }] }
    XLSX.utils.book_append_sheet(wb, ws, 'الحالات')
    XLSX.writeFile(wb, 'نموذج-استيراد-الحالات.xlsx')
  }

  const reset = () => { setRaw([]); setHeaders([]); setFileName(''); setResult(null) }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="استيراد الحالات من Excel" sub="النظام بيكشف المكرر بالرقم القومي والتليفون قبل الحفظ"
        actions={!embedded && <Button onClick={template}><Download className="h-4 w-4" /> تحميل نموذج فاضي</Button>} />

      {result ? (
        <Panel>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-1 h-6 w-6 shrink-0 text-ok" />
            <div className="flex-1">
              <h2 className="text-lg font-semibold">اتضاف {result.batch.rows_imported.toLocaleString('ar-EG')} حالة من {result.batch.rows_total.toLocaleString('ar-EG')}</h2>
              <p className="mt-1 text-sm text-ink-soft">
                {result.batch.rows_duplicate > 0 && <>{result.batch.rows_duplicate.toLocaleString('ar-EG')} مكررة{skip ? ' ومش اتضافت' : ' — اللي بنفس الرقم القومي ما اتضافتش، واللي بنفس التليفون بس اتضافت'}. </>}
                {result.failed.length > 0 && <>{result.failed.length.toLocaleString('ar-EG')} صف القاعدة رفضته. </>}
                كل الحالات المستوردة حالتها "جديدة" ومحتاجة بحث ميداني.
              </p>
              {result.failed.length > 0 && (
                <details className="mt-3 text-sm" open>
                  <summary className="cursor-pointer font-medium text-bad">صفوف ما اتضافتش</summary>
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                    {result.failed.map((x) => (
                      <li key={x.row}><span className="num">صف {x.row.toLocaleString('ar-EG')}</span>: {x.name} — {x.reason}</li>
                    ))}
                  </ul>
                </details>
              )}
              {result.duplicates.length > 0 && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer font-medium">الصفوف المكررة</summary>
                  <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                    {result.duplicates.map((d) => <li key={d.row}><span className="num">صف {d.row.toLocaleString('ar-EG')}</span>: {d.name} ← موجودة: {d.existing}</li>)}
                  </ul>
                </details>
              )}
              <div className="mt-4 flex gap-2">
                <Link to="/families?status=new&sort=newest"><Button kind="primary">شوف الحالات الجديدة</Button></Link>
                <Button onClick={reset}>استيراد ملف تاني</Button>
              </div>
            </div>
          </div>
        </Panel>
      ) : !raw.length ? (
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line bg-white px-6 py-14 text-center hover:border-brand">
          <FileSpreadsheet className="h-10 w-10 text-brand" strokeWidth={1.5} />
          <span className="font-semibold">اختار ملف Excel أو CSV</span>
          <span className="text-sm text-ink-soft">الصف الأول لازم يكون أسماء الأعمدة. هنقرا أول شيت بس.</span>
          <input type="file" accept=".xlsx,.xls,.csv" className="sr-only" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          {readErr && <span className="text-sm text-bad">{readErr}</span>}
        </label>
      ) : (
        <div className="space-y-5">
          <Panel title={<>{fileName} <span className="num font-normal text-ink-soft">— {raw.length.toLocaleString('ar-EG')} صف</span></>} actions={<Button kind="ghost" onClick={reset}>ملف تاني</Button>}>
            <p className="mb-3 text-sm text-ink-soft">طابق كل بيان بالعمود بتاعه في الملف. خمّنّا اللي نقدر عليه.</p>
            <div className="grid gap-3 md:grid-cols-3">
              {FIELDS.map((f) => (
                <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`}>
                  <select className={clsx('field', f.required && !map[f.key] && 'border-bad')} value={map[f.key] ?? ''} onChange={(e) => setMap({ ...map, [f.key]: e.target.value || undefined })}>
                    <option value="">— مش موجود —</option>
                    {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </Field>
              ))}
            </div>
          </Panel>

          <Panel title="معاينة أول ٥ صفوف" pad={false}>
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-sm">
                <thead className="bg-paper text-right text-ink-soft"><tr>{['الاسم', 'الرقم القومي', 'التليفون', 'المنطقة', 'الأفراد', 'الدخل', 'التصنيف'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {rows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2">{r.head_name || <span className="text-bad">فاضي</span>}</td>
                      <td className="num px-3 py-2" dir="ltr">{r.national_id ?? '—'}</td>
                      <td className="num px-3 py-2" dir="ltr">{r.phones.join(' / ') || '—'}</td>
                      <td className="px-3 py-2">{r.area_name ?? '—'}</td>
                      <td className="num px-3 py-2">{r.members_count}</td>
                      <td className="num px-3 py-2">{r.monthly_income}</td>
                      <td className="px-3 py-2">{r.category_names.join('، ') || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          {(check.issues.length > 0 || check.unknownAreas.length > 0 || check.unknownCats.length > 0) && (
            <Panel title="ملاحظات قبل الحفظ">
              <div className="space-y-3 text-sm">
                {check.unknownAreas.length > 0 && <p className="text-gold-ink">مناطق مش متسجلة في الإعدادات (الحالات هتتسجل من غير منطقة): {check.unknownAreas.join('، ')}</p>}
                {check.unknownCats.length > 0 && <p className="text-gold-ink">تصنيفات مش معروفة (هتتجاهل): {check.unknownCats.join('، ')}</p>}
                {check.issues.length > 0 && (
                  <details>
                    <summary className="cursor-pointer">{check.issues.length.toLocaleString('ar-EG')} صف فيهم مشكلة</summary>
                    <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
                      {check.issues.map((x, i) => <li key={i} className={x.level === 'bad' ? 'text-bad' : 'text-gold-ink'}><span className="num">صف {x.row.toLocaleString('ar-EG')}</span>: {x.text}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            </Panel>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 card px-4 py-3">
            <Check checked={skip} onChange={setSkip}>تخطّى الحالات المتسجلة قبل كده (بالرقم القومي أو التليفون)</Check>
            {!skip && <p className="w-full text-xs text-gold-ink">تكرار الرقم القومي ممنوع في قاعدة البيانات، فالصفوف دي هتتخطّى برضه.</p>}
            <Button kind="primary" busy={busy} disabled={!map.head_name} onClick={run}>استيراد {rows.filter((r) => r.head_name).length.toLocaleString('ar-EG')} حالة</Button>
          </div>
        </div>
      )}

      {!!batches.data?.length && (
        <Panel title="عمليات استيراد سابقة" pad={false} className="mt-8">
          <ul className="divide-y divide-line text-sm">
            {batches.data.map((b) => (
              <li key={b.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5">
                <span>{b.file_name} <span className="text-ink-faint">· {userName(b.uploaded_by)} · {date(b.created_at)}</span></span>
                <span className="num text-ink-soft">{b.rows_imported.toLocaleString('ar-EG')} اتضافت · {b.rows_duplicate.toLocaleString('ar-EG')} مكررة</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}

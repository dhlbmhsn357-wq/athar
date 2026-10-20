/**
 * تنزيل المستندات في ملف ZIP واحد.
 *
 * قراية بس: كل ملف بيتنسخ من التخزين للجهاز — مفيش أي تعديل أو حذف أو نقل للأصل.
 * الملف بيتكتب على الجهاز وهو بيتجمع (لو المتصفح بيدعم اختيار مكان الحفظ)،
 * فمهما كبرت المستندات المتصفح مابيشيلهاش كلها في الذاكرة.
 *
 * الترتيب:  التصنيف / الكود - الاسم / نوع المستند.webp
 * وفي الآخر «فهرس المستندات.xlsx»: كل حالة وكل ملف واتنزل ولا لأ وليه.
 */
import { DOC_KINDS, date } from '../labels'
import { workbookBlob } from './excel'
import type { Category, DocumentRec, FamilyDocs } from '../types'

export interface ZipEntry { family: FamilyDocs; folder: string; doc: DocumentRec; path: string }

/** أسماء ينفع تتحفظ على ويندوز وموبايل */
export function safeName(s: string, max = 80): string {
  const clean = (s ?? '')
    // eslint-disable-next-line no-control-regex -- رموز التحكم ممنوعة في أسماء الملفات
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/[. ]+$/, '')
  return clean || 'بدون اسم'
}

const kindLabel = (k: string) => DOC_KINDS[k] ?? k

function extOf(d: DocumentRec): string {
  const m = d.storage_path.match(/\.([A-Za-z0-9]{1,8})$/) ?? d.file_name.match(/\.([A-Za-z0-9]{1,8})$/)
  return m ? `.${m[1].toLowerCase()}` : ''
}

export const NO_CATEGORY = 'بدون تصنيف'

/**
 * مكان كل ملف جوه الـZIP. الحالة اللي ليها أكتر من تصنيف بتتحط تحت أول واحد
 * بترتيب تصنيفات الجمعية — مرة واحدة بس، عشان الملفات ماتتكررش.
 * flat: لحالة واحدة — الملفات في أول الـZIP من غير فولدرات.
 */
export function planZip(fams: FamilyDocs[], categories: Category[], flat: boolean): ZipEntry[] {
  const order = new Map(categories.map((c, i) => [c.id, i]))
  const used = new Set<string>()
  const out: ZipEntry[] = []
  for (const f of fams) {
    const primary = [...f.category_ids]
      .filter((c) => order.has(c))
      .sort((a, b) => order.get(a)! - order.get(b)!)[0]
    const folder = primary ? safeName(categories[order.get(primary)!].name) : NO_CATEGORY
    const base = flat ? '' : `${folder}/${safeName(`${f.code} - ${f.head_name}`, 100)}/`
    // نفس النوع أكتر من مرة: (1) (2) بترتيب الرفع
    const perKind = new Map<string, number>()
    for (const d of f.documents) perKind.set(d.kind, (perKind.get(d.kind) ?? 0) + 1)
    const seen = new Map<string, number>()
    for (const d of f.documents) {
      const n = (seen.get(d.kind) ?? 0) + 1
      seen.set(d.kind, n)
      const stem = safeName(kindLabel(d.kind)) + (perKind.get(d.kind)! > 1 ? ` (${n})` : '')
      const ext = extOf(d)
      let path = `${base}${stem}${ext}`
      // نوع مضاف اسمه زي نوع جاهز مثلًا — مفيش ملف يغطي على التاني أبدًا
      for (let k = 2; used.has(path.toLowerCase()); k++) path = `${base}${stem} - ${k}${ext}`
      used.add(path.toLowerCase())
      out.push({ family: f, folder, doc: d, path })
    }
  }
  return out
}

// ---------- مكان الحفظ ----------
export interface Sink {
  /** disk: بيتكتب على الجهاز وهو بيتجمع. memory: بيتجمع وبعدين ينزل */
  kind: 'disk' | 'memory'
  save(res: Response): Promise<void>
}

type SavePicker = (o: object) => Promise<{ createWritable(): Promise<WritableStream> }>

/**
 * لازم تتنادى أول حاجة في الضغطة نفسها (المتصفح بيطلب ده لنافذة الحفظ).
 * null = المستخدم قفل نافذة الحفظ.
 */
export async function openSink(fileName: string): Promise<Sink | null> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: fileName,
        types: [{ description: 'ملف ZIP', accept: { 'application/zip': ['.zip'] } }],
      })
      const w = await handle.createWritable()
      // لو التجميع وقف أو اتلغى، pipeTo بيلغي الكتابة والملف مابيتحفظش نص
      return { kind: 'disk', save: (res) => res.body!.pipeTo(w) }
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null
      // المتصفح رافض (إعدادات أو صلاحيات) — ننزل بالطريقة العادية
    }
  }
  return {
    kind: 'memory',
    async save(res) {
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    },
  }
}

// ---------- التجميع ----------
export interface ZipProgress { done: number; total: number; failed: number; bytes: number }
export interface ZipResult extends ZipProgress { families: number }

const INDEX_NAME = 'فهرس المستندات.xlsx'
const PARALLEL = 4

/**
 * بيجيب الملفات ٤ مع بعض بالترتيب، وكل ملف بيتحاول مرتين.
 * ملف فشل مابيوقفش الباقي — بيتكتب في الفهرس بالسبب.
 */
export async function buildDocsZip(o: {
  fams: FamilyDocs[]
  categories: Category[]
  flat: boolean
  title: string
  by: string
  sink: Sink
  fetchBlob: (d: DocumentRec) => Promise<Blob>
  signal: AbortSignal
  onProgress: (p: ZipProgress) => void
}): Promise<ZipResult> {
  const { downloadZip } = await import('client-zip')
  const entries = planZip(o.fams, o.categories, o.flat)
  const status = new Map<string, string>()   // doc.id → «تم» أو السبب
  const p: ZipProgress = { done: 0, total: entries.length, failed: 0, bytes: 0 }
  o.onProgress({ ...p })

  const abortError = () => new DOMException('اتلغى التنزيل', 'AbortError')
  type Got = { e: ZipEntry; blob?: Blob; error?: string }
  const fetchOne = async (e: ZipEntry): Promise<Got> => {
    for (let attempt = 1; ; attempt++) {
      if (o.signal.aborted) return { e, error: 'اتلغى' }
      try {
        return { e, blob: await o.fetchBlob(e.doc) }
      } catch (err) {
        const msg = (err as Error).message || 'التحميل فشل'
        // الملف مش موجود أصلًا — مفيش فايدة من إعادة المحاولة
        if (attempt >= 2 || /مش موجود|not found/i.test(msg)) return { e, error: msg }
        await new Promise((r) => setTimeout(r, 800))
      }
    }
  }

  async function* files() {
    const queue: Promise<Got>[] = []
    let next = 0
    const refill = () => { while (next < entries.length && queue.length < PARALLEL) queue.push(fetchOne(entries[next++])) }
    refill()
    while (queue.length) {
      const got = await queue.shift()!
      if (o.signal.aborted) throw abortError()
      refill()
      if (got.blob) {
        status.set(got.e.doc.id, 'تم')
        p.bytes += got.blob.size
        yield { name: got.e.path, input: got.blob, lastModified: new Date(got.e.doc.created_at) }
      } else {
        status.set(got.e.doc.id, `ماتنزلش: ${got.error}`)
        p.failed++
      }
      p.done++
      o.onProgress({ ...p })
    }
    yield { name: INDEX_NAME, input: await indexSheet(), lastModified: new Date() }
  }

  async function indexSheet(): Promise<Blob> {
    const byDoc = new Map(entries.map((e) => [e.doc.id, e]))
    const rows: Record<string, unknown>[] = []
    for (const f of o.fams) {
      if (!f.documents.length) {
        rows.push({ code: f.code, name: f.head_name, folder: '—', kind: '—', path: '—', original: '—', at: '—', result: 'مفيش مستندات مرفوعة' })
        continue
      }
      for (const d of f.documents) {
        const e = byDoc.get(d.id)!
        rows.push({
          code: f.code, name: f.head_name, folder: o.flat ? '—' : e.folder, kind: kindLabel(d.kind),
          path: e.path, original: d.file_name, at: date(d.created_at), result: status.get(d.id) ?? '—',
        })
      }
    }
    return workbookBlob([{
      name: 'الفهرس',
      title: o.title,
      subtitle: `نزّله ${o.by} — ${new Date().toLocaleString('ar-EG')}`,
      summary: [
        ['عدد الحالات', o.fams.length],
        ['حالات من غير مستندات', o.fams.filter((f) => !f.documents.length).length],
        ['الملفات اللي نزلت', p.done - p.failed],
        ['الملفات اللي ماتنزلتش', p.failed],
      ],
      sections: [{
        heading: 'المستندات',
        columns: [
          { header: 'الكود', key: 'code', width: 12 },
          { header: 'رب/ربة الأسرة', key: 'name', width: 26 },
          { header: 'التصنيف (الفولدر)', key: 'folder', width: 18 },
          { header: 'نوع المستند', key: 'kind', width: 18 },
          { header: 'مكانه في الـZIP', key: 'path', width: 50 },
          { header: 'الاسم الأصلي', key: 'original', width: 28 },
          { header: 'تاريخ الرفع', key: 'at', width: 14 },
          { header: 'النتيجة', key: 'result', width: 30 },
        ],
        rows,
      }],
    }])
  }

  await o.sink.save(downloadZip(files()))
  if (o.signal.aborted) throw abortError()
  return { ...p, families: o.fams.length }
}

/** اسم ملف الـZIP */
export const zipName = (label: string) => `${safeName(label, 120)}.zip`

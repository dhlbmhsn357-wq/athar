import { CheckCircle2, Download, Lock, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { repo } from '../lib/db'
import { buildDocsZip, openSink, zipName, type ZipProgress, type ZipResult } from '../lib/export/docsZip'
import { fileSize } from '../lib/image'
import { can } from '../lib/permissions'
import { useApp } from '../lib/store'
import type { FamilyDocs } from '../lib/types'
import { Button, ErrorBox, Loading, Modal } from './ui'

const n = (x: number) => x.toLocaleString('ar-EG')

/**
 * نافذة تنزيل المستندات: بتعرض كام حالة وكام ملف قبل البدء،
 * وبعدين شريط تقدّم، وفي الآخر ملخص باللي نزل واللي ماتنزلش.
 * قراية بس — مفيش أي تعديل على المستندات.
 */
export default function DocsDownload({ open, onClose, title, label, scope, flat, load }: {
  open: boolean
  onClose: () => void
  /** عنوان النافذة */
  title: string
  /** اسم ملف الـZIP (بيتزوّد عليه التاريخ) وعنوان الفهرس */
  label: string
  /** وصف للتسجيل في سجل التدقيق */
  scope: string
  /** حالة واحدة: الملفات في أول الـZIP من غير فولدرات */
  flat?: boolean
  load: () => Promise<FamilyDocs[]>
}) {
  const { user, categories, notify } = useApp()
  const [fams, setFams] = useState<FamilyDocs[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [progress, setProgress] = useState<ZipProgress | null>(null)
  const [result, setResult] = useState<(ZipResult & { disk: boolean }) | null>(null)
  const [error, setError] = useState<string | null>(null)
  const ctrl = useRef<AbortController | null>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  const running = !!progress && !result && !error

  const fetchMeta = () => {
    setFams(null); setLoadError(null)
    loadRef.current().then(setFams, (e: Error) => setLoadError(e.message))
  }
  useEffect(() => {
    if (!open) return
    setProgress(null); setResult(null); setError(null)
    fetchMeta()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // قفل الصفحة في النص بيبوّظ الملف — نسأل الأول
  useEffect(() => {
    if (!running) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [running])

  const files = fams?.reduce((t, f) => t + f.documents.length, 0) ?? 0
  const sized = fams?.flatMap((f) => f.documents).filter((d) => d.size_bytes) ?? []
  const bytes = sized.reduce((t, d) => t + (d.size_bytes ?? 0), 0)
  const empty = fams?.filter((f) => !f.documents.length).length ?? 0

  const start = async () => {
    if (!fams) return
    // نافذة الحفظ لازم تتفتح في الضغطة نفسها، قبل أي حاجة تانية
    const sink = await openSink(zipName(`${label} - ${new Date().toLocaleDateString('en-CA')}`))
    if (!sink) return
    const c = new AbortController()
    ctrl.current = c
    setError(null)
    setProgress({ done: 0, total: files, failed: 0, bytes: 0 })
    try {
      const r = await buildDocsZip({
        fams, categories, flat: !!flat, title: label, by: user?.full_name ?? '',
        sink, signal: c.signal, onProgress: setProgress,
        fetchBlob: (d) => repo.documentBlob(d),
      })
      setResult({ ...r, disk: sink.kind === 'disk' })
      // التسجيل مايوقفش التنزيل لو فشل
      repo.logDocumentsExport({ scope, families: r.families, files: r.done - r.failed, failed: r.failed })
        .catch((e) => console.warn('log_documents_export', e))
    } catch (e) {
      if (c.signal.aborted) { setProgress(null); notify('اتلغى التنزيل'); return }
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      ctrl.current = null
    }
  }

  const close = () => {
    if (running) {
      if (!confirm('التنزيل لسه شغال — توقفه؟')) return
      ctrl.current?.abort()
    }
    onClose()
  }

  const pct = progress && progress.total ? Math.round((progress.done / progress.total) * 100) : 0

  return (
    <Modal open={open} onClose={close} title={title}
      footer={
        result ? <Button kind="primary" onClick={onClose}>تمام</Button>
          : running ? <Button kind="danger" onClick={close}>إلغاء التنزيل</Button>
            : <>
                <Button kind="primary" disabled={!fams || !files} onClick={start}>
                  <Download className="h-4 w-4" /> {error ? 'حاول تاني' : 'نزّل'}
                </Button>
                <Button kind="ghost" onClick={onClose}>رجوع</Button>
              </>
      }>
      <div className="space-y-4 text-sm">
        {loadError && <ErrorBox text={loadError} retry={fetchMeta} />}
        {!fams && !loadError && <Loading rows={2} />}

        {fams && !progress && !error && (
          <>
            <div className="grid grid-cols-3 gap-2 text-center">
              <Stat label="حالة" value={n(fams.length)} />
              <Stat label="ملف" value={n(files)} />
              <Stat label="الحجم" value={sized.length ? `${sized.length < files ? 'حوالي ' : ''}${fileSize(bytes)}` : '—'} />
            </div>
            {!files
              ? <p className="text-ink-soft">مفيش مستندات مرفوعة {fams.length === 1 ? 'للحالة دي' : 'للحالات دي'}.</p>
              : <p className="text-ink-soft">
                  هينزل ملف ZIP واحد{flat ? '' : ': فولدر لكل تصنيف، وجواه فولدر لكل حالة بالكود والاسم'}،
                  ومعاه «فهرس المستندات» Excel بكل ملف. المستندات الأصلية مش هتتلمس.
                </p>}
            {empty > 0 && files > 0 && <p className="text-xs text-ink-faint">{n(empty)} حالة من غير مستندات — مكتوبين في الفهرس.</p>}
            {!can.seeSensitive(user) && (
              <p className="flex items-center gap-1 text-xs text-bad"><Lock className="h-3 w-3" /> المستندات الحساسة مش هتنزل لأنها مش من صلاحيتك</p>
            )}
          </>
        )}

        {progress && !result && !error && (
          <div className="space-y-2" aria-live="polite">
            <div className="flex items-baseline justify-between">
              <span className="font-medium">بينزل… {n(progress.done)} من {n(progress.total)}</span>
              <span className="num text-ink-soft">{fileSize(progress.bytes)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-mist">
              <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${Math.max(2, pct)}%` }} />
            </div>
            {progress.failed > 0 && <p className="text-xs text-bad">{n(progress.failed)} ملف ماتنزلش لحد دلوقتي — هيتكتبوا في الفهرس</p>}
            <p className="text-xs text-ink-faint">سيب الصفحة مفتوحة لحد ما يخلص.</p>
          </div>
        )}

        {result && (
          <div className="space-y-2">
            <p className="flex items-center gap-2 font-medium text-ok">
              <CheckCircle2 className="h-5 w-5" />
              نزل {n(result.done - result.failed)} ملف ({fileSize(result.bytes)}) لـ {n(result.families)} حالة
            </p>
            {result.failed > 0 && (
              <p className="flex items-start gap-2 text-bad">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                {n(result.failed)} ملف ماتنزلش — مكتوبين في «فهرس المستندات» جوه الـZIP بالسبب.
              </p>
            )}
            <p className="text-ink-soft">{result.disk ? 'الملف اتحفظ في المكان اللي اخترته.' : 'الملف في التنزيلات على جهازك.'}</p>
          </div>
        )}

        {error && <ErrorBox text={`التنزيل وقف: ${error}`} />}
      </div>
    </Modal>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-paper px-2 py-3">
      <div className="num text-lg font-semibold">{value}</div>
      <div className="text-xs text-ink-faint">{label}</div>
    </div>
  )
}

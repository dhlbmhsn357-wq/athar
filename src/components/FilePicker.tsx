import clsx from 'clsx'
import { ClipboardPaste, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../lib/store'

/**
 * خانة رفع ملف: اختيار، أو لصق (Ctrl+V)، أو سحب وإفلات.
 * المستندات بتيجي غالبًا على واتساب — «نسخ الصورة» من واتساب وبعدين لصق هنا
 * بدل ما تتحمّل على الجهاز وتتختار. وبتعرض الصورة قبل الرفع عشان تتأكد إنها الصح.
 */
export default function FilePicker({ file, onFile, accept, label }: {
  file: File | null
  onFile: (f: File | null) => void
  /** زي input accept: «image/*» أو «image/*,application/pdf» */
  accept: string
  label: string
}) {
  const notify = useApp((s) => s.notify)
  const [drag, setDrag] = useState(false)
  const [url, setUrl] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const onFileRef = useRef(onFile)
  onFileRef.current = onFile

  const allowed = (f: File) => accept.split(',').some((a) => {
    const t = a.trim()
    return t.endsWith('/*') ? f.type.startsWith(t.slice(0, -1)) : f.type === t
  })

  // الصورة الملصوقة اسمها «image.png» — بنديها اسم يتفهم في قايمة المستندات
  const named = (f: File) => {
    if (f.name && f.name !== 'image.png' && f.name !== 'blob') return f
    const ext = (f.type.split('/')[1] ?? 'png').replace('jpeg', 'jpg')
    const stamp = new Date().toLocaleString('ar-EG', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }).replace(/[،,]/g, '')
    return new File([f], `صورة ملصوقة ${stamp}.${ext}`, { type: f.type })
  }

  const take = (files: FileList | File[] | null | undefined) => {
    const f = Array.from(files ?? []).find(allowed)
    if (!f) {
      if (files && Array.from(files).length) notify('نوع الملف ده مش مسموح هنا', 'bad')
      return false
    }
    onFileRef.current(named(f))
    return true
  }

  // اللصق في أي حتة في الصفحة طول ما الخانة ظاهرة — والنص العادي في الخانات بيعدّي زي ما هو
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData?.files
      if (!files?.length) return
      if (take(files)) { e.preventDefault(); notify('اتلصقت الصورة — اضغط رفع') }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accept])

  // معاينة
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setUrl(null); return }
    const u = URL.createObjectURL(file)
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [file])

  // زرار اللصق: للتليفون أو لو الكيبورد مش في المتناول
  const pasteButton = async () => {
    try {
      const items = await navigator.clipboard.read()
      for (const it of items) {
        const type = it.types.find((t) => t.startsWith('image/') || t === 'application/pdf')
        if (type) {
          const blob = await it.getType(type)
          if (take([new File([blob], 'image.png', { type })])) { notify('اتلصقت الصورة — اضغط رفع'); return }
        }
      }
      notify('مفيش صورة منسوخة — انسخ الصورة الأول من واتساب', 'bad')
    } catch {
      notify('المتصفح مش سامح بقراية الحافظة — اضغط Ctrl+V بدل كده', 'bad')
    }
  }

  if (file) {
    return (
      <div className="overflow-hidden rounded-lg border border-line">
        {url
          ? <img src={url} alt="" className="max-h-56 w-full bg-paper object-contain" />
          : <div className="flex items-center gap-2 bg-paper px-3 py-4 text-sm text-ink-soft"><Upload className="h-4 w-4" /> ملف PDF</div>}
        <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs">
          <span className="min-w-0 truncate text-ink-soft">{file.name}</span>
          <button type="button" onClick={() => onFile(null)}
            className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-ink-soft hover:bg-mist hover:text-bad">
            <X className="h-3.5 w-3.5" /> شيلها
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <label
        onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); take(e.dataTransfer.files) }}
        className={clsx('flex cursor-pointer flex-col items-center gap-1 rounded-lg border-2 border-dashed px-3 py-5 text-center text-sm transition-colors',
          drag ? 'border-brand bg-brand-tint text-brand' : 'border-line text-ink-soft hover:border-brand')}>
        <Upload className="h-5 w-5" />
        {drag ? 'سيبها هنا' : label}
        <span className="text-[11px] text-ink-faint">أو انسخ الصورة من واتساب واعمل لصق (Ctrl+V)</span>
        <input ref={input} type="file" accept={accept} capture="environment" className="sr-only"
          onChange={(e) => { take(e.target.files); e.target.value = '' }} />
      </label>
      {'clipboard' in navigator && 'read' in navigator.clipboard && (
        <button type="button" onClick={pasteButton}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-line py-2 text-[13px] text-ink-soft transition-colors hover:bg-mist hover:text-ink">
          <ClipboardPaste className="h-4 w-4" /> لصق الصورة المنسوخة
        </button>
      )}
    </div>
  )
}

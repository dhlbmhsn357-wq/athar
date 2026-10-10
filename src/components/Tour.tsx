import clsx from 'clsx'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { markTourSeen, stepsFor, tourSeen, useTour, type TourStep } from '../lib/tour'
import { useApp } from '../lib/store'
import { Button } from './ui'

/**
 * الجولة التعريفية: طبقة فوق الشاشة كلها بتعتّم كل حاجة ما عدا العنصر
 * اللي بنشرحه (data-tour)، وبطاقة شرح بتتحط تحته أو فوقه حسب المكان
 * الفاضي. الطبقة بتمنع أي ضغط أو تمرير برّه الجولة عشان المستخدم
 * مايروحش لحتة تانية في نص الشرح.
 *
 * على التليفون البطاقة بعرض الشاشة وارتفاعها محدود بالمساحة الفاضية
 * فعلًا، وجواها بتتزحلق — فالكلام عمره ما بيختفي ورا العنصر ولا برّه الشاشة.
 */

interface Box { top: number; left: number; width: number; height: number }
const PAD = 6
const GAP = 10
const same = (a: Box | null, b: Box | null | undefined) =>
  (b !== undefined && a === b) || (!!a && !!b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height)

const isMobile = () => window.innerWidth < 768
const r1 = (n: number) => Math.round(n)

/** أول عنصر data-tour ظاهر فعلًا من الأسماء دي */
function findTarget(names: string[]): HTMLElement | null {
  for (const n of names) {
    for (const el of document.querySelectorAll<HTMLElement>(`[data-tour="${n}"]`)) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden') return el
    }
  }
  return null
}

const isFixed = (el: HTMLElement) => {
  for (let e: HTMLElement | null = el; e; e = e.parentElement) {
    const p = getComputedStyle(e).position
    if (p === 'fixed' || p === 'sticky') return true
  }
  return false
}

/** نزحلق الصفحة عشان العنصر يبقى في النص — أو في الأعلى لو أطول من نص الشاشة */
function reveal(el: HTMLElement) {
  if (isFixed(el)) return
  const r = el.getBoundingClientRect()
  const vh = window.innerHeight
  const headTop = isMobile() ? 68 : 24
  const delta = r.height > vh * 0.5 ? r.top - headTop : r.top - (vh - r.height) / 2
  window.scrollBy({ top: delta, behavior: 'auto' })
}

/** مستطيل الضوء: لو العنصر أطول من نص الشاشة بنقصّه عشان يفضل فيه مكان للبطاقة */
function spotlightOf(el: HTMLElement): Box {
  const r = el.getBoundingClientRect()
  const vh = window.innerHeight
  const maxH = isMobile() ? vh * 0.4 : vh * 0.62
  const top = Math.max(r.top, 0)
  const height = Math.min(r.bottom, vh) - top
  return { top: r1(top - PAD), left: r1(r.left - PAD), width: r1(r.width + PAD * 2), height: r1(Math.min(height, maxH) + PAD * 2) }
}

export default function Tour() {
  const user = useApp((s) => s.user)
  const { active, start, stop } = useTour()

  // أول مرة يدخل العضو: الجولة بتفتح لوحدها بعد ما الرئيسية ترسم
  useEffect(() => {
    if (!user || active || tourSeen(user.id)) return
    const t = setTimeout(start, 700)
    return () => clearTimeout(t)
  }, [user, active, start])

  if (!user || !active) return null
  return <TourOverlay key={user.id} steps={stepsFor(user)} onClose={() => { markTourSeen(user.id); stop() }} />
}

function TourOverlay({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  const nav = useNavigate()
  const [i, setI] = useState(0)
  const [dir, setDir] = useState<1 | -1>(1)
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [searching, setSearching] = useState(true)
  const [spot, setSpot] = useState<Box | null>(null)
  const [card, setCard] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const nextRef = useRef<HTMLButtonElement>(null)
  const step = steps[i]
  const last = i === steps.length - 1

  const go = (d: 1 | -1) => {
    const n = i + d
    if (n < 0) return
    if (n >= steps.length) { onClose(); return }
    setDir(d); setI(n)
  }

  // قفل التمرير طول الجولة — الطبقة بتاخد اللمس والعجلة، وده للتأكيد
  useEffect(() => {
    const html = document.documentElement
    const prev = html.style.overflow
    html.style.overflow = 'hidden'
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowLeft') go(1)
      else if (e.key === 'ArrowRight') go(-1)
    }
    window.addEventListener('keydown', key)
    return () => { html.style.overflow = prev; window.removeEventListener('keydown', key) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i])

  // كل خطوة: نروح لصفحتها، نستنى العنصر يظهر، ونزحلق له
  useEffect(() => {
    let cancelled = false
    setEl(null); setSpot(null); setSearching(true)
    const path = window.location.hash.replace(/^#/, '').split('?')[0] || '/'
    if (step.route && path !== step.route) nav(step.route)

    if (!step.target) { setSearching(false); return }
    const names = step.target
    const t0 = Date.now()
    const tick = () => {
      if (cancelled) return
      const found = findTarget(names)
      if (found) {
        reveal(found)
        setEl(found); setSearching(false)
        return
      }
      if (Date.now() - t0 > 3000) {
        setSearching(false)
        if (step.skipIfMissing) go(dir)
        return
      }
      setTimeout(tick, 60)
    }
    // مهلة صغيرة عشان الصفحة الجديدة ترسم
    setTimeout(tick, 80)
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i])

  // نقيس العنصر والبطاقة كل إطار — رخيصة، وبتلحق أي تغيير في الحجم أو الدوران
  useLayoutEffect(() => {
    let raf = 0
    // undefined أول مرة عشان أول إطار يكتب فوق أي ضوء قديم من الخطوة اللي فاتت
    let lastSpot: Box | null | undefined = undefined
    let lastCard = ''
    const loop = () => {
      const vw = window.innerWidth, vh = window.innerHeight
      const m = isMobile()
      const M = m ? 12 : 16
      const sp = el && document.contains(el) ? spotlightOf(el) : null
      if (!same(sp, lastSpot)) { lastSpot = sp; setSpot(sp) }

      const c = cardRef.current
      if (c) {
        const width = m ? vw - M * 2 : Math.min(400, vw - M * 2)
        const ch = c.offsetHeight
        let top: number, left: number, maxHeight: number
        if (!sp) {
          maxHeight = vh - M * 2
          top = Math.max(M, (vh - Math.min(ch, maxHeight)) / 2)
          left = (vw - width) / 2
        } else {
          const below = vh - (sp.top + sp.height) - GAP - M
          const above = sp.top - GAP - M
          const side = !m && sp.height > vh * 0.5
          if (side) {
            // عنصر طويل على الكمبيوتر (القائمة الجانبية): البطاقة جنبه
            maxHeight = vh - M * 2
            left = sp.left - GAP - width >= M ? sp.left - GAP - width : sp.left + sp.width + GAP
            top = Math.min(Math.max(M, sp.top + sp.height / 2 - ch / 2), vh - M - Math.min(ch, maxHeight))
          } else if (below >= Math.min(ch, 200) || below >= above) {
            maxHeight = Math.max(120, below)
            top = sp.top + sp.height + GAP
            left = m ? M : Math.min(Math.max(M, sp.left + sp.width / 2 - width / 2), vw - width - M)
          } else {
            maxHeight = Math.max(120, above)
            top = Math.max(M, sp.top - GAP - Math.min(ch, maxHeight))
            left = m ? M : Math.min(Math.max(M, sp.left + sp.width / 2 - width / 2), vw - width - M)
          }
        }
        const next = { top: r1(top), left: r1(left), width: r1(width), maxHeight: r1(maxHeight) }
        const key = JSON.stringify(next)
        if (key !== lastCard) { lastCard = key; setCard(next) }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [el, i])

  // التركيز على «التالي» عشان الكيبورد يشتغل من غير ما نسيب الجولة
  useEffect(() => { nextRef.current?.focus({ preventScroll: true }) }, [i])

  const n = (x: number) => x.toLocaleString('ar-EG')

  return (
    <div
      className="fixed inset-0 z-[100] select-none"
      style={{ touchAction: 'none' }}
      onWheel={(e) => e.preventDefault()}
      role="dialog" aria-modal="true" aria-labelledby="tour-title"
    >
      {/* التعتيم: لو فيه عنصر بنسيب له فتحة، ولو مفيش الشاشة كلها معتّمة */}
      {spot ? (
        <div
          className="pointer-events-none fixed rounded-[14px] ring-2 ring-gold-soft transition-all duration-300 ease-out"
          style={{ ...spot, boxShadow: '0 0 0 9999px rgba(20,36,62,.62)' }}
        />
      ) : (
        <div className="fixed inset-0 bg-brand-deep/[.62]" />
      )}

      <div
        ref={cardRef}
        dir="rtl"
        className={clsx('fixed flex flex-col overflow-hidden rounded-xl bg-white text-ink shadow-lift transition-[top,left] duration-200',
          card ? 'animate-rise' : 'invisible')}
        style={card ?? { top: 0, left: 0, width: 320 }}
      >
        {/* شريط التقدم */}
        <div className="h-1 w-full bg-line/70">
          <div className="h-full bg-gold transition-all duration-300" style={{ width: `${((i + 1) / steps.length) * 100}%` }} />
        </div>

        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-2 pt-4">
          <div className="min-w-0">
            <div className="num text-[12px] text-ink-faint">{n(i + 1)} من {n(steps.length)}</div>
            <h2 id="tour-title" className="mt-0.5 text-[17px] font-semibold leading-snug">{step.title}</h2>
          </div>
          <button onClick={onClose} className="-ml-1.5 -mt-1 shrink-0 rounded-full p-2 text-ink-faint hover:bg-ink/5 hover:text-ink" aria-label="إنهاء الجولة">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4 text-[14px] leading-[1.75] text-ink-soft">
          {searching && step.target && <p className="text-xs text-ink-faint">لحظة…</p>}
          {step.body.map((p, k) => <p key={k} className={k ? 'mt-2.5' : ''}>{p}</p>)}
          {step.how && (
            <ul className="mt-3 space-y-1.5 rounded-lg bg-paper px-3.5 py-3 text-[13.5px] text-ink">
              {step.how.map((h, k) => (
                <li key={k} className="flex gap-2">
                  <span className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-gold" />
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2 border-t border-line bg-paper/70 px-4 py-3">
          <Button ref={nextRef} kind="primary" size="sm" onClick={() => go(1)}>
            {last ? 'يلا نبدأ' : 'التالي'} {!last && <ChevronLeft className="h-4 w-4" />}
          </Button>
          {i > 0 && (
            <Button kind="ghost" size="sm" onClick={() => go(-1)}>
              <ChevronRight className="h-4 w-4" /> السابق
            </Button>
          )}
          {!last && <button onClick={onClose} className="mr-auto text-[13px] text-ink-faint hover:text-ink">تخطّي الجولة</button>}
        </div>
      </div>
    </div>
  )
}

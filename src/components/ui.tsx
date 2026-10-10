import clsx from 'clsx'
import { Check as CheckIcon, Loader2, X } from 'lucide-react'
import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { STATUS_LABEL } from '../lib/labels'
import type { FamilyStatus } from '../lib/types'

// ---------- Button ----------
type BtnKind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'ok' | 'gold'
export function Button({ kind = 'secondary', busy, size = 'md', className, children, ...p }:
  ComponentProps<'button'> & { kind?: BtnKind; busy?: boolean; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <button
      {...p}
      disabled={p.disabled || busy}
      className={clsx(
        'inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded font-medium transition-all duration-150 active:scale-[.98] disabled:pointer-events-none disabled:opacity-45',
        size === 'sm' && 'h-8 px-3 text-[13px]',
        size === 'md' && 'h-10 px-4 text-sm',
        size === 'lg' && 'h-12 px-6 text-[15px]',
        kind === 'primary' && 'bg-brand text-white shadow-btn hover:bg-brand-dark',
        kind === 'gold' && 'bg-gold text-white shadow-btn hover:brightness-95',
        kind === 'secondary' && 'border border-line bg-white text-ink hover:border-line-strong hover:bg-mist',
        kind === 'ghost' && 'text-ink-soft hover:bg-ink/[.05] hover:text-ink',
        kind === 'danger' && 'border border-bad/25 bg-white text-bad hover:bg-bad-tint',
        kind === 'ok' && 'bg-ok text-white shadow-btn hover:brightness-95',
        className,
      )}
    >
      {busy && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  )
}

// ---------- Status ----------
const statusStyle: Record<FamilyStatus, { cls: string; dot: string }> = {
  new: { cls: 'bg-ink/[.05] text-ink-soft', dot: 'bg-ink-faint' },
  researching: { cls: 'bg-brand-tint text-brand', dot: 'bg-brand' },
  pending_approval: { cls: 'bg-gold-tint text-gold-ink', dot: 'bg-gold' },
  approved: { cls: 'bg-ok-tint text-ok', dot: 'bg-ok' },
  suspended: { cls: 'bg-ink/[.05] text-ink-soft', dot: 'bg-ink-faint' },
  closed: { cls: 'bg-ink/[.05] text-ink-soft', dot: 'bg-ink-faint' },
  rejected: { cls: 'bg-bad-tint text-bad', dot: 'bg-bad' },
}
export function StatusBadge({ status }: { status: FamilyStatus }) {
  const s = statusStyle[status]
  return (
    <span className={clsx('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium', s.cls)}>
      <span className={clsx('h-1.5 w-1.5 rounded-full', s.dot)} />{STATUS_LABEL[status]}
    </span>
  )
}

export function Chip({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'brand' | 'gold' | 'ok' | 'bad' }) {
  return (
    <span className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs', {
      'bg-ink/[.05] text-ink-soft': tone === 'neutral',
      'bg-brand-tint text-brand': tone === 'brand',
      'bg-gold-tint text-gold-ink': tone === 'gold',
      'bg-ok-tint text-ok': tone === 'ok',
      'bg-bad-tint text-bad': tone === 'bad',
    })}>{children}</span>
  )
}

/** ميزان الاحتياج: خط ذهبي على مسار رفيع، والرقم جنبه — العنصر المميز في هوية أثر */
/**
 * درجة الاحتياج: اللون هنا يحمل معنى، مش زينة.
 * شديد = أحمر (محتاج تدخل)، متوسط = ذهبي، منخفض = أزرق هادي.
 */
const NEED_TONE = (score: number) =>
  score >= 70 ? { bar: 'bg-bad', text: 'text-bad', level: 'شديد' }
    : score >= 45 ? { bar: 'bg-gold', text: 'text-gold-ink', level: 'متوسط' }
      : { bar: 'bg-brand', text: 'text-brand', level: 'منخفض' }

export function NeedGauge({ score, size = 'sm' }: { score: number; size?: 'sm' | 'lg' }) {
  const t = NEED_TONE(score)
  if (size === 'lg') {
    return (
      <div className="w-full min-w-[13rem] md:w-56" title={`درجة الاحتياج ${score} من ١٠٠`}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[13px] text-ink-soft">درجة الاحتياج</span>
          <span><span className="num text-[28px] font-semibold leading-none text-ink">{score.toLocaleString('ar-EG')}</span><span className="text-sm text-ink-faint"> / ١٠٠</span></span>
        </div>
        <div className="relative mt-2 h-2 overflow-hidden rounded-full bg-line">
          <div className={clsx('absolute inset-y-0 right-0 rounded-full', t.bar)} style={{ width: `${score}%` }} />
        </div>
        <div className={clsx('mt-1 text-xs font-medium', t.text)}>احتياج {t.level}</div>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-2" title={`درجة الاحتياج ${score} من ١٠٠ — ${t.level}`}>
      <div className="relative h-1.5 w-16 overflow-hidden rounded-full bg-line">
        <div className={clsx('absolute inset-y-0 right-0 rounded-full', t.bar)} style={{ width: `${score}%` }} />
      </div>
      <span className="num w-6 text-sm font-semibold text-ink">{score.toLocaleString('ar-EG')}</span>
    </div>
  )
}

export function Avatar({ name, size = 36, tone = 'brand' }: { name: string; size?: number; tone?: 'brand' | 'gold' | 'muted' }) {
  const parts = name.replace(/^(أ\.|د\.|م\.|الحاج|الشيخ)\s*/, '').trim().split(/\s+/)
  const initials = (parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')
  return (
    <span
      className={clsx('inline-flex shrink-0 items-center justify-center rounded-full font-semibold',
        tone === 'brand' && 'bg-brand-tint text-brand', tone === 'gold' && 'bg-gold-tint text-gold-ink', tone === 'muted' && 'bg-ink/[.06] text-ink-faint')}
      style={{ width: size, height: size, fontSize: size * 0.36 }}
      aria-hidden
    >{initials}</span>
  )
}

// ---------- Layout ----------
/** tour: اسم الخطوة في الجولة التعريفية اللي بتركّز على الرأس ده */
export function PageHeader({ title, sub, actions, tour }: { title: string; sub?: ReactNode; actions?: ReactNode; tour?: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4" data-tour={tour}>
      <div className="min-w-0">
        <h1 className="h-page">{title}</h1>
        {sub && <p className="mt-1.5 text-sm text-ink-soft">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Panel({ title, actions, children, className, pad = true, tour }:
  { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean; tour?: string }) {
  return (
    <section className={clsx('card', className)} data-tour={tour}>
      {(title || actions) && (
        <div className="flex min-h-[56px] items-center justify-between gap-2 border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
          {actions}
        </div>
      )}
      <div className={clsx(pad && 'p-5')}>{children}</div>
    </section>
  )
}

export function Empty({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="px-6 py-12 text-center">
      {icon && <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-brand-tint text-brand">{icon}</div>}
      <p className="font-semibold text-ink">{title}</p>
      {children && <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-soft">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

/** هيكل رمادي متحرك بدل علامة التحميل */
export function Loading({ rows = 5 }: { rows?: number }) {
  return (
    <div className="card space-y-4 p-5" aria-busy="true" aria-label="جاري التحميل">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="skeleton h-9 w-9 rounded-full" />
          <div className="flex-1 space-y-2"><div className="skeleton h-3 w-2/5" /><div className="skeleton h-2.5 w-1/4" /></div>
          <div className="skeleton h-5 w-16 rounded-full" />
        </div>
      ))}
    </div>
  )
}

export function ErrorBox({ text, retry }: { text: string; retry?: () => void }) {
  return (
    <div className="rounded-lg border border-bad/20 bg-bad-tint px-4 py-3 text-sm text-bad">
      {text} {retry && <button className="mr-2 font-medium underline" onClick={retry}>حاول تاني</button>}
    </div>
  )
}

// ---------- Form ----------
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-xs text-ink-faint">{hint}</span>}
    </label>
  )
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="group inline-flex cursor-pointer items-center gap-2.5 text-sm">
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className={clsx('flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-colors peer-focus-visible:ring-4 peer-focus-visible:ring-brand/15',
        checked ? 'border-brand bg-brand text-white' : 'border-line-strong bg-white group-hover:border-ink-faint')}>
        {checked && <CheckIcon className="h-3 w-3" strokeWidth={3} />}
      </span>
      {children}
    </label>
  )
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className="inline-flex items-center gap-3 text-sm">
      <span className={clsx('relative h-6 w-11 rounded-full transition-colors', checked ? 'bg-brand' : 'bg-line-strong')}>
        <span className={clsx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'right-[22px]' : 'right-0.5')} />
      </span>
      {label}
    </button>
  )
}

// ---------- Modal (نافذة على الكمبيوتر، ورقة من تحت على الموبايل) ----------
export function Modal({ open, onClose, title, sub, children, footer, wide }:
  { open: boolean; onClose: () => void; title: string; sub?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose() }}
      className={clsx(
        // overflow-clip مش hidden: العنصر المخفي لسه ينفع يتزحلق برمجيًا،
        // فلما المتصفح كان بيروح للحقل اللي عليه autoFocus كان بيزحلق النافذة
        // نفسها ورأسها يختفي فوق الشاشة. clip بتمنع ده خالص.
        'mb-0 mt-auto max-h-[100dvh] w-full max-w-none overflow-clip rounded-t-xl bg-white p-0 text-ink shadow-lift',
        'md:m-auto md:w-[calc(100%-32px)] md:rounded-xl', wide ? 'md:max-w-2xl' : 'md:max-w-lg',
      )}
    >
      {open && (
        <div dir="rtl" className="flex max-h-[92dvh] animate-sheet flex-col md:max-h-[86dvh] md:animate-rise">
          <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-line-strong md:hidden" />
          <div className="flex shrink-0 items-start justify-between gap-3 px-6 pb-4 pt-4 md:pt-5">
            <div>
              <h2 className="text-lg font-semibold">{title}</h2>
              {sub && <p className="mt-0.5 text-sm text-ink-soft">{sub}</p>}
            </div>
            <button onClick={onClose} className="-ml-2 rounded-full p-2 text-ink-faint transition-colors hover:bg-ink/5 hover:text-ink" aria-label="إغلاق"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex-1 overflow-y-auto px-6 pb-5">{children}</div>
          {footer && <div className="flex shrink-0 flex-wrap justify-start gap-2 border-t border-line bg-paper/70 px-6 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div>}
        </div>
      )}
    </dialog>
  )
}

// ---------- Tabs ----------
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="-mx-4 mb-5 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0" role="tablist">
      <div className="inline-flex gap-1 rounded-[14px] border border-line bg-white p-1 shadow-card">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={value === t.id}
            onClick={() => onChange(t.id)}
            className={clsx(
              'whitespace-nowrap rounded-[10px] px-3.5 py-1.5 text-sm font-medium transition-colors',
              value === t.id ? 'bg-brand text-white shadow-btn' : 'text-ink-soft hover:bg-mist hover:text-ink',
            )}
          >
            {t.label}
            {!!t.count && <span className={clsx('num mr-1.5 text-xs', value === t.id ? 'text-white/70' : 'text-ink-faint')}>{t.count.toLocaleString('ar-EG')}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}

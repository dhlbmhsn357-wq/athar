import { useState, type ReactNode } from 'react'
import { Mark } from './Logo'

/**
 * ورقة تقرير. نفس التصميم على الشاشة وفي الطباعة — المتصفح نفسه بيحوّلها
 * PDF من "طباعة ← حفظ كـ PDF"، فالعربي بيطلع مظبوط ١٠٠٪ من غير أي مكتبة.
 */
export function Sheet({ org, title, subtitle, children }:
  { org: string; title: string; subtitle: string; children: ReactNode }) {
  const [issued] = useState(() => new Date().toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' }))
  return (
    <div id="report-sheet" className="print-area mx-auto max-w-3xl rounded-xl border border-line bg-white print:max-w-none print:rounded-none print:border-0">
      <header className="flex items-start justify-between gap-4 rounded-t-xl bg-brand-deep px-7 py-5 text-white print:rounded-none">
        <div className="flex items-center gap-3">
          <Mark size={38} light />
          <div>
            <div className="text-lg font-semibold leading-tight">{org}</div>
            <div className="text-xs text-white/60">{subtitle}</div>
          </div>
        </div>
        <div className="text-left">
          <div className="text-[11px] text-white/55">تاريخ الإصدار</div>
          <div className="num text-sm text-gold-soft">
            {issued}
          </div>
        </div>
      </header>

      <div className="border-b border-line px-7 py-4">
        <h1 className="text-xl font-semibold text-ink">{title}</h1>
      </div>

      <div className="space-y-7 px-7 py-6">{children}</div>

      <footer className="flex flex-wrap items-end justify-between gap-6 rounded-b-xl border-t border-line bg-paper px-7 py-5 print:flex-nowrap print:rounded-none">
        <p className="max-w-sm text-[11px] leading-relaxed text-ink-soft">
          تقرير متولّد من منصة «أثر» لإدارة العمل الخيري. الأرقام محسوبة وقت الإصدار
          من سجلات {org}.
        </p>
        <div className="flex flex-wrap gap-8 text-center">
          {['المحاسب', 'مدير الجمعية'].map((s) => (
            <div key={s}>
              <div className="h-9 w-28 border-b border-dashed border-line-strong sm:w-32" />
              <div className="mt-1 text-[11px] text-ink-faint">{s}</div>
            </div>
          ))}
        </div>
      </footer>
    </div>
  )
}

/** عنوان قسم جوه التقرير */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-3 border-r-2 border-gold pr-2.5 text-[15px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  )
}

/** بطاقات أرقام */
export function Stats({ items }: { items: { label: string; value: string | number; tone?: 'ok' | 'bad' | 'gold' }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 print:grid-cols-4">
      {items.map((s) => (
        <div key={s.label} className="rounded-lg border border-line bg-paper px-4 py-3">
          <div className={`num text-[20px] font-semibold leading-none ${
            s.tone === 'ok' ? 'text-ok' : s.tone === 'bad' ? 'text-bad' : s.tone === 'gold' ? 'text-gold-ink' : 'text-ink'}`}>
            {typeof s.value === 'number' ? s.value.toLocaleString('ar-EG') : s.value}
          </div>
          <div className="mt-1.5 text-[11px] text-ink-soft">{s.label}</div>
        </div>
      ))}
    </div>
  )
}

/** جدول بسيط للتقارير */
export function Table({ head, rows, align }: { head: string[]; rows: (string | number)[][]; align?: ('r' | 'c' | 'l')[] }) {
  if (!rows.length) return <p className="text-sm text-ink-faint">مفيش بيانات.</p>
  const cls = (i: number) => (align?.[i] === 'c' ? 'text-center' : align?.[i] === 'l' ? 'text-left num' : 'text-right')
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b-2 border-line-strong">
          {head.map((h, i) => <th key={h} className={`py-2 text-[12px] font-semibold text-ink-soft ${cls(i)}`}>{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, ri) => (
          <tr key={ri} className="border-b border-line last:border-0">
            {r.map((c, ci) => (
              <td key={ci} className={`py-2 ${cls(ci)} ${ci === 0 ? 'font-medium' : 'text-ink-soft'}`}>
                {typeof c === 'number' ? c.toLocaleString('ar-EG') : c}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** صفوف مفتاح/قيمة */
export function Pairs({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-8 md:grid-cols-2 print:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 border-b border-line py-2 text-sm">
          <dt className="shrink-0 text-ink-soft">{k}</dt>
          <dd className="text-left font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

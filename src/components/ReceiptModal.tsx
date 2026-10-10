import { Printer } from 'lucide-react'
import { Mark } from './Logo'
import { Button, Loading, Modal } from './ui'
import { repo } from '../lib/db'
import { money } from '../lib/labels'
import { useApp } from '../lib/store'
import { useAsync } from '../lib/useAsync'
import { allocText, METHOD } from '../lib/money'


/** المبلغ بالحروف — الإيصال من غيرها ينفع يتعدّل بسهولة */
function inWords(n: number): string {
  const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة',
    'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر']
  const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون']
  const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة']
  const under1000 = (x: number): string => {
    const parts: string[] = []
    if (x >= 100) { parts.push(HUNDREDS[Math.floor(x / 100)]); x %= 100 }
    if (x >= 20) { const t = TENS[Math.floor(x / 10)]; const o = ONES[x % 10]; parts.push(o ? `${o} و${t}` : t) }
    else if (x > 0) parts.push(ONES[x])
    return parts.join(' و')
  }
  n = Math.round(n)
  if (n <= 0) return 'صفر'
  const parts: string[] = []
  const millions = Math.floor(n / 1e6); const thousands = Math.floor((n % 1e6) / 1000); const rest = n % 1000
  // من ٣ لـ ١٠ المعدود جمع: «خمسة آلاف»، ومن ١١ مفرد: «خمسة عشر ألف»
  if (millions) parts.push(millions === 1 ? 'مليون' : millions === 2 ? 'مليونان' : `${under1000(millions)} ${millions <= 10 ? 'ملايين' : 'مليون'}`)
  if (thousands) parts.push(thousands === 1 ? 'ألف' : thousands === 2 ? 'ألفان' : `${under1000(thousands)} ${thousands <= 10 ? 'آلاف' : 'ألف'}`)
  if (rest) parts.push(under1000(rest))
  return parts.join(' و')
}

export default function ReceiptModal({ donationId, onClose }: { donationId: string; onClose: () => void }) {
  const { data, loading } = useAsync(() => repo.getReceipt(donationId), [donationId])
  const users = useApp((s) => s.users)
  const r = data

  return (
    <Modal open onClose={onClose} title="إيصال تبرع" wide
      footer={<>
        <Button kind="primary" onClick={() => window.print()}><Printer className="h-4 w-4" /> طباعة / حفظ PDF</Button>
        <Button kind="ghost" onClick={onClose}>إغلاق</Button>
      </>}>
      {loading && !r && <Loading rows={3} />}
      {r && (
        <div id="receipt" className="print-area rounded-lg border border-line bg-white">
          {/* الترويسة */}
          <div className="flex items-start justify-between gap-4 rounded-t-lg bg-brand-deep px-6 py-5 text-white">
            <div className="flex items-center gap-3">
              <Mark size={40} light />
              <div>
                <div className="text-lg font-semibold leading-tight">{r.org_name}</div>
                <div className="text-xs text-white/60">إيصال استلام تبرع</div>
              </div>
            </div>
            <div className="text-left">
              <div className="text-[11px] text-white/55">رقم الإيصال</div>
              <bdi dir="ltr" className="num text-xl font-semibold text-gold-soft">#{r.donation.receipt_no}</bdi>
            </div>
          </div>

          {/* المبلغ */}
          <div className="border-b border-line px-6 py-5 text-center">
            <div className="text-[13px] text-ink-soft">استلمنا من</div>
            <div className="mt-1 text-xl font-semibold">{r.donor_name}</div>
            <div className="num mt-4 text-[34px] font-bold leading-none text-brand">{money(r.donation.amount)}</div>
            <div className="mt-2 text-sm text-ink-soft">فقط {inWords(r.donation.amount)} جنيهًا مصريًا لا غير</div>
          </div>

          {/* التفاصيل */}
          <dl className="grid gap-x-6 px-6 py-5 text-sm sm:grid-cols-2">
            {([
              ['التاريخ', new Date(r.donation.received_at).toLocaleDateString('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' })],
              ['طريقة الدفع', METHOD[r.donation.method]],
              ['البند', allocText(r.donation.amount, r.donation.allocations)],
              ['الصندوق', r.donation.fund_name ?? '—'],
              ['استلمه', users.find((u) => u.id === r.received_by)?.full_name ?? '—'],
              ...(r.donation.note ? [['ملاحظة', r.donation.note]] : []),
            ] as [string, string][]).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-line/70 py-2">
                <dt className="shrink-0 text-ink-soft">{k}</dt><dd className="text-left font-medium">{v}</dd>
              </div>
            ))}
          </dl>

          {/* التذييل */}
          <div className="flex items-end justify-between gap-4 rounded-b-lg border-t border-line bg-paper px-6 py-4">
            <p className="max-w-xs text-xs leading-relaxed text-ink-soft">
              جزاكم الله خيرًا. هذا الإيصال إثبات استلام التبرع المذكور أعلاه،
              وقد قُيّد في سجلات {r.org_name}.
            </p>
            <div className="text-center">
              <div className="h-10 w-36 border-b border-dashed border-line-strong" />
              <div className="mt-1 text-[11px] text-ink-faint">توقيع المستلم</div>
            </div>
          </div>

          {r.donation.cancelled_reason && (
            <div className="rounded-b-lg bg-bad-tint px-6 py-3 text-sm font-medium text-bad">
              إيصال ملغي — {r.donation.cancelled_reason}
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}

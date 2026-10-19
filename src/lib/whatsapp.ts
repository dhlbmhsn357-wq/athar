import { toLatinDigits } from './arabic'
/**
 * رابط واتساب برسالة جاهزة.
 * الأرقام المصرية بتتكتب 01xxxxxxxxx، وواتساب عايزها بكود الدولة من غير صفر.
 */
const EG = '20'

/** يحوّل الرقم للصيغة الدولية، أو null لو مش رقم صالح */
export function toIntl(phone: string | null | undefined): string | null {
  const d = toLatinDigits(phone ?? '').replace(/\D/g, '')
  if (!d) return null
  if (d.startsWith('00')) return d.slice(2)
  if (d.startsWith(EG) && d.length >= 12) return d
  if (d.startsWith('0')) return EG + d.slice(1)
  if (d.length >= 10) return EG + d
  return null
}

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']

/** «2026-10» → «أكتوبر ٢٠٢٦» */
export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number)
  if (!y || !m) return period
  return `${MONTHS[m - 1]} ${y.toLocaleString('ar-EG', { useGrouping: false })}`
}

export interface ReminderInput {
  donorName: string
  orgName: string
  period: string
  amount: number
  remaining: number
  /** اتحصّل منه جزء قبل كده */
  partial: boolean
}

/** رسالة التذكير — محترمة ومختصرة، ومفيهاش إلحاح */
export function reminderText(r: ReminderInput): string {
  const money = (n: number) => `${Math.round(n).toLocaleString('ar-EG')} جنيه`
  const month = periodLabel(r.period)
  const lines = [
    `السلام عليكم ورحمة الله وبركاته`,
    ``,
    `${r.donorName}، تحية طيبة من ${r.orgName}.`,
    r.partial
      ? `تذكير بباقي تبرعكم عن شهر ${month}: ${money(r.remaining)} من إجمالي ${money(r.amount)}.`
      : `تذكير بتبرعكم الشهري عن شهر ${month}: ${money(r.amount)}.`,
    ``,
    `جزاكم الله خيرًا، وبارك لكم فيما أعطاكم.`,
  ]
  return lines.join('\n')
}

/** رابط يفتح محادثة الواتساب برسالة مكتوبة مسبقًا */
export function waLink(phone: string | null | undefined, text: string): string | null {
  const intl = toIntl(phone)
  return intl ? `https://wa.me/${intl}?text=${encodeURIComponent(text)}` : null
}

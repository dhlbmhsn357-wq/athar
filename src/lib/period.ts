/**
 * شهور المنصة. القايمة مبنية على تاريخ النهاردة، يعني بتتحدث لوحدها
 * كل شهر جديد، ومفتوحة لقدام عشان تقدر تجهّز استحقاقات شهر جاي.
 */
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * «2026-10» بتوقيت الجهاز. مش toISOString عشان ده UTC،
 * وكان هيرجّع الشهر اللي فات في أول يوم من الشهر قبل الساعة ٣ الفجر.
 */
export const ym = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`

export const thisMonth = () => ym(new Date())

/** عدد أيام الشهر — عشان يوم الاستحقاق ما يخرجش بره الشهر */
export const daysInMonth = (period: string) => {
  const [y, m] = period.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

/**
 * الشهور المتاحة للاختيار: `back` للورا و`fwd` لقدام، الأحدث فوق.
 * لو الشهر المختار بره المدى (رابط قديم مثلًا) بيتضاف عشان القايمة
 * ما تبقاش فاضية من اختياره.
 */
export function monthOptions(selected?: string, back = 36, fwd = 12): string[] {
  const d = new Date()
  const list: string[] = []
  for (let i = fwd; i >= -back; i--) list.push(ym(new Date(d.getFullYear(), d.getMonth() + i, 1)))
  if (selected && !list.includes(selected)) list.push(selected)
  return [...new Set(list)].sort().reverse()
}

/** النهارده «2026-10-10» بتوقيت الجهاز — مش toISOString لنفس السبب */
export const today = () => {
  const d = new Date()
  return `${ym(d)}-${pad(d.getDate())}`
}

/** الشهر بعد n شهور (أو قبل لو سالب) */
export const addMonths = (period: string, n: number) => {
  const [y, m] = period.split('-').map(Number)
  return ym(new Date(y, m - 1 + n, 1))
}

/**
 * اليوم بتوقيت القاهرة لأي لحظة — نفس اللي القاعدة بتعمله، عشان التبرع
 * اللي اتسجّل الساعة ١ بالليل أول الشهر يتحسب على الشهر الجديد.
 */
const CAIRO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })
export const cairoDate = (iso: string) => CAIRO.format(new Date(iso))
export const cairoPeriod = (iso: string) => cairoDate(iso).slice(0, 7)

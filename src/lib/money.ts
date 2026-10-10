import { money } from './labels'
import type { MoneyType, PayMethod } from './types'
import { periodLabel } from './whatsapp'

export const MONEY_TYPE: Record<MoneyType, string> = {
  zakat: 'زكاة', sadaqa: 'صدقة', orphan: 'كفالة يتيم', restricted: 'مخصص لحالة',
}

export const METHOD: Record<PayMethod, string> = {
  cash: 'نقدي', instapay: 'إنستاباي', wallet: 'محفظة إلكترونية', bank: 'تحويل بنكي',
}

/** «عن أكتوبر ٢٠٢٦ + ٤٠٠ ج.م زيادة» — التحصيل اتحسب على إيه */
export function allocText(amount: number, allocations?: { period: string; amount: number }[]) {
  const a = allocations ?? []
  if (!a.length) return 'تبرع لمرة واحدة'
  const months = a.map((x) => periodLabel(x.period)).join(' و')
  const extra = amount - a.reduce((t, x) => t + x.amount, 0)
  return extra > 0 ? `عن ${months} + ${money(extra)} زيادة` : `عن ${months}`
}

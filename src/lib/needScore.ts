import type { Category, Housing } from './types'

/**
 * درجة الاحتياج من ١٠٠ — بتساعد اللجنة ترتب الأولويات وتقلل المجاملات.
 * الأوزان: الدخل للفرد ٣٥، المرض ٢٥، السكن ١٥، غياب العائل ١٥، الأيتام ١٠.
 */
export interface NeedInput {
  monthly_income: number
  members_count: number
  housing: Housing | null
  rent: number
  has_provider: boolean
  category_ids: string[]
  orphans: number
}

export interface NeedBreakdown { income: number; illness: number; housing: number; provider: number; orphans: number; total: number }

export function needScore(input: NeedInput, categories: Category[]): NeedBreakdown {
  const codes = new Set(categories.filter((c) => input.category_ids.includes(c.id)).map((c) => c.code))
  const perCapita = input.monthly_income / Math.max(1, input.members_count)

  // الدخل للفرد: ٥٠٠ ج أو أقل = كامل، ٣٠٠٠ ج أو أكثر = صفر
  const income = Math.round(35 * clamp((3000 - perCapita) / 2500, 0, 1))

  const illness = codes.has('cancer') ? 25 : codes.has('chronic') || codes.has('disability') ? 18 : 0

  let housing = 0
  if (input.housing === 'rented') {
    const burden = input.monthly_income > 0 ? input.rent / input.monthly_income : 1
    housing = burden >= 0.5 ? 15 : burden >= 0.25 ? 11 : 8
  } else if (input.housing === 'family' || input.housing === 'other') housing = 6

  const provider = input.has_provider ? 0 : 15
  const orphans = Math.min(10, input.orphans * 4)

  const total = clamp(income + illness + housing + provider + orphans, 0, 100)
  return { income, illness, housing, provider, orphans, total }
}

function clamp(n: number, a: number, b: number) { return Math.max(a, Math.min(b, n)) }

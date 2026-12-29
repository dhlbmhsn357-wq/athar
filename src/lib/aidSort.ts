/** ترتيب حسب قيمة المساعدة الشهرية — اللي مالوش مساعدة بيفضل في الآخر في الاتجاهين */
export const isAidSort = (s?: string): s is 'aid_high' | 'aid_low' => s === 'aid_high' || s === 'aid_low'

export function compareAid(sort: 'aid_high' | 'aid_low', a: number | null | undefined, b: number | null | undefined): number {
  if (a == null || b == null) return a == null ? (b == null ? 0 : 1) : -1
  return sort === 'aid_high' ? b - a : a - b
}

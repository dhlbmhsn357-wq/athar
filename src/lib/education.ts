import { arNorm } from './arabic'

/** المرحلة التعليمية بتتستنتج من خانة «السنة الدراسية» (نص حر) — من غير أي تعديل في القاعدة */
export const EDU_STAGES = {
  nursery: 'حضانة',
  primary: 'ابتدائي',
  prep: 'إعدادي',
  secondary: 'ثانوي',
  university: 'جامعة',
} as const
export type EduStage = keyof typeof EDU_STAGES
export const EDU_KEYS = Object.keys(EDU_STAGES) as EduStage[]

/** اقتراحات للخانة عشان الكتابة تبقى موحّدة */
export const EDU_SUGGESTIONS = [
  'حضانة',
  ...['الأول', 'الثاني', 'الثالث', 'الرابع', 'الخامس', 'السادس'].map((n) => `الصف ${n} الابتدائي`),
  ...['الأول', 'الثاني', 'الثالث'].map((n) => `الصف ${n} الإعدادي`),
  ...['الأول', 'الثاني', 'الثالث'].map((n) => `الصف ${n} الثانوي`),
  'جامعة',
]

/** اللي خلّص أو ساب التعليم مش في أي مرحلة دلوقتي */
const NOT_STUDYING = /(^| )(خريج|خريجه|متخرج|متخرجه|تخرج|اتخرج|حاصل|حاصله|خلص|خلصت|منقطع|منقطعه|متسرب|متسربه|ترك|تركت|ساب|سابت|امي|اميه|لا يدرس|لا تدرس|مش بيدرس|مش بتدرس)( |$)/

export function eduStage(text: string | null | undefined): EduStage | null {
  const t = arNorm(text ?? '')
  if (!t || NOT_STUDYING.test(t)) return null
  if (/ماجستير|دكتوراه/.test(t)) return 'university'
  if (/حضان|روضه|رياض|تمهيدي|(^| )kg/.test(t)) return 'nursery'
  if (/ابتدا/.test(t)) return 'primary'
  if (/اعداد.*(هندس|طب|كليه)/.test(t)) return 'university'
  if (/اعداد/.test(t)) return 'prep'
  if (/ثانو|بكالوريا( |$)/.test(t)) return 'secondary'
  if (/جامع|كليه|بكالوريوس|ليسانس|معهد/.test(t)) return 'university'
  if (/(اول|اولي|تاني|تانيه|تالت|تالته|صف|سنه).*دبلوم/.test(t)) return 'secondary'
  return null
}

/** فرد يطابق فلتر المرحلة، ومعاه فلتر الأولاد/البنات لو متحدد (نفس الفرد) */
export function matchesStage(
  m: { education: string | null; relation: string | null },
  stages: readonly string[],
  children?: 'boys' | 'girls' | '',
): boolean {
  const s = eduStage(m.education)
  if (!s || !stages.includes(s)) return false
  if (children === 'boys') return m.relation === 'ابن'
  if (children === 'girls') return m.relation === 'ابنة'
  return true
}

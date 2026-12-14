import type { FamilyStatus, Housing, Priority, Role, TaskStatus, TaskType, VoteChoice } from './types'

export const ROLE_LABEL: Record<Role, string> = {
  admin: 'مدير الجمعية',
  committee: 'عضو لجنة',
  supervisor: 'مشرف منطقة',
  researcher: 'باحث اجتماعي',
  distributor: 'موزّع',
  donor_officer: 'مسؤول المتبرعين',
  treasurer: 'أمين الصندوق',
  auditor: 'مراجع',
}

export const STATUS_LABEL: Record<FamilyStatus, string> = {
  new: 'جديدة',
  researching: 'قيد البحث',
  pending_approval: 'بانتظار اللجنة',
  approved: 'معتمدة',
  suspended: 'موقوفة مؤقتًا',
  closed: 'منتهية',
  rejected: 'مرفوضة',
}

export const STATUS_ORDER: FamilyStatus[] = [
  'new', 'researching', 'pending_approval', 'approved', 'suspended', 'closed', 'rejected',
]

export const HOUSING_LABEL: Record<Housing, string> = {
  owned: 'ملك',
  rented: 'إيجار',
  family: 'مع الأهل',
  other: 'أخرى',
}

export const TASK_TYPE_LABEL: Record<TaskType, string> = {
  research: 'بحث حالة جديدة',
  follow_up: 'زيارة متابعة',
  distribution: 'توزيع',
  donor_follow_up: 'متابعة متبرع',
  purchase: 'شراء أدوية أو مستلزمات',
  escort: 'مرافقة لمستشفى',
  general: 'مهمة عامة',
}

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  new: 'جديدة',
  in_progress: 'جارية',
  done: 'منتهية',
  cancelled: 'ملغاة',
}

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: 'منخفضة',
  normal: 'عادية',
  high: 'عالية',
  critical: 'حرجة',
}

export const VOTE_LABEL: Record<VoteChoice, string> = {
  approve: 'موافق',
  reject: 'رافض',
  clarify: 'محتاج استيضاح',
}

export const DOC_KINDS: Record<string, string> = {
  national_id: 'بطاقة رقم قومي',
  medical_report: 'تقرير طبي',
  death_certificate: 'شهادة وفاة الزوج',
  birth_certificate: 'شهادة ميلاد',
  divorce: 'قسيمة طلاق',
  income: 'إثبات دخل / معاش',
  rent: 'عقد إيجار',
  housing_photo: 'صورة السكن',
  other: 'مستند آخر',
}
export const SENSITIVE_DOC_KINDS = new Set(['medical_report', 'national_id', 'birth_certificate'])

export const SKILLS = ['يسوق', 'عنده عربية', 'خلفية طبية', 'كتابة وإدخال بيانات', 'تصوير', 'محاسبة']
export const DAYS = ['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة']

export const RELATIONS = ['الأم', 'الأب', 'ابن', 'ابنة', 'الزوج', 'الزوجة', 'جد', 'جدة', 'أخ', 'أخت', 'آخر']

export const SPOUSE_STATUS: Record<string, string> = { present: 'موجود', deceased: 'متوفى', divorced: 'مطلق', absent: 'غائب' }
export const GENDERS: Record<string, string> = { male: 'ذكر', female: 'أنثى' }
const MALE_REL = ['ابن', 'أخ', 'الزوج', 'الأب', 'جد']
const FEMALE_REL = ['ابنة', 'أخت', 'الزوجة', 'الأم', 'جدة']
/** النوع المتوقع من صلة القرابة (لو الصلة محايدة: null) */
export const genderFromRelation = (rel: string): 'male' | 'female' | null =>
  MALE_REL.includes(rel) ? 'male' : FEMALE_REL.includes(rel) ? 'female' : null

const nf = new Intl.NumberFormat('ar-EG')
export const num = (n: number) => nf.format(n)
export const money = (n: number) => `${nf.format(Math.round(n))} ج.م`

const df = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric' })
export const date = (s: string | null | undefined) => (s ? df.format(new Date(s)) : '—')
const dtf = new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
export const dateTime = (s: string) => dtf.format(new Date(s))

export const todayISO = () => new Date().toISOString().slice(0, 10)

/** عدد الأفراد بصيغة عربية سليمة: فرد، فردين، ٣ أفراد، ١١ فرد */
export function people(n: number) {
  if (n === 1) return 'فرد واحد'
  if (n === 2) return 'فردين'
  if (n >= 3 && n <= 10) return `${num(n)} أفراد`
  return `${num(n)} فرد`
}

export const AID_TYPE_LABEL: Record<import('./types').AidType, string> = {
  cash: 'نقدي',
  in_kind: 'عيني',
  medicine: 'علاج ودواء',
  education: 'تعليم',
  orphan_sponsorship: 'كفالة يتيم',
}

export const DELIVERY_LABEL: Record<import('./types').DeliveryStatus, string> = {
  pending: 'لسه ماتسلّمتش',
  delivered: 'اتسلّمت',
  failed: 'ماتسلّمتش',
}

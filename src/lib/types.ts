export type Role =
  | 'admin' | 'committee' | 'supervisor' | 'researcher'
  | 'distributor' | 'donor_officer' | 'treasurer' | 'auditor'

export type FamilyStatus =
  | 'new' | 'researching' | 'pending_approval' | 'approved' | 'suspended' | 'closed' | 'rejected'

export type Housing = 'owned' | 'rented' | 'family' | 'other'
export type TaskType = 'research' | 'follow_up' | 'distribution' | 'donor_follow_up' | 'purchase' | 'escort' | 'general'
export type TaskStatus = 'new' | 'in_progress' | 'done' | 'cancelled'
export type Priority = 'low' | 'normal' | 'high' | 'critical'
export type VoteChoice = 'approve' | 'reject' | 'clarify'
export type RequestStatus = 'open' | 'approved' | 'rejected' | 'withdrawn'

export interface Area { id: string; name: string; parent_id: string | null }
export interface Category { id: string; code: string; name: string }

export interface UserRole { role: Role; area_id: string | null }
export interface AppUser {
  id: string
  full_name: string
  username: string
  phone: string | null
  area_id: string | null
  is_active: boolean
  roles: UserRole[]
}

export interface Family {
  id: string
  /** قيمة المساعدة الشهرية — بتتملى بس لما القايمة تترتّب بيها */
  monthly_aid?: number | null
  code: string
  head_name: string
  national_id: string | null
  /** اسم الزوج/الزوجة ورقمه القومي */
  spouse_name: string | null
  spouse_national_id: string | null
  /** حالة الزوج/الزوجة: موجود | متوفى | مطلق | غائب */
  spouse_status: SpouseStatus | null
  phones: string[]
  address: string | null
  landmark: string | null
  area_id: string | null
  members_count: number
  monthly_income: number
  income_source: string | null
  housing: Housing | null
  rent: number
  has_provider: boolean
  need_score: number
  status: FamilyStatus
  /** سبب آخر تغيير لحالة الملف */
  status_note: string | null
  next_review_at: string | null
  notes: string | null
  category_ids: string[]
  created_at: string
  created_by: string | null
}

export type SpouseStatus = 'present' | 'deceased' | 'divorced' | 'absent'
export type Gender = 'male' | 'female'

export interface FamilyMember {
  id: string
  family_id: string
  name: string
  relation: string
  birth_date: string | null
  national_id: string | null
  gender: Gender | null
  /** ترتيب الميلاد (١ = المولود الأول) */
  birth_order: number | null
  is_orphan: boolean
  health_note: string | null
  /** السنة الدراسية */
  education: string | null
}

export interface Assessment {
  id: string
  family_id: string
  researcher_id: string
  visit_date: string
  answers: Record<string, string>
  recommendation: string | null
  score: number | null
  created_at: string
}

export interface StorageUsage {
  files: number
  bytes: number
  removed_bytes: number
}

export interface DocumentRec {
  id: string
  owner_id: string
  kind: string
  file_name: string
  size_bytes?: number | null
  storage_path: string
  is_sensitive: boolean
  created_at: string
  created_by: string | null
  /** demo mode only: data URL preview */
  data_url?: string
}

/** حالة ومستنداتها — للتنزيل المجمّع */
export interface FamilyDocs {
  id: string
  code: string
  head_name: string
  category_ids: string[]
  documents: DocumentRec[]
}

export interface HistoryEntry {
  at: string
  user_id: string | null
  action: string
  detail: string
}

export interface FamilyFull extends Family {
  members: FamilyMember[]
  assessments: Assessment[]
  documents: DocumentRec[]
  history: HistoryEntry[]
  open_request: ApprovalRequest | null
}

export interface Vote { member_id: string; vote: VoteChoice; note: string | null; voted_at: string }
export interface ApprovalRequest {
  id: string
  entity_type: 'family' | 'aid_plan' | 'urgent' | 'disbursement'
  entity_id: string
  title: string
  summary: string | null
  amount: number | null
  is_urgent: boolean
  required_votes: number
  status: RequestStatus
  decided_at: string | null
  opened_by: string | null
  created_at: string
  votes: Vote[]
}

export interface Volunteer {
  id: string
  profile_id: string
  skills: string[]
  has_car: boolean
  available_days: number[]
  notes: string | null
}

export interface Task {
  id: string
  type: TaskType
  title: string
  details: string | null
  assignee_id: string | null
  assigned_by: string | null
  due_at: string | null
  priority: Priority
  status: TaskStatus
  family_id: string | null
  done_note: string | null
  done_at: string | null
  created_at: string
}

export interface ImportBatch {
  id: string
  file_name: string
  uploaded_by: string | null
  rows_total: number
  rows_imported: number
  rows_duplicate: number
  rows_invalid: number
  created_at: string
}

export interface Quorum { mode: 'count' | 'percent'; normal: number; urgent: number }
/**
 * طريقة اعتماد الحالات:
 *  committee = تصويت اللجنة بالنصاب
 *  direct    = المدير بيعتمد أو يرفض بنفسه بسبب مكتوب
 */
export type ApprovalMode = 'committee' | 'direct'

/** نوع مستند ضافته الجمعية — بيتخزن في المستند باسمه */
export interface DocKind { name: string; sensitive: boolean }
export interface Settings {
  quorum: Quorum; review_months: number; org_name: string; approval_mode: ApprovalMode
  /** أنواع مستندات زيادة على الأنواع الجاهزة */
  doc_kinds: DocKind[]
}

export interface FamilyFilter {
  q?: string
  area_id?: string
  /** أي تصنيف منهم (أو) */
  category_ids?: string[]
  status?: FamilyStatus | ''
  /** أسر فيها ولد أو بنت على الأقل (حسب صلة القرابة ابن/ابنة) */
  children?: 'boys' | 'girls' | ''
  /** أسر فيها فرد في المرحلة التعليمية دي */
  education?: 'nursery' | 'primary' | 'prep' | 'secondary' | 'university' | ''
  sort?: 'need' | 'newest' | 'name' | 'aid_high' | 'aid_low'
  page?: number
  pageSize?: number
}

export type FamilyInput = Omit<Family, 'id' | 'code' | 'need_score' | 'status' | 'status_note' | 'created_at' | 'created_by' | 'next_review_at'> & {
  id?: string
  members: Omit<FamilyMember, 'id' | 'family_id'>[]
}

export interface Duplicate { id: string; code: string; head_name: string; match: 'national_id' | 'phone' }

export interface ImportRow {
  head_name: string
  national_id: string | null
  phones: string[]
  address: string | null
  area_name: string | null
  members_count: number
  monthly_income: number
  category_names: string[]
  notes: string | null
}

export interface ImportResult {
  batch: ImportBatch
  duplicates: { row: number; name: string; existing: string }[]
  /** صفوف القاعدة رفضتها — بتتعرض للمستخدم بسببها */
  failed: { row: number; name: string; reason: string }[]
}

export interface DashboardStats {
  families_total: number
  by_status: Record<FamilyStatus, number>
  /** المعرّف جنب الاسم عشان الضغط على السطر يودّي لحالاته */
  by_category: { id: string; name: string; count: number }[]
  by_area: { id: string; name: string; count: number }[]
  open_requests: number
  my_pending_votes: number
  tasks_overdue: number
  my_open_tasks: number
  reviews_due: number
  /** مساعدة فات ميعادها ولسه ماتسلّمتش */
  aid_late: number
  /** مساعدات الشهر اللي ميعادها لسه ما جاش */
  aid_pending: number
  /** حالات معتمدة مخصصّلهاش مساعدة */
  aid_unplanned: number
}

export interface NewMember {
  full_name: string
  username: string
  password: string
  phone: string | null
  roles: UserRole[]
}

export interface MemberUpdate {
  full_name: string
  phone: string | null
  is_active: boolean
  roles: UserRole[]
}

// ---------- المرحلة ٢: المتبرعين والتحصيل ----------

export type MoneyType = 'zakat' | 'sadaqa' | 'orphan' | 'restricted'
export type PayMethod = 'cash' | 'bank' | 'wallet' | 'instapay'
export type DueStatus = 'pending' | 'paid' | 'partial' | 'late' | 'waived'

export interface Donor {
  id: string
  name: string
  phone: string | null
  is_anonymous: boolean
  notes: string | null
  created_at: string
}

export interface Pledge {
  id: string
  donor_id: string
  amount: number
  due_day: number
  money_type: MoneyType
  /** أول شهر في التعهد (2026-11) */
  start_period: string
  status: string
}

export interface PledgeDue {
  id: string
  pledge_id: string
  period: string
  due_date: string
  expected_amount: number
  paid_amount: number
  status: DueStatus
}

export interface Donation {
  id: string
  /** فاضي = تبرع من حد مش متسجّل (source_name) */
  donor_id: string | null
  amount: number
  method: PayMethod
  received_at: string
  receipt_no: number
  cancelled_reason: string | null
  source_name?: string | null
  note?: string | null
  fund_name?: string | null
  /** التحصيل اتحسب عن أنهي شهور — والباقي تبرع زيادة/لمرة واحدة */
  allocations?: { period: string; amount: number }[]
}

export interface Fund { id: string; name: string; kind: string }

/** كشف حساب متبرع: كل شهر عليه وكل دفعة */
export interface DonorStatement {
  dues: (PledgeDue & { pledge_active: boolean })[]
  donations: Donation[]
}

/** صف شاشة المتبرعين: المتبرع + تعهده + استحقاق الشهر المختار */
export interface DonorRow {
  donor: Donor
  pledge: Pledge | null
  due: PledgeDue | null
  /** كل الشهور اللي لسه عليها فلوس (متأخر، الحالي، مقدّم) */
  open_dues: PledgeDue[]
  /** الباقي عن الشهور اللي قبل الشهر المعروض */
  arrears: number
  /** اللي دفعه فعلًا في الشهر المعروض (كل الدفعات) */
  month_paid: number
  month_count: number
  month_last_at: string | null
}

export interface MonthSummary {
  period: string
  /** استحقاقات الشهر ده */
  expected: number
  /** اللي اتدفع عنها (في أي وقت) */
  collected: number
  /** كل اللي اتقبض فعلًا في الشهر ده = for_this_month + for_other_months + one_off */
  received: number
  for_this_month: number
  /** اتقبض الشهر ده عن شهور تانية: متأخرات أو مقدّم */
  for_other_months: number
  /** تبرعات لمرة واحدة والزيادة عن الاستحقاق */
  one_off: number
  /** الباقي عن الشهور اللي فاتت */
  arrears: number
  donors_total: number
  dues_total: number
  dues_paid: number
  dues_partial: number
  dues_pending: number
  dues_waived: number
  late: number
}

export interface DonorInput {
  id?: string
  name: string
  phone: string | null
  notes: string | null
  /** صفر أو فاضي = من غير تعهد شهري */
  monthly: number
  due_day: number
  money_type: MoneyType
  /** التعهد بيبدأ من أنهي شهر (2026-11) */
  start_period?: string
}

/** إيصال جاهز للطباعة */
export interface Receipt {
  donation: Donation
  donor_name: string
  org_name: string
  received_by: string | null
}

/** حركة فلوس واحدة: داخل أو خارج، ومنين أو لمين */
export interface MoneyMove {
  id: string
  dir: 'in' | 'out'
  at_ts: string
  amount: number
  fund_name: string | null
  party: string
  detail: string
  receipt_no: number | null
  cancelled_reason: string | null
  kind: string
  family_id: string | null
  note: string | null
}
export interface MoneyMoves { rows: MoneyMove[]; in_total: number; out_total: number }

export interface MonthReport {
  period: string
  new_cases: number
  approved_cases: number
  rejected_cases: number
  assessments_done: number
  tasks_done: number
  families_total: number
  by_status: Record<FamilyStatus, number>
  by_category: { name: string; count: number }[]
  by_area: { name: string; count: number }[]
  top_need: { code: string; name: string; score: number }[]
}

// ---------- الحذف والاسترجاع ----------
/** أنواع السجلات اللي ينفع تتحذف حذف ناعم وترجع تاني */
export type DeletableEntity =
  | 'family' | 'donor' | 'member' | 'volunteer' | 'task' | 'assessment' | 'area' | 'document' | 'category'
  | 'aid_plan' | 'item'

export interface DeletedRecord {
  entity: DeletableEntity
  row_id: string
  /** وصف اتسجّل وقت الحذف — عشان يفضل مقروء حتى لو الصف اتغيّر */
  label: string
  note: string
  deleted_at: string
  deleted_by_name: string | null
}

// ---------- المساعدات الشهرية ----------
export type AidType = 'cash' | 'in_kind' | 'medicine' | 'education' | 'orphan_sponsorship'
export type DeliveryStatus = 'pending' | 'delivered' | 'failed'

/** خطة ثابتة: الأسرة دي بتاخد كذا كل شهر يوم كذا */
export interface AidPlan {
  id: string
  family_id: string
  aid_type: AidType
  amount: number
  due_day: number
  fund_id: string | null
  note: string | null
  status: 'active' | 'stopped'
  start_date: string
  end_date: string | null
}

/** استحقاق شهر واحد من الخطة، وحالته: اتسلّم ولا لأ */
export interface AidDue {
  id: string
  plan_id: string
  family_id: string
  period: string
  due_date: string
  amount: number
  /** اللي اتسلّم فعلًا — ممكن يكون جزء من المبلغ */
  paid_amount: number
  status: DeliveryStatus
  delivered_at: string | null
  delivered_by: string | null
  note: string | null
}

export interface AidRow {
  due: AidDue
  plan: Pick<AidPlan, 'id' | 'aid_type' | 'amount' | 'due_day' | 'note'>
  family: { id: string; code: string; head_name: string; area_id: string | null; phones: string[] }
}

export interface AidSummary {
  period: string
  families: number
  due_total: number
  delivered: number
  delivered_total: number
  /** اتسلّم جزء من المبلغ ولسه فيه باقي */
  partial: number
  pending: number
  failed: number
  late: number
}

export interface AidPlanInput {
  id?: string
  family_id: string
  aid_type: AidType
  amount: number
  due_day: number
  fund_id?: string | null
  note?: string | null
  /** أول شهر تبدأ منه المساعدة — «2026-11» مثلًا */
  start_period?: string
}

// ---------- المخزن والموارد ----------
export interface StoreItem {
  id: string
  name: string
  unit: string
  category: string | null
  est_value: number
  qty: number
  in_qty: number
  out_qty: number
  last_move: string | null
}

export interface StockMove {
  id: string
  item_id: string
  item_name: string
  unit: string
  category: string | null
  qty: number
  direction: 'in' | 'out'
  /** يوم الحركة الفعلي */
  moved_on: string
  donor_id: string | null
  donor_name: string | null
  source_name: string | null
  family_id: string | null
  family_name: string | null
  family_code: string | null
  /** الصرف لجهة أو شخص مش أسرة مسجّلة */
  recipient_name: string | null
  note: string | null
  est_value: number
  created_at: string
  created_by_name: string | null
  cancelled: boolean
}

export interface ItemInput {
  id?: string
  name: string
  unit: string
  category?: string | null
  est_value: number
  note?: string | null
}

export interface ResourcesSummary {
  cash_total: number
  funds: { id: string; name: string; kind: string; balance: number }[]
  donated_total: number
  spent_total: number
  /** مساعدات للأسر */
  aid_total: number
  /** مصروفات عامة */
  expenses_total: number
  /** فلوس من ناس مش متسجّلين كمتبرعين */
  outside_total: number
  /** تبرعات مربوطة بتعهد شهري */
  regular_total: number
  /** تبرعات لمرة واحدة */
  one_off_total: number
  regular_donors: number
  donors_total: number
  items_count: number
  stock_value: number
  in_this_month: number
}

/** حالة كاملة لبناء التقارير المخصصة: بياناتها + أفرادها + المنطقة + الخطة + آخر مساعدة */
export interface ReportFamily {
  family: Family
  area: string
  /** أسماء التصنيفات (الصفة): أرملة، أيتام… */
  categories: string[]
  members: FamilyMember[]
  /** يوم المساعدة الشهرية ومبلغها (من الخطة النشطة) */
  due_day: number | null
  plan_amount: number | null
  /** آخر مساعدة اتسلّمت فعلًا */
  last_amount: number | null
  last_date: string | null
}

/** صف تقرير المتبرعين: كل تبرع على حدة */
export interface DonorReportRow {
  donor_name: string
  received_at: string
  amount: number
  /** نوع الصدقة = نوع الصندوق: zakat | sadaqa | orphan | restricted | urgent */
  money_type: string
}

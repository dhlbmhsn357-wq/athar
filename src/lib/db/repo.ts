import type {
  AppUser, ApprovalRequest, Area, Assessment, Category, DashboardStats, DocumentRec, Duplicate, Family, FamilyDocs,
  FamilyFilter, FamilyFull, FamilyInput, FamilyMember, ImportBatch, ImportResult, ImportRow, MemberUpdate, NewMember,
  Settings, Task, TaskStatus, Volunteer, VoteChoice,
  Donation, DonorInput, DonorRow, MonthReport, MonthSummary, PayMethod, Receipt,
  AidDue, AidPlan, AidPlanInput, AidRow, AidSummary, AidType,
  ItemInput, ResourcesSummary, StockMove, StoreItem, StorageUsage, Fund, MoneyMoves, DonorStatement,
  DeletableEntity, DeletedRecord, ReportFamily, DonorReportRow,
} from '../types'

/**
 * واجهة موحّدة للبيانات. فيه تنفيذين:
 *  - SupabaseRepo: الإنتاج (Postgres + RLS)
 *  - DemoRepo: نسخة تجريبية في المتصفح ببيانات وهمية
 * الشاشات ما تعرفش هي شغالة على أنهي واحد.
 */
export interface Repo {
  readonly mode: 'demo' | 'supabase'

  // الدخول
  /** true لو لسه مفيش مدير — يبقى أول واحد يسجّل هو المدير */
  needsSetup(): Promise<boolean>
  registerAdmin(m: { full_name: string; username: string; password: string }): Promise<AppUser>
  currentUser(): Promise<AppUser | null>
  signIn(username: string, password: string): Promise<AppUser>
  signOut(): Promise<void>

  // الأعضاء (المدير)
  createMember(m: NewMember): Promise<string>
  updateMember(id: string, m: MemberUpdate): Promise<void>
  resetPassword(id: string, password: string): Promise<void>

  /** النسخة التجريبية فقط */
  loadSampleData?(): Promise<void>
  resetDemo?(): Promise<void>

  // المرجعيات
  listAreas(): Promise<Area[]>
  saveArea(a: Partial<Area> & { name: string }): Promise<Area>
  listCategories(): Promise<Category[]>
  /** إضافة تصنيف من عند الجمعية أو تعديل اسمه — للمدير */
  saveCategory(name: string, id?: string): Promise<string>
  getSettings(): Promise<Settings>
  saveSettings(s: Settings): Promise<void>
  listUsers(): Promise<AppUser[]>

  // الحالات
  listFamilies(f: FamilyFilter): Promise<{ rows: Family[]; total: number }>
  getFamily(id: string): Promise<FamilyFull | null>
  saveFamily(input: FamilyInput): Promise<string>
  /** السبب إلزامي — بيتكتب في سجل التدقيق */
  setFamilyStatus(id: string, status: Family['status'], note: string): Promise<void>
  /** اعتماد أو رفض مباشر من المدير — لما طريقة الاعتماد تكون direct */
  decideFamily(id: string, approved: boolean, note: string): Promise<void>
  findDuplicates(nationalId: string | null, phones: string[], excludeId?: string): Promise<Duplicate[]>
  /**
   * حذف ناعم للمدير: السطر بيفضل في القاعدة والسجل، وبيختفي من الشاشات،
   * وبيتسجّل في سلة المحذوفات بالسبب ومين عمله. السبب إلزامي.
   */
  deleteRecord(entity: DeletableEntity, id: string, note: string): Promise<void>
  /** يرجّع سجل متحذوف لمكانه */
  restoreRecord(entity: DeletableEntity, id: string): Promise<void>
  /** مسح نهائي من القاعدة — للمدير، ومش بيرجع */
  purgeRecord(entity: DeletableEntity, id: string): Promise<void>
  /** اللي لسه في السلة */
  listDeleted(): Promise<DeletedRecord[]>
  saveMember(m: Omit<FamilyMember, 'id'> & { id?: string }): Promise<void>
  removeMember(id: string): Promise<void>
  addAssessment(a: Omit<Assessment, 'id' | 'created_at'>): Promise<void>
  addDocument(familyId: string, kind: string, file: File, sensitive: boolean): Promise<DocumentRec>
  documentUrl(doc: DocumentRec): Promise<string>
  removeDocument(id: string, note: string): Promise<void>
  /**
   * الحالات ومستنداتها للتنزيل المجمّع: حالات بعينها، أو كل اللي بيطابق فلتر القايمة
   * (من غير صفحات). كل واحد بياخد اللي مسموحله يشوفه بس — الصلاحيات من القاعدة.
   */
  familyDocuments(sel: { ids: string[] } | { filter: FamilyFilter }): Promise<FamilyDocs[]>
  /** محتوى الملف نفسه — قراية بس */
  documentBlob(doc: DocumentRec): Promise<Blob>
  /** تسجيل التنزيل المجمّع في سجل التدقيق (الملفات فيها أرقام قومية) */
  logDocumentsExport(e: { scope: string; families: number; files: number; failed: number }): Promise<void>

  // اللجنة
  submitForApproval(familyId: string, summary: string, urgent: boolean): Promise<void>
  listRequests(status: 'open' | 'closed'): Promise<ApprovalRequest[]>
  castVote(requestId: string, vote: VoteChoice, note: string): Promise<void>
  withdrawRequest(requestId: string, note: string): Promise<void>
  committeeSize(): Promise<number>

  // المتطوعين والمهام
  listVolunteers(): Promise<Volunteer[]>
  saveVolunteer(v: Omit<Volunteer, 'id'> & { id?: string }): Promise<void>
  listTasks(f: { assignee_id?: string; status?: TaskStatus | 'open' | ''; family_id?: string }): Promise<Task[]>
  saveTask(t: Partial<Task> & { title: string }): Promise<void>
  updateTaskStatus(id: string, status: TaskStatus, note?: string): Promise<void>

  // الاستيراد
  importFamilies(fileName: string, rows: ImportRow[], skipDuplicates: boolean): Promise<ImportResult>
  listImportBatches(): Promise<ImportBatch[]>

  // المتبرعين والتحصيل (المرحلة ٢)
  /** الكشف: بيولّد استحقاقات الشهر الحالي وما قبله لوحده قبل ما يعرض */
  listDonors(period: string, q?: string): Promise<DonorRow[]>
  saveDonor(d: DonorInput): Promise<string>
  /** يولّد استحقاقات الشهر للتعهدات النشطة — تتنادى أكتر من مرة من غير تكرار */
  generateMonthDues(period: string): Promise<number>
  monthSummary(period: string): Promise<MonthSummary>
  /**
   * period: الدفعة عن أنهي شهر (متأخر/حالي/مقدّم) — فاضي = تبرع زيادة أو لمرة واحدة.
   * donor_id فاضي = حد مش متسجّل، ولازم source.
   */
  recordDonation(d: {
    donor_id: string | null; amount: number; method: PayMethod
    period?: string | null; received_at?: string; fund_id?: string | null
    source?: string | null; note?: string | null
  }): Promise<string>
  cancelDonation(id: string, reason: string): Promise<void>
  waiveDue(dueId: string, note: string): Promise<void>
  unwaiveDue(dueId: string): Promise<void>
  listDonations(period: string): Promise<(Donation & { donor_name: string })[]>
  getReceipt(donationId: string): Promise<Receipt | null>
  /** كل الشهور اللي على المتبرع وكل دفعة دفعها */
  donorStatement(donorId: string): Promise<DonorStatement>
  listFunds(): Promise<Fund[]>
  /** مصروف عام (مش مساعدة أسرة) — بيخصم من الصندوق */
  recordExpense(e: { fund_id: string; amount: number; purpose: string; payee?: string | null; paid_at?: string; note?: string | null }): Promise<string>
  cancelExpense(id: string, reason: string): Promise<void>
  /** كل اللي دخل وخرج في شهر، ومنين ولمين */
  moneyMoves(period: string): Promise<MoneyMoves>

  // المساعدات الشهرية (المرحلة ٣)
  /** استحقاقات الشهر لكل الأسر، مع خطتها وبياناتها */
  listAid(period: string, q?: string): Promise<AidRow[]>
  /** خطة الأسرة الحالية وسجل تسليماتها */
  familyAid(familyId: string): Promise<{ plan: AidPlan | null; dues: AidDue[] }>
  saveAidPlan(p: AidPlanInput): Promise<string>
  /** إيقاف المساعدة — السبب إلزامي */
  stopAidPlan(id: string, note: string): Promise<void>
  /** يولّد استحقاقات الشهر — تتنادى أكتر من مرة من غير تكرار */
  generateAidDues(period: string): Promise<number>
  /** تسجيل التسليم: مين سلّم وإمتى وكام (ناقص = الباقي كله) */
  deliverAid(dueId: string, by: string | null, note: string, amount?: number | null): Promise<void>
  /** إلغاء تسليم اتسجّل غلط — بيرجّع الفلوس للصندوق */
  cancelAidDelivery(dueId: string, reason: string): Promise<void>
  /** مساعدة لمرة واحدة: مش كل حالة ليها استحقاق شهري */
  addOneOffAid(p: { family_id: string; aid_type: AidType; amount: number; note?: string | null; on_date?: string }): Promise<string>
  /** ماتسلّمتش — بسبب مكتوب */
  failAid(dueId: string, note: string): Promise<void>
  aidSummary(period: string): Promise<AidSummary>

  // المساعدات الشهرية (المرحلة ٣)
  /** استحقاقات الشهر لكل الأسر، مع خطتها وبياناتها */
  listAid(period: string, q?: string): Promise<AidRow[]>
  /** خطة الأسرة الحالية وسجل تسليماتها */
  familyAid(familyId: string): Promise<{ plan: AidPlan | null; dues: AidDue[] }>
  saveAidPlan(p: AidPlanInput): Promise<string>
  /** إيقاف المساعدة — السبب إلزامي */
  stopAidPlan(id: string, note: string): Promise<void>
  /** يولّد استحقاقات الشهر — تتنادى أكتر من مرة من غير تكرار */
  generateAidDues(period: string): Promise<number>
  /** تسجيل التسليم: مين سلّم وإمتى */
  deliverAid(dueId: string, by: string | null, note: string): Promise<void>
  /** ماتسلّمتش — بسبب مكتوب */
  failAid(dueId: string, note: string): Promise<void>
  aidSummary(period: string): Promise<AidSummary>

  // المخزن والموارد (المرحلة ٤)
  /** الأصناف وأرصدتها في المخزن */
  listStock(): Promise<StoreItem[]>
  /** سجل الحركة بالأسماء: لصنف، أو لأسرة، أو لشهر — والملغي متعلّم مش مخفي */
  stockMoves(f: { item_id?: string; family_id?: string; period?: string }): Promise<StockMove[]>
  saveItem(i: ItemInput): Promise<string>
  /** استلام تبرع عيني — المصدر متبرع مسجّل أو اسم مكتوب */
  stockIn(p: { item_id: string; qty: number; donor_id?: string | null; source?: string | null; note?: string | null; value?: number | null; on?: string | null }): Promise<string>
  /** صرف من المخزن — لأسرة مسجّلة أو لجهة/شخص بالاسم، واحد منهم لازم */
  stockOut(p: { item_id: string; qty: number; family_id?: string | null; recipient?: string | null; note?: string | null; on?: string | null }): Promise<string>
  cancelStockMove(moveId: string, reason: string): Promise<void>
  /** ملخص الموارد: فلوس وعيني */
  resources(): Promise<ResourcesSummary>
  /** المساحة المستخدمة في التخزين */
  storageUsage(): Promise<StorageUsage>
  /** توثيق تسليم مساعدة بصورة */
  attachAidProof(dueId: string, file: File): Promise<void>
  /** مستندات مربوطة باستحقاق مساعدة */
  aidProofs(dueId: string): Promise<DocumentRec[]>

  /** كل الحالات اللي المستخدم يشوفها بأفرادها وخطتها وآخر مساعدة — أساس التقرير المخصص */
  reportFamilies(): Promise<ReportFamily[]>
  /** تقرير المتبرعين: كل التبرعات الغير ملغاة في الفترة (تاريخ YYYY-MM-DD، شاملة الطرفين) */
  donorsReport(from: string, to: string): Promise<DonorReportRow[]>

  /** بيانات التقرير الشهري */
  monthReport(period: string): Promise<MonthReport>

  // لوحة التحكم
  dashboard(): Promise<DashboardStats>
}

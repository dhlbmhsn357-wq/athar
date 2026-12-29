import { needScore } from '../needScore'
import { compareAid, isAidSort } from '../aidSort'
import { arNorm, toLatinDigits } from '../arabic'
import { compressImage } from '../image'
import { addMonths, cairoDate, cairoPeriod, daysInMonth, thisMonth, today } from '../period'
import { canEditFamily, canSeeFamily, hasRole, supervisedAreas, type FamilyAccess } from '../permissions'
import type {
  AppUser, ApprovalRequest, Area, DashboardStats, DocumentRec, Duplicate, Family, FamilyDocs, FamilyFilter, FamilyFull,
  FamilyInput, FamilyStatus, ImportResult, ImportRow, Settings, Task, VoteChoice,
  DonorInput, DonorRow, MonthReport, MonthSummary, Receipt,
  DeletableEntity, DeletedRecord, ReportFamily, DonorReportRow,
  AidPlanInput, AidRow, AidSummary, AidType,
  ItemInput, ResourcesSummary, StoreItem,
  DonorStatement, MoneyMove, Pledge, PledgeDue, StockMove,
} from '../types'
import { matchesStage } from '../education'
import { normalizeUsername, passwordError, usernameError } from '../accounts'
import type { MemberUpdate, NewMember } from '../types'
import { buildEmptyState, DEMO_FUNDS, mergeSample, type DemoDonation, type DemoState } from './demoSeed'
import type { Repo } from './repo'

const KEY = 'athar-demo-v2'
const uid = () => Math.random().toString(36).slice(2, 10)
const nowISO = () => new Date().toISOString()
const todayISO = () => nowISO().slice(0, 10)
const delay = () => new Promise((r) => setTimeout(r, 60))

function load(): DemoState {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const s = JSON.parse(raw) as DemoState
      if (s.version >= 2 && s.version <= 8) return migrate(s)
    }
  } catch { /* storage unavailable: fall back to fresh state */ }
  return buildEmptyState()
}

/**
 * ترحيل حالة محفوظة من نسخة أقدم: بنضيف اللي ناقص بس ومابنلمسش
 * أي بيانات موجودة. (٣ المتبرعين، ٤ المحذوفات، ٥ طريقة الاعتماد، ٦ المساعدات.)
 */
function migrate(s: DemoState): DemoState {
  // ٨: التعهد بقى بشهر بداية، والتبرعات بصندوق، والمساعدات بتكتب صرف،
  // والمخزن بيوم الحركة واللي اتصرفله، والملغي بيفضل متعلّم
  type Old = { start_date?: string }
  // زي 0025: البداية = أقدم شهر اتولّد فعلًا، وإلا الشهر الحالي — مانخترعش متأخرات
  const firstDue = (pid: string) => (s.dues ?? []).filter((d) => d.pledge_id === pid).map((d) => d.period).sort()[0]
  const pledges = (s.pledges ?? []).map((p) => {
    if (p.start_period) return p
    const old = ((p as Old).start_date ?? '').slice(0, 7)
    return { ...p, start_period: firstDue(p.id) ?? (old > thisMonth() ? old : thisMonth()) }
  })
  const funds = s.funds?.length ? s.funds : DEMO_FUNDS
  const fundOf = (kind: string) => funds.find((x) => x.kind === kind)?.id ?? funds[1].id
  const donations = (s.donations ?? []).map((d) => {
    const alloc = (s.allocations ?? []).find((a) => a.donation_id === d.id)
    const due = alloc && (s.dues ?? []).find((x) => x.id === alloc.due_id)
    const pl = due && pledges.find((p) => p.id === due.pledge_id)
    return { ...d, fund_id: d.fund_id ?? fundOf(pl?.money_type ?? 'sadaqa') }
  })
  const disb = s.disb ?? (s.aidDues ?? []).filter((d) => d.paid_amount > 0).map((d) => ({
    id: `ds-${d.id}`, fund_id: fundOf('sadaqa'), amount: d.paid_amount, kind: 'monthly_aid' as const,
    family_id: d.family_id, aid_due_id: d.id, payee_name: null, purpose: null, note: null,
    paid_at: d.delivered_at ?? new Date().toISOString(), cancelled_reason: null,
  }))
  type OldMove = { moved_on?: string; recipient_name?: string | null; cancelled?: boolean; created_by?: string | null }
  const moves = (s.moves ?? []).map((m) => ({
    ...m,
    moved_on: (m as OldMove).moved_on ?? m.created_at.slice(0, 10),
    recipient_name: (m as OldMove).recipient_name ?? null,
    cancelled: (m as OldMove).cancelled ?? false,
    created_by: (m as OldMove).created_by ?? null,
  }))
  return {
    ...s,
    version: 8,
    pledges, donations, funds, disb, moves,
    trash: s.trash ?? [],
    items: s.items ?? [],
    aidPlans: s.aidPlans ?? [],
    aidDues: s.aidDues ?? [],
    donors: s.donors ?? [],
    dues: s.dues ?? [],
    allocations: s.allocations ?? [],
    receiptSeq: s.receiptSeq ?? 0,
    settings: { ...s.settings, org_name: s.settings?.org_name ?? 'الجمعية الخيرية', approval_mode: s.settings?.approval_mode ?? 'committee', doc_kinds: s.settings?.doc_kinds ?? [] },
  }
}

export class DemoRepo implements Repo {
  readonly mode = 'demo' as const
  private s: DemoState = load()

  private save() {
    try {
      // المستندات (data URLs) ممكن تكون كبيرة — نحفظ من غيرها لو المساحة خلصت
      localStorage.setItem(KEY, JSON.stringify(this.s))
    } catch {
      try { localStorage.setItem(KEY, JSON.stringify({ ...this.s, documents: this.s.documents.map((d) => ({ ...d, data_url: undefined })) })) } catch { /* ignore */ }
    }
  }

  private me(): AppUser {
    const u = this.s.users.find((x) => x.id === this.s.session)
    if (!u) throw new Error('سجّل الدخول الأول')
    if (!u.is_active) throw new Error('الحساب ده موقوف')
    return u
  }

  private admin() {
    const u = this.me()
    if (!hasRole(u, 'admin')) throw new Error('إدارة الأعضاء للمدير بس')
    return u
  }

  private checkNewAccount(username: string, password: string) {
    const ue = usernameError(username) ?? passwordError(password)
    if (ue) throw new Error(ue)
    if (this.s.users.some((x) => x.username === normalizeUsername(username))) throw new Error('اسم المستخدم ده محجوز — اختار اسم تاني')
  }

  private access(u: AppUser): FamilyAccess {
    const assigned = new Set<string>()
    for (const t of this.s.tasks) if (t.assignee_id === u.id && t.family_id) assigned.add(t.family_id)
    for (const a of this.s.assessments) if (a.researcher_id === u.id) assigned.add(a.family_id)
    return { assigned }
  }

  private visible(u: AppUser) {
    const acc = this.access(u)
    return this.s.families.filter((f) => canSeeFamily(u, f, this.s.areas, acc))
  }

  private log(family_id: string, action: string, detail: string) {
    this.s.history.push({ family_id, at: nowISO(), user_id: this.s.session, action, detail })
  }

  private recompute(f: Family) {
    const orphans = this.s.members.filter((m) => m.family_id === f.id && m.is_orphan).length
    f.members_count = Math.max(1, this.s.members.filter((m) => m.family_id === f.id).length)
    f.need_score = needScore({ ...f, orphans }, this.s.categories).total
  }

  // ---------- الدخول ----------
  async needsSetup() { return !this.s.users.some((u) => hasRole(u, 'admin')) }

  async registerAdmin(m: { full_name: string; username: string; password: string }) {
    if (!(await this.needsSetup())) throw new Error('حساب المدير اتعمل قبل كده — سجّل دخول')
    this.checkNewAccount(m.username, m.password)
    const u: AppUser = {
      id: `u-${uid()}`, full_name: m.full_name.trim(), username: normalizeUsername(m.username),
      phone: null, area_id: null, is_active: true, roles: [{ role: 'admin', area_id: null }],
    }
    this.s.users.push(u)
    this.s.passwords[u.id] = m.password
    this.s.session = u.id
    this.save()
    return u
  }

  async currentUser() {
    const u = this.s.users.find((x) => x.id === this.s.session)
    return u && u.is_active ? u : null
  }

  async signIn(username: string, password: string) {
    await delay()
    const u = this.s.users.find((x) => x.username === normalizeUsername(username))
    if (!u || this.s.passwords[u.id] !== password) throw new Error('اسم المستخدم أو كلمة السر مش صح')
    if (!u.is_active) throw new Error('الحساب ده موقوف — كلّم مدير الجمعية')
    this.s.session = u.id
    this.save()
    return u
  }

  async signOut() { this.s.session = null; this.save() }

  // ---------- الأعضاء ----------
  async createMember(m: NewMember) {
    this.admin()
    this.checkNewAccount(m.username, m.password)
    if (!m.full_name.trim()) throw new Error('اكتب اسم العضو')
    const id = `u-${uid()}`
    this.s.users.push({
      id, full_name: m.full_name.trim(), username: normalizeUsername(m.username), phone: m.phone,
      area_id: null, is_active: true, roles: m.roles,
    })
    this.s.passwords[id] = m.password
    this.save()
    return id
  }

  async updateMember(id: string, m: MemberUpdate) {
    const me = this.admin()
    if (id === me.id && (!m.is_active || !m.roles.some((r) => r.role === 'admin'))) throw new Error('مينفعش توقف حسابك أو تشيل منه صلاحية المدير')
    const u = this.s.users.find((x) => x.id === id)!
    Object.assign(u, { full_name: m.full_name.trim(), phone: m.phone, is_active: m.is_active, roles: m.roles })
    this.save()
  }

  async resetPassword(id: string, password: string) {
    this.admin()
    const e = passwordError(password)
    if (e) throw new Error(e)
    this.s.passwords[id] = password
    this.save()
  }

  async loadSampleData() {
    this.admin()
    this.s = mergeSample(this.s)
    this.save()
  }

  async resetDemo() {
    this.s = buildEmptyState()
    try { localStorage.removeItem(KEY) } catch { /* ignore */ }
    this.save()
  }

  // ---------- المرجعيات ----------
  async listAreas() { return this.s.areas }
  async saveArea(a: Partial<Area> & { name: string }) {
    if (!hasRole(this.me(), 'admin')) throw new Error('تعديل المناطق للمدير فقط')
    if (a.id) {
      const x = this.s.areas.find((y) => y.id === a.id)!
      Object.assign(x, a); this.save(); return x
    }
    const x: Area = { id: `a-${uid()}`, name: a.name, parent_id: a.parent_id ?? null }
    this.s.areas.push(x); this.save(); return x
  }
  async listCategories() { return this.s.categories }
  async saveCategory(name: string, id?: string) {
    if (!hasRole(this.me(), 'admin')) throw new Error('إضافة التصنيفات للمدير بس')
    const nm = name.trim()
    if (!nm) throw new Error('اكتب اسم التصنيف')
    if (nm.length > 40) throw new Error('اسم التصنيف طويل — خليه أقصر')
    if (this.s.categories.some((c) => c.id !== id && arNorm(c.name) === arNorm(nm))) {
      throw new Error('فيه تصنيف بنفس الاسم بالفعل')
    }
    if (id) {
      const c = this.s.categories.find((x) => x.id === id)
      if (!c) throw new Error('التصنيف مش موجود')
      c.name = nm
    } else {
      this.s.categories.push({ id: `cat-${uid()}`, code: `c_${uid()}`, name: nm })
      id = this.s.categories[this.s.categories.length - 1].id
    }
    this.save()
    return id
  }
  async getSettings() { return this.s.settings }
  async saveSettings(st: Settings) {
    if (!hasRole(this.me(), 'admin')) throw new Error('الإعدادات للمدير فقط')
    this.s.settings = st; this.save()
  }
  async listUsers() { return this.s.users }

  // ---------- الحالات ----------
  async listFamilies(f: FamilyFilter) {
    await delay()
    let rows = this.filterFamilies(f)
    const sort = f.sort
    if (isAidSort(sort)) {
      const aid = (id: string) => this.s.aidPlans.find((p) => p.family_id === id && p.status === 'active' && p.start_date !== p.end_date)?.amount
      rows = rows.map((x) => ({ ...x, monthly_aid: aid(x.id) ?? null })).sort((a, b) => compareAid(sort, a.monthly_aid, b.monthly_aid))
    }
    const size = f.pageSize ?? 25
    const page = f.page ?? 0
    return { rows: rows.slice(page * size, page * size + size), total: rows.length }
  }

  /** فلتر القايمة — نفسه للعرض وللتنزيل */
  private filterFamilies(f: FamilyFilter) {
    let rows = this.visible(this.me())
    if (f.q) {
      const raw = toLatinDigits(f.q).trim()
      const name = arNorm(raw)
      const digits = raw.replace(/\D/g, '')
      rows = rows.filter((x) =>
        (!!name && (arNorm(`${x.head_name} ${x.spouse_name ?? ''}`).includes(name) || x.code.toLowerCase().includes(name)
          || this.s.members.some((k) => k.family_id === x.id && arNorm(k.name).includes(name))))
        || (digits.length >= 3 && ((x.national_id ?? '').includes(digits) || (x.spouse_national_id ?? '').includes(digits)
          || this.s.members.some((k) => k.family_id === x.id && (k.national_id ?? '').includes(digits))
          || x.phones.some((p) => p.includes(digits)))))
    }
    if (f.children) {
      const rel = f.children === 'boys' ? 'ابن' : 'ابنة'
      rows = rows.filter((x) => this.s.members.some((k) => k.family_id === x.id && k.relation === rel))
    }
    if (f.education) {
      const stage = f.education
      rows = rows.filter((x) => this.s.members.some((k) => k.family_id === x.id && matchesStage(k, [stage], f.children)))
    }
    if (f.area_id) {
      const sub = new Set([f.area_id, ...this.s.areas.filter((a) => a.parent_id === f.area_id).map((a) => a.id)])
      rows = rows.filter((x) => x.area_id && sub.has(x.area_id))
    }
    const cats = f.category_ids?.filter(Boolean) ?? []
    if (cats.length) rows = rows.filter((x) => x.category_ids.some((c) => cats.includes(c)))
    if (f.status) rows = rows.filter((x) => x.status === f.status)
    const sort = f.sort ?? 'need'
    return [...rows].sort((a, b) =>
      sort === 'need' ? b.need_score - a.need_score
        : sort === 'name' ? a.head_name.localeCompare(b.head_name, 'ar')
          : b.created_at.localeCompare(a.created_at))
  }

  async getFamily(id: string): Promise<FamilyFull | null> {
    await delay()
    const u = this.me()
    const f = this.s.families.find((x) => x.id === id)
    if (!f || !canSeeFamily(u, f, this.s.areas, this.access(u))) return null
    const sensitiveOk = hasRole(u, 'admin', 'committee', 'researcher')
    return {
      ...f,
      members: this.s.members.filter((m) => m.family_id === id).map((m) => (sensitiveOk ? m : { ...m, health_note: null })),
      assessments: this.s.assessments.filter((a) => a.family_id === id).sort((a, b) => b.visit_date.localeCompare(a.visit_date)),
      documents: this.s.documents.filter((d) => d.owner_id === id && (sensitiveOk || !d.is_sensitive)),
      history: this.s.history.filter((h) => h.family_id === id).sort((a, b) => b.at.localeCompare(a.at)),
      open_request: this.s.requests.find((r) => r.entity_id === id && r.status === 'open') ?? null,
    }
  }

  async saveFamily(input: FamilyInput) {
    const u = this.me()
    const { members, ...data } = input
    if (data.id) {
      const f = this.s.families.find((x) => x.id === data.id)
      if (!f || !canEditFamily(u, f, this.s.areas, this.access(u))) throw new Error('ليس لديك صلاحية تعديل هذه الحالة')
      Object.assign(f, data)
      this.recompute(f)
      this.log(f.id, 'update', 'تعديل بيانات الحالة')
      this.save()
      return f.id
    }
    if (!hasRole(u, 'admin', 'supervisor', 'researcher')) throw new Error('ليس لديك صلاحية تسجيل حالات')
    const dups = await this.findDuplicates(data.national_id, data.phones)
    if (dups.some((d) => d.match === 'national_id')) throw new Error(`الرقم القومي مسجّل قبل كده في الحالة ${dups[0].code}`)
    this.s.seq++
    const id = `f-${uid()}`
    const f: Family = {
      ...data, id, code: `F-${String(this.s.seq).padStart(5, '0')}`, need_score: 0, status: 'new',
      status_note: null, next_review_at: null, created_at: nowISO(), created_by: u.id,
    }
    this.s.families.push(f)
    members.forEach((m) => this.s.members.push({ ...m, id: `m-${uid()}`, family_id: id }))
    this.recompute(f)
    this.log(id, 'create', 'تسجيل الحالة')
    this.save()
    return id
  }

  async setFamilyStatus(id: string, status: FamilyStatus, note: string) {
    const u = this.me()
    const f = this.s.families.find((x) => x.id === id)!
    if (!canEditFamily(u, f, this.s.areas, this.access(u))) throw new Error('ليس لديك صلاحية')
    if (!note.trim()) throw new Error('لازم تكتب سبب تغيير حالة الملف')
    if (['approved', 'rejected', 'pending_approval'].includes(status) && !hasRole(u, 'admin')) {
      throw new Error('الاعتماد والرفض من خلال اللجنة بس')
    }
    if (this.s.requests.some((r) => r.entity_id === id && r.status === 'open')) {
      throw new Error('الحالة مرفوعة للجنة — اسحب الطلب الأول')
    }
    f.status = status
    f.status_note = note.trim()
    if (status !== 'approved') f.next_review_at = null
    this.log(id, 'status', `تغيير الحالة إلى: ${statusText(status)}${note ? ` — ${note}` : ''}`)
    this.save()
  }

  /**
   * قرار مباشر على حالة من غير تصويت — للمدير بس ولما تكون طريقة
   * الاعتماد "direct". القرار بيتسجّل كطلب متقرر عشان السجل يفضل كامل.
   */
  async decideFamily(id: string, approved: boolean, note: string) {
    const u = this.me()
    if (!hasRole(u, 'admin')) throw new Error('الاعتماد المباشر للمدير بس')
    if (this.s.settings.approval_mode !== 'direct') {
      throw new Error('الاعتماد دلوقتي بتصويت اللجنة — غيّره من الإعدادات لو عايز قرار مباشر')
    }
    if (!note.trim()) throw new Error('اكتب سبب القرار')
    const fam = this.s.families.find((x) => x.id === id)
    if (!fam) throw new Error('الحالة مش موجودة')
    if (approved && fam.status === 'approved') throw new Error('الحالة معتمدة بالفعل')
    if (!approved && fam.status === 'rejected') throw new Error('الحالة مرفوضة بالفعل')

    const verb = approved ? 'اعتمدها المدير' : 'رفضها المدير'
    const open = this.s.requests.find((r) => r.entity_id === id && r.status === 'open')
    if (open) {
      open.status = approved ? 'approved' : 'rejected'
      open.decided_at = nowISO()
      open.summary = `${open.summary ? `${open.summary} · ` : ''}${verb}: ${note.trim()}`
    } else {
      this.s.requests.push({
        id: `rq-${uid()}`, entity_type: 'family', entity_id: id,
        title: `قرار مباشر: ${fam.head_name}`, summary: note.trim(), amount: null,
        is_urgent: false, required_votes: 0, status: approved ? 'approved' : 'rejected',
        decided_at: nowISO(), opened_by: u.id, created_at: nowISO(), votes: [],
      })
    }

    fam.status = approved ? 'approved' : 'rejected'
    fam.status_note = `${verb}: ${note.trim()}`
    fam.next_review_at = approved
      ? new Date(Date.now() + (this.s.settings.review_months || 6) * 30 * 864e5).toISOString().slice(0, 10)
      : null
    this.log(id, 'status', `${verb}: ${note.trim()}`)
    this.save()
  }

  /**
   * الحذف في الإنتاج ناعم (deleted_at) والسطر بيفضل في القاعدة.
   * هنا بنشيل الصفوف من الحالة وبنحطها في السلة بنفس الشكل، فالاسترجاع
   * بيرجّعها زي ما كانت والشاشات ما تحتاجش تفلتر أي حاجة.
   */
  async deleteRecord(entity: DeletableEntity, id: string, note: string) {
    const u = this.me()
    if (!hasRole(u, 'admin')) throw new Error('الحذف للمدير بس')
    if (!note.trim()) throw new Error('اكتب سبب الحذف')

    const rows: Record<string, unknown[]> = {}
    const take = <T>(key: keyof DemoState, list: T[], pick: (x: T) => boolean): T[] => {
      const hit = list.filter(pick)
      if (hit.length) rows[key as string] = [...(rows[key as string] ?? []), ...hit]
      return list.filter((x) => !pick(x))
    }
    let label = ''

    switch (entity) {
      case 'family': {
        const f = this.s.families.find((x) => x.id === id)
        if (!f) throw new Error('الحالة مش موجودة')
        if (this.s.requests.some((r) => r.entity_id === id && r.status === 'open')) {
          throw new Error('الحالة مرفوعة للجنة — اسحب الطلب الأول')
        }
        label = `حالة ${f.code} — ${f.head_name}`
        this.log(id, 'deleted', `اتحذفت: ${note.trim()}`)
        this.s.families = take('families', this.s.families, (x) => x.id === id)
        this.s.members = take('members', this.s.members, (m) => m.family_id === id)
        this.s.assessments = take('assessments', this.s.assessments, (a) => a.family_id === id)
        break
      }
      case 'donor': {
        const d = this.s.donors.find((x) => x.id === id)
        if (!d) throw new Error('المتبرع مش موجود')
        label = `متبرع — ${d.name}`
        this.s.donors = take('donors', this.s.donors, (x) => x.id === id)
        this.s.pledges = take('pledges', this.s.pledges, (p) => p.donor_id === id)
        break
      }
      case 'member': {
        if (id === u.id) throw new Error('مينفعش تحذف حسابك انت')
        const m = this.s.users.find((x) => x.id === id)
        if (!m) throw new Error('العضو مش موجود')
        const admins = this.s.users.filter((x) => x.id !== id && x.is_active && x.roles.some((r) => r.role === 'admin'))
        if (!admins.length) throw new Error('ده آخر مدير — عيّن مدير تاني الأول')
        if (this.s.tasks.some((t) => t.assignee_id === id && t.status !== 'done' && t.status !== 'cancelled')) {
          throw new Error('عليه مهام مفتوحة — حوّلها لحد تاني الأول')
        }
        label = `عضو — ${m.full_name}`
        this.s.users = take('users', this.s.users, (x) => x.id === id)
        this.s.volunteers = take('volunteers', this.s.volunteers, (v) => v.profile_id === id)
        break
      }
      case 'volunteer': {
        const v = this.s.volunteers.find((x) => x.id === id)
        if (!v) throw new Error('المتطوع مش موجود')
        label = `متطوع — ${this.s.users.find((x) => x.id === v.profile_id)?.full_name ?? ''}`
        this.s.volunteers = take('volunteers', this.s.volunteers, (x) => x.id === id)
        break
      }
      case 'task': {
        const t = this.s.tasks.find((x) => x.id === id)
        if (!t) throw new Error('المهمة مش موجودة')
        label = `مهمة — ${t.title}`
        this.s.tasks = take('tasks', this.s.tasks, (x) => x.id === id)
        break
      }
      case 'assessment': {
        const a = this.s.assessments.find((x) => x.id === id)
        if (!a) throw new Error('البحث مش موجود')
        label = `بحث ميداني — ${a.visit_date}`
        this.s.assessments = take('assessments', this.s.assessments, (x) => x.id === id)
        break
      }
      case 'category': {
        const c = this.s.categories.find((x) => x.id === id)
        if (!c) throw new Error('التصنيف مش موجود')
        if (this.s.families.some((x) => x.category_ids.includes(id))) {
          throw new Error('فيه حالات متصنّفة بيه — غيّر تصنيفها الأول')
        }
        label = `تصنيف — ${c.name}`
        this.s.categories = take('categories', this.s.categories, (x) => x.id === id)
        break
      }
      case 'area': {
        const a = this.s.areas.find((x) => x.id === id)
        if (!a) throw new Error('المنطقة مش موجودة')
        if (this.s.families.some((x) => x.area_id === id)) throw new Error('فيه حالات في المنطقة دي — انقلها الأول')
        if (this.s.areas.some((x) => x.parent_id === id)) throw new Error('فيه مناطق فرعية تحتها — احذفها الأول')
        label = `منطقة — ${a.name}`
        this.s.areas = take('areas', this.s.areas, (x) => x.id === id)
        break
      }
      case 'item': {
        const it = this.s.items.find((x) => x.id === id)
        if (!it) throw new Error('الصنف مش موجود')
        if (this.stockOf(id) > 0) throw new Error('لسه فيه كمية في المخزن — اصرفها الأول')
        label = `صنف — ${it.name}`
        this.s.items = take('items', this.s.items, (x) => x.id === id)
        break
      }
      case 'document': {
        const d = this.s.documents.find((x) => x.id === id)
        if (!d) throw new Error('المستند مش موجود')
        label = `مستند ${d.kind}`
        this.s.documents = take('documents', this.s.documents, (x) => x.id === id)
        break
      }
    }

    this.s.trash = [{ entity, row_id: id, label, note: note.trim(), deleted_at: nowISO(), deleted_by_name: u.full_name, rows }, ...this.s.trash]
    this.save()
  }

  async purgeRecord(entity: DeletableEntity, id: string) {
    if (!hasRole(this.me(), 'admin')) throw new Error('المسح النهائي للمدير بس')
    if (entity === 'member') throw new Error('الأعضاء مابيتمسحوش نهائي — اسمهم مربوط بالتصويت وسجل التدقيق')
    const i = this.s.trash.findIndex((t) => t.entity === entity && t.row_id === id)
    if (i < 0) throw new Error('السجل ده مش في المحذوفات')
    if (entity === 'donor' && this.s.donations.some((x) => x.donor_id === id)) {
      throw new Error('فيه تبرعات مسجّلة من المتبرع ده — مينفعش يتمسح')
    }
    // الصفوف المحفوظة في السلة بتتشال خالص
    this.s.trash = this.s.trash.filter((_, n) => n !== i)
    this.save()
  }

  async restoreRecord(entity: DeletableEntity, id: string) {
    if (!hasRole(this.me(), 'admin')) throw new Error('الاسترجاع للمدير بس')
    const i = this.s.trash.findIndex((t) => t.entity === entity && t.row_id === id)
    if (i < 0) throw new Error('السجل ده مش في المحذوفات')
    const t = this.s.trash[i]
    for (const [key, list] of Object.entries(t.rows)) {
      const target = this.s[key as keyof DemoState] as unknown[]
      if (Array.isArray(target)) target.push(...list)
    }
    this.s.trash = this.s.trash.filter((_, n) => n !== i)
    this.save()
  }

  async listDeleted(): Promise<DeletedRecord[]> {
    await delay()
    if (!hasRole(this.me(), 'admin')) return []
    return this.s.trash.map(({ rows: _rows, ...r }) => r)
  }

  async findDuplicates(nationalId: string | null, phones: string[], excludeId?: string): Promise<Duplicate[]> {
    const ps = new Set(phones.filter(Boolean))
    const out: Duplicate[] = []
    for (const f of this.s.families) {
      if (f.id === excludeId) continue
      if (nationalId && f.national_id === nationalId) out.push({ id: f.id, code: f.code, head_name: f.head_name, match: 'national_id' })
      else if (f.phones.some((p) => ps.has(p))) out.push({ id: f.id, code: f.code, head_name: f.head_name, match: 'phone' })
      if (out.length >= 10) break
    }
    return out
  }

  async saveMember(m: Parameters<Repo['saveMember']>[0]) {
    const f = this.s.families.find((x) => x.id === m.family_id)!
    const u = this.me()
    if (!canEditFamily(u, f, this.s.areas, this.access(u))) throw new Error('ليس لديك صلاحية')
    if (m.id) Object.assign(this.s.members.find((x) => x.id === m.id)!, m)
    else this.s.members.push({ ...m, id: `m-${uid()}` })
    this.recompute(f)
    this.log(f.id, 'member', m.id ? `تعديل بيانات فرد: ${m.name}` : `إضافة فرد: ${m.name}`)
    this.save()
  }
  async removeMember(id: string) {
    const m = this.s.members.find((x) => x.id === id)!
    this.s.members = this.s.members.filter((x) => x.id !== id)
    const f = this.s.families.find((x) => x.id === m.family_id)!
    this.recompute(f)
    this.log(f.id, 'member', `حذف فرد: ${m.name}`)
    this.save()
  }

  async addAssessment(a: Parameters<Repo['addAssessment']>[0]) {
    const f = this.s.families.find((x) => x.id === a.family_id)!
    this.s.assessments.push({ ...a, id: `as-${uid()}`, created_at: nowISO(), score: f.need_score })
    if (f.status === 'new') f.status = 'researching'
    this.s.tasks.filter((t) => t.family_id === f.id && t.type === 'research' && t.assignee_id === a.researcher_id && t.status !== 'done')
      .forEach((t) => { t.status = 'done'; t.done_at = nowISO(); t.done_note = 'تم البحث' })
    this.log(f.id, 'assessment', 'بحث اجتماعي ميداني')
    this.save()
  }

  async addDocument(familyId: string, kind: string, file: File, sensitive: boolean): Promise<DocumentRec> {
    const dataUrl = file.size < 1_500_000
      ? await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(file) })
      : undefined
    const d: DocumentRec = {
      id: `d-${uid()}`, owner_id: familyId, kind, file_name: file.name, storage_path: `demo/${file.name}`,
      is_sensitive: sensitive, created_at: nowISO(), created_by: this.s.session, data_url: dataUrl, size_bytes: file.size,
    }
    this.s.documents.push(d)
    this.log(familyId, 'document', `رفع مستند: ${file.name}`)
    this.save()
    return d
  }
  async removeDocument(id: string, note: string) {
    const u = this.me()
    if (!note.trim()) throw new Error('اكتب سبب الإزالة')
    const d = this.s.documents.find((x) => x.id === id)
    if (!d) throw new Error('المستند مش موجود')
    const f = this.s.families.find((x) => x.id === d.owner_id)
    if (!hasRole(u, 'admin') && !(f && canEditFamily(u, f, this.s.areas, this.access(u)))) {
      throw new Error('مش من صلاحيتك تشيل المستند ده')
    }
    this.s.documents = this.s.documents.filter((x) => x.id !== id)
    this.log(d.owner_id, 'document', `إزالة مستند: ${d.file_name} — ${note.trim()}`)
    this.save()
  }

  async documentUrl(doc: DocumentRec) { return doc.data_url ?? '' }

  async familyDocuments(sel: { ids: string[] } | { filter: FamilyFilter }): Promise<FamilyDocs[]> {
    await delay()
    const u = this.me()
    const cats = 'filter' in sel ? sel.filter.category_ids?.filter(Boolean) ?? [] : []
    const fams = 'ids' in sel
      ? this.visible(u).filter((x) => sel.ids.includes(x.id))
      : this.filterFamilies(sel.filter)
    const sensitiveOk = hasRole(u, 'admin', 'committee', 'researcher')
    return fams.map((x) => ({
      id: x.id, code: x.code, head_name: x.head_name,
      // زي الإنتاج: مع الفلتر بالتصنيف بيرجع المطابق بس
      category_ids: cats.length ? x.category_ids.filter((c) => cats.includes(c)) : x.category_ids,
      documents: this.s.documents
        .filter((d) => d.owner_id === x.id && (sensitiveOk || !d.is_sensitive))
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
    }))
  }
  async documentBlob(doc: DocumentRec) {
    // النسخة التجريبية مابتحفظش الملفات بعد إعادة التحميل — بتفضل في الذاكرة بس
    if (!doc.data_url) throw new Error('الملف مش محفوظ في النسخة التجريبية')
    return (await fetch(doc.data_url)).blob()
  }
  /** النسخة التجريبية مالهاش سجل تدقيق عام */
  async logDocumentsExport() {}

  // ---------- اللجنة ----------
  private async required(urgent: boolean) {
    const q = this.s.settings.quorum
    const v = urgent ? q.urgent : q.normal
    const size = await this.committeeSize()
    if (q.mode === 'percent') return Math.max(1, Math.ceil(size * v / 100))
    // مينفعش نطلب أصوات أكتر من الأعضاء اللي يقدروا يصوّتوا
    return Math.max(1, Math.min(v, Math.max(1, size)))
  }
  async committeeSize() { return this.s.users.filter((u) => u.is_active && hasRole(u, 'committee')).length }

  async submitForApproval(familyId: string, summary: string, urgent: boolean) {
    const u = this.me()
    const f = this.s.families.find((x) => x.id === familyId)!
    const sup = supervisedAreas(u, this.s.areas)
    if (!hasRole(u, 'admin') && !(sup === 'all' || (f.area_id && sup.has(f.area_id)))) {
      throw new Error('رفع الحالة للجنة من صلاحية مشرف المنطقة أو المدير')
    }
    if (this.s.settings.approval_mode === 'direct') {
      throw new Error('الاعتماد دلوقتي بقرار المدير مباشرة — مفيش رفع للجنة')
    }
    if (f.status === 'approved') throw new Error('الحالة معتمدة بالفعل')
    if (this.s.requests.some((r) => r.entity_id === familyId && r.status === 'open')) throw new Error('الحالة دي مرفوعة للجنة بالفعل ومستنية التصويت')
    f.status = 'pending_approval'
    this.s.requests.push({
      id: `rq-${uid()}`, entity_type: 'family', entity_id: familyId, title: `اعتماد حالة: ${f.head_name}`,
      summary: summary || null, amount: null, is_urgent: urgent, required_votes: await this.required(urgent),
      status: 'open', decided_at: null, opened_by: u.id, created_at: nowISO(), votes: [],
    })
    this.log(familyId, 'submitted', urgent ? 'رُفعت للجنة (عاجل)' : 'رُفعت للجنة')
    this.save()
  }

  async listRequests(status: 'open' | 'closed') {
    await delay()
    return this.s.requests
      .filter((r) => (status === 'open' ? r.status === 'open' : r.status !== 'open'))
      .sort((a, b) => (status === 'open'
        ? Number(b.is_urgent) - Number(a.is_urgent) || a.created_at.localeCompare(b.created_at)
        : (b.decided_at ?? '').localeCompare(a.decided_at ?? '')))
  }

  async castVote(requestId: string, vote: VoteChoice, note: string) {
    const u = this.me()
    if (!hasRole(u, 'committee')) throw new Error('التصويت لأعضاء اللجنة فقط')
    const r = this.s.requests.find((x) => x.id === requestId)!
    if (r.status !== 'open') throw new Error('الطلب ده اتقفل')
    r.votes = r.votes.filter((v) => v.member_id !== u.id)
    r.votes.push({ member_id: u.id, vote, note: note || null, voted_at: nowISO() })
    this.resolve(r)
    this.save()
  }

  async withdrawRequest(requestId: string, note: string) {
    const u = this.me()
    const r = this.s.requests.find((x) => x.id === requestId)
    if (!r) throw new Error('الطلب مش موجود')
    if (r.status !== 'open') throw new Error('الطلب اتقرر خلاص')
    if (!hasRole(u, 'admin') && r.opened_by !== u.id) throw new Error('سحب الطلب للمدير أو اللي رفعه')
    if (!note.trim()) throw new Error('اكتب سبب السحب')
    r.status = 'withdrawn'; r.decided_at = nowISO()
    const f = this.s.families.find((x) => x.id === r.entity_id)
    if (f) {
      f.status = 'researching'
      f.status_note = `سحب الطلب من اللجنة: ${note.trim()}`
      this.log(f.id, 'withdrawn', f.status_note)
    }
    this.save()
  }

  private resolve(r: ApprovalRequest) {
    const yes = r.votes.filter((v) => v.vote === 'approve').length
    const no = r.votes.filter((v) => v.vote === 'reject').length
    const f = this.s.families.find((x) => x.id === r.entity_id)
    if (yes >= r.required_votes) {
      r.status = 'approved'; r.decided_at = nowISO()
      if (f) {
        f.status = 'approved'
        f.status_note = 'اعتمدتها اللجنة'
        const d = new Date(); d.setMonth(d.getMonth() + this.s.settings.review_months)
        f.next_review_at = d.toISOString().slice(0, 10)
        this.log(f.id, 'approved', `اعتمدتها اللجنة (${yes} أصوات)`)
      }
    } else if (no >= r.required_votes) {
      r.status = 'rejected'; r.decided_at = nowISO()
      if (f) { f.status = 'rejected'; f.status_note = 'رفضتها اللجنة'; this.log(f.id, 'rejected', `رفضتها اللجنة (${no} أصوات)`) }
    }
  }

  // ---------- المتطوعين والمهام ----------
  async listVolunteers() { return this.s.volunteers }
  async saveVolunteer(v: Parameters<Repo['saveVolunteer']>[0]) {
    if (!hasRole(this.me(), 'admin', 'supervisor')) throw new Error('ليس لديك صلاحية')
    if (v.id) Object.assign(this.s.volunteers.find((x) => x.id === v.id)!, v)
    else this.s.volunteers.push({ ...v, id: `v-${uid()}` })
    this.save()
  }

  async listTasks(f: Parameters<Repo['listTasks']>[0]) {
    await delay()
    const u = this.me()
    const manage = hasRole(u, 'admin', 'supervisor', 'auditor')
    return this.s.tasks
      .filter((t) => manage || t.assignee_id === u.id || t.assigned_by === u.id)
      .filter((t) => !f.assignee_id || t.assignee_id === f.assignee_id)
      .filter((t) => !f.family_id || t.family_id === f.family_id)
      .filter((t) => !f.status || (f.status === 'open' ? t.status === 'new' || t.status === 'in_progress' : t.status === f.status))
      .sort((a, b) => (a.due_at ?? '9999').localeCompare(b.due_at ?? '9999'))
  }

  async saveTask(t: Partial<Task> & { title: string }) {
    const u = this.me()
    if (!hasRole(u, 'admin', 'supervisor')) throw new Error('إسناد المهام للمدير والمشرفين')
    if (t.id) Object.assign(this.s.tasks.find((x) => x.id === t.id)!, t)
    else {
      this.s.tasks.push({
        id: `t-${uid()}`, type: 'general', details: null, assignee_id: null, assigned_by: u.id, due_at: null,
        priority: 'normal', status: 'new', family_id: null, done_note: null, done_at: null, created_at: nowISO(), ...t,
      })
      if (t.family_id) this.log(t.family_id, 'task', `مهمة: ${t.title}`)
    }
    this.save()
  }

  async updateTaskStatus(id: string, status: Task['status'], note?: string) {
    const u = this.me()
    const t = this.s.tasks.find((x) => x.id === id)!
    if (t.assignee_id !== u.id && !hasRole(u, 'admin', 'supervisor')) throw new Error('المهمة دي مش مسندة لك')
    t.status = status
    if (status === 'done') { t.done_at = nowISO(); t.done_note = note || null }
    this.save()
  }

  // ---------- الاستيراد ----------
  async importFamilies(fileName: string, rows: ImportRow[], skipDuplicates: boolean): Promise<ImportResult> {
    const u = this.me()
    if (!hasRole(u, 'admin', 'supervisor')) throw new Error('الاستيراد للمدير والمشرفين')
    const batchId = `b-${uid()}`
    const nids = new Map(this.s.families.filter((f) => f.national_id).map((f) => [f.national_id!, f]))
    const phones = new Map<string, Family>()
    this.s.families.forEach((f) => f.phones.forEach((p) => phones.set(p, f)))
    const duplicates: ImportResult['duplicates'] = []
    let imported = 0, invalid = 0
    rows.forEach((row, i) => {
      if (!row.head_name) { invalid++; return }
      const nidDup = row.national_id ? nids.get(row.national_id) : undefined
      const ex = nidDup ?? row.phones.map((p) => phones.get(p)).find(Boolean)
      if (ex) {
        duplicates.push({ row: i + 2, name: row.head_name, existing: `${ex.code} — ${ex.head_name}` })
        // تكرار الرقم القومي ممنوع في القاعدة نفسها، فبيتخطّى دايمًا
        if (skipDuplicates || nidDup) return
      }
      const area = row.area_name ? this.s.areas.find((a) => a.name === row.area_name!.trim()) : undefined
      const catIds = row.category_names
        .map((n) => this.s.categories.find((c) => c.name === n.trim() || c.code === n.trim())?.id)
        .filter((x): x is string => !!x)
      this.s.seq++
      const f: Family = {
        id: `f-${uid()}`, code: `F-${String(this.s.seq).padStart(5, '0')}`, head_name: row.head_name,
        national_id: row.national_id, spouse_name: null, spouse_national_id: null, spouse_status: null,
        phones: row.phones, address: row.address, landmark: null,
        area_id: area?.id ?? null, members_count: Math.max(1, row.members_count), monthly_income: row.monthly_income,
        income_source: null, housing: null, rent: 0, has_provider: false, need_score: 0, status: 'new',
        status_note: null, next_review_at: null, notes: row.notes, category_ids: catIds, created_at: nowISO(), created_by: u.id,
      }
      f.need_score = needScore({ ...f, orphans: 0 }, this.s.categories).total
      this.s.families.push(f)
      if (f.national_id) nids.set(f.national_id, f)
      f.phones.forEach((p) => phones.set(p, f))
      this.log(f.id, 'import', `استيراد من ملف: ${fileName}`)
      imported++
    })
    const batch = {
      id: batchId, file_name: fileName, uploaded_by: u.id, rows_total: rows.length, rows_imported: imported,
      rows_duplicate: duplicates.length, rows_invalid: invalid, created_at: nowISO(),
    }
    this.s.batches.unshift(batch)
    this.save()
    return { batch, duplicates, failed: [] }
  }
  async listImportBatches() { return this.s.batches }

  // ---------- لوحة التحكم ----------
  // ---------- المتبرعين والتحصيل ----------
  // نفس منطق 0025 في القاعدة: الاستحقاق بيتولّد لوحده، والتعهد المتوقف
  // بيلغي استحقاقاته الفاضية، والتحصيل بيتحسب عن شهر محدد أو زيادة.
  private canMoney() { return hasRole(this.me(), 'admin', 'treasurer') }
  private canDonors() { return hasRole(this.me(), 'admin', 'donor_officer') }
  private activePledge(donorId: string) {
    return this.s.pledges.find((p) => p.donor_id === donorId && p.status === 'active') ?? null
  }
  /** الاستحقاقات اللي ليها تعهد موجود (المحذوف بيتشال مع المتبرع) ومش ملغية */
  private liveDues() {
    const ids = new Set(this.s.pledges.map((p) => p.id))
    return this.s.dues.filter((d) => !d.voided && ids.has(d.pledge_id))
  }
  private fundFor(kind: string) {
    return this.s.funds.find((f) => f.kind === kind)?.id ?? this.s.funds.find((f) => f.kind === 'sadaqa')!.id
  }
  private dueStatus(paid: number, expected: number): PledgeDue['status'] {
    return paid >= expected ? 'paid' : paid > 0 ? 'partial' : 'pending'
  }

  /** يولّد كل شهر من بداية التعهد لحد upto — ولو ملغي وفاضي بيرجّعه */
  private ensureDues(upto: string, only?: Pledge, from?: string) {
    let n = 0
    for (const p of only ? [only] : this.s.pledges.filter((x) => x.status === 'active')) {
      let m = from && from > p.start_period ? from : p.start_period
      while (m <= upto) {
        const due_date = `${m}-${String(Math.min(p.due_day || 1, daysInMonth(m))).padStart(2, '0')}`
        const ex = this.s.dues.find((d) => d.pledge_id === p.id && d.period === m)
        if (!ex) {
          this.s.dues.push({ id: `du-${uid()}`, pledge_id: p.id, period: m, due_date, expected_amount: p.amount, paid_amount: 0, status: 'pending' })
          n++
        } else if (ex.voided && ex.paid_amount === 0) {
          Object.assign(ex, { voided: false, status: 'pending', expected_amount: p.amount, due_date })
          n++
        }
        m = addMonths(m, 1)
      }
    }
    return n
  }

  /** زي trigger pledge_sync: التعهد اتغيّر، استحقاقاته تتظبط */
  private syncPledge(p: Pledge) {
    const cur = thisMonth()
    for (const d of this.s.dues.filter((x) => x.pledge_id === p.id && !x.voided)) {
      if (p.status !== 'active') {
        if (d.period >= cur && d.paid_amount === 0 && d.status === 'pending') d.voided = true
        continue
      }
      if (d.period < p.start_period && d.paid_amount === 0 && d.status === 'pending') { d.voided = true; continue }
      if (d.period >= cur) {
        d.expected_amount = p.amount
        d.due_date = `${d.period}-${String(Math.min(p.due_day || 1, daysInMonth(d.period))).padStart(2, '0')}`
        if (d.status !== 'waived') d.status = this.dueStatus(d.paid_amount, p.amount)
      }
    }
  }

  async listDonors(period: string, q?: string): Promise<DonorRow[]> {
    await delay()
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer', 'auditor')) {
      throw new Error('المتبرعين لمسؤول المتبرعين والخزينة')
    }
    if (hasRole(this.me(), 'admin', 'donor_officer', 'treasurer') && this.ensureDues(thisMonth())) this.save()
    const raw = toLatinDigits(q ?? '').trim()
    const name = arNorm(raw)
    const digits = raw.replace(/\D/g, '')
    const dues = this.liveDues()
    return this.s.donors
      .filter((d) => !raw
        || (!!name && arNorm(d.name).includes(name))
        || (digits.length >= 3 && (d.phone ?? '').includes(digits)))
      .map((donor) => {
        const pledge = this.activePledge(donor.id)
        const mine = pledge ? dues.filter((x) => x.pledge_id === pledge.id) : []
        const open = mine.filter((x) => x.status === 'pending' || x.status === 'partial').sort((a, b) => a.period.localeCompare(b.period))
        const paidNow = this.s.donations.filter((x) => x.donor_id === donor.id && !x.cancelled_reason && cairoPeriod(x.received_at) === period)
        return {
          donor, pledge,
          due: mine.find((x) => x.period === period) ?? null,
          open_dues: open,
          arrears: open.filter((x) => x.period < period).reduce((t, x) => t + x.expected_amount - x.paid_amount, 0),
          month_paid: paidNow.reduce((t, x) => t + x.amount, 0),
          month_count: paidNow.length,
          month_last_at: paidNow.map((x) => x.received_at).sort().pop() ?? null,
        }
      })
      .sort((a, b) => a.donor.name.localeCompare(b.donor.name, 'ar'))
  }

  async saveDonor(d: DonorInput) {
    if (!this.canDonors()) throw new Error('إدارة المتبرعين لمسؤول المتبرعين أو المدير')
    const nm = d.name.trim()
    if (nm.length < 2) throw new Error('اكتب اسم المتبرع')
    let id = d.id
    if (id) {
      const donor = this.s.donors.find((x) => x.id === id)
      if (!donor) throw new Error('المتبرع مش موجود')
      Object.assign(donor, { name: nm, phone: d.phone?.trim() || null, notes: d.notes?.trim() || null })
    } else {
      id = `dn-${uid()}`
      this.s.donors.push({ id, name: nm, phone: d.phone?.trim() || null, is_anonymous: false, notes: d.notes?.trim() || null, created_at: nowISO() })
    }
    const existing = this.activePledge(id)
    if (d.monthly > 0) {
      if (d.due_day < 1 || d.due_day > 31) throw new Error('يوم الاستحقاق من ١ لـ ٣١')
      const start = d.start_period ?? thisMonth()
      if (existing && this.s.dues.some((x) => x.pledge_id === existing.id && !x.voided && x.paid_amount > 0 && x.period < start)) {
        throw new Error(`فيه تحصيل متسجّل عن شهر قبل ${start}، فالبداية مينفعش تتأخر عنه`)
      }
      let p = existing
      if (p) Object.assign(p, { amount: d.monthly, due_day: d.due_day, money_type: d.money_type, start_period: start })
      else {
        p = { id: `pl-${uid()}`, donor_id: id, amount: d.monthly, due_day: d.due_day, money_type: d.money_type, start_period: start, status: 'active' }
        this.s.pledges.push(p)
      }
      this.syncPledge(p)
      this.ensureDues(thisMonth(), p)
    } else if (existing) {
      existing.status = 'stopped'
      this.syncPledge(existing)
    }
    this.save()
    return id
  }

  async generateMonthDues(period: string) {
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer')) {
      throw new Error('توليد الاستحقاقات لمسؤول المتبرعين أو الخزينة')
    }
    let n = 0
    for (const p of this.s.pledges.filter((x) => x.status === 'active' && x.start_period <= period)) {
      n += this.ensureDues(period, p, period)
    }
    this.save()
    return n
  }

  async monthSummary(period: string): Promise<MonthSummary> {
    const dues = this.liveDues()
    const cur = dues.filter((d) => d.period === period)
    const dons = this.s.donations.filter((d) => !d.cancelled_reason && cairoPeriod(d.received_at) === period)
    const ids = new Set(dons.map((d) => d.id))
    const alloc = this.s.allocations.filter((a) => ids.has(a.donation_id))
      .map((a) => ({ amount: a.amount, period: this.s.dues.find((d) => d.id === a.due_id)?.period ?? '' }))
    const sum = <T>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0)
    const received = sum(dons, (d) => d.amount)
    const day = today()
    return {
      period,
      expected: sum(cur.filter((d) => d.status !== 'waived'), (d) => d.expected_amount),
      collected: sum(cur, (d) => d.paid_amount),
      received,
      for_this_month: sum(alloc.filter((a) => a.period === period), (a) => a.amount),
      for_other_months: sum(alloc.filter((a) => a.period !== period), (a) => a.amount),
      one_off: received - sum(alloc, (a) => a.amount),
      arrears: sum(dues.filter((d) => d.period < period && (d.status === 'pending' || d.status === 'partial')),
        (d) => d.expected_amount - d.paid_amount),
      donors_total: this.s.donors.length,
      dues_total: cur.length,
      dues_paid: cur.filter((d) => d.status === 'paid').length,
      dues_partial: cur.filter((d) => d.status === 'partial').length,
      dues_pending: cur.filter((d) => d.status === 'pending').length,
      dues_waived: cur.filter((d) => d.status === 'waived').length,
      late: cur.filter((d) => (d.status === 'pending' || d.status === 'partial') && d.due_date < day).length,
    }
  }

  async recordDonation(input: Parameters<Repo['recordDonation']>[0]) {
    if (!this.canMoney()) throw new Error('تسجيل التحصيل لأمين الصندوق أو المدير')
    if (!(input.amount > 0)) throw new Error('المبلغ لازم يكون أكبر من صفر')
    const at = input.received_at ?? nowISO()
    if (cairoDate(at) > today()) throw new Error('تاريخ التحصيل مايصحّش يكون بعد النهارده')
    if (!input.donor_id) {
      if (!(input.source ?? '').trim()) throw new Error('اكتب مين اتبرع — متبرع مسجّل أو اسم')
      if (input.period) throw new Error('الاستحقاق الشهري للمتبرعين المسجّلين بس')
    } else if (!this.s.donors.some((x) => x.id === input.donor_id)) throw new Error('المتبرع مش موجود')

    let due: DemoState['dues'][number] | undefined
    let pledge: Pledge | null = null
    if (input.period) {
      pledge = this.activePledge(input.donor_id!)
      if (!pledge) throw new Error('المتبرع ده مالوش تعهد شهري — سجّلها تبرع لمرة واحدة')
      if (input.period < pledge.start_period) throw new Error(`التعهد بيبدأ من ${pledge.start_period} — مينفعش تدفع عن شهر قبله`)
      this.ensureDues(input.period, pledge, input.period)
      const pid = pledge.id
      due = this.s.dues.find((d) => d.pledge_id === pid && d.period === input.period)
      if (!due) throw new Error(`مفيش استحقاق للتعهد ده عن شهر ${input.period}`)
      if (due.voided) throw new Error('الاستحقاق ده اتلغى مع إيقاف التعهد')
      if (due.status === 'paid') throw new Error('الاستحقاق ده متحصّل بالكامل')
    }
    if (input.fund_id && !this.s.funds.some((f) => f.id === input.fund_id)) throw new Error('الصندوق مش موجود')

    const id = `do-${uid()}`
    this.s.receiptSeq++
    this.s.donations.push({
      id, donor_id: input.donor_id ?? null, amount: input.amount, method: input.method,
      received_at: at, receipt_no: this.s.receiptSeq, cancelled_reason: null,
      source_name: input.donor_id ? null : input.source!.trim(), note: input.note?.trim() || null,
      fund_id: pledge && due ? this.fundFor(pledge.money_type) : input.fund_id ?? this.fundFor('sadaqa'),
    })
    if (due) {
      const alloc = Math.min(input.amount, Math.max(0, due.expected_amount - due.paid_amount))
      if (alloc > 0) {
        this.s.allocations.push({ donation_id: id, due_id: due.id, amount: alloc })
        due.paid_amount += alloc
        due.status = this.dueStatus(due.paid_amount, due.expected_amount)
      }
    }
    this.save()
    return id
  }

  async cancelDonation(id: string, reason: string) {
    if (!this.canMoney()) throw new Error('إلغاء التحصيل لأمين الصندوق أو المدير')
    if (!reason.trim()) throw new Error('اكتب سبب الإلغاء')
    const don = this.s.donations.find((d) => d.id === id)
    if (!don) throw new Error('التحصيل مش موجود')
    if (don.cancelled_reason) throw new Error('ملغي بالفعل')
    don.cancelled_reason = reason.trim()
    for (const a of this.s.allocations.filter((x) => x.donation_id === id)) {
      const due = this.s.dues.find((d) => d.id === a.due_id)
      if (!due) continue
      due.paid_amount = Math.max(0, due.paid_amount - a.amount)
      due.status = due.paid_amount <= 0 ? 'pending' : this.dueStatus(due.paid_amount, due.expected_amount)
      const p = this.s.pledges.find((x) => x.id === due.pledge_id)
      if (due.paid_amount === 0 && due.period >= thisMonth() && (!p || p.status !== 'active')) due.voided = true
    }
    this.save()
  }

  async waiveDue(dueId: string, note: string) {
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer')) {
      throw new Error('الإعفاء لمسؤول المتبرعين أو الخزينة')
    }
    if (!note.trim()) throw new Error('اكتب سبب الإعفاء')
    const due = this.s.dues.find((d) => d.id === dueId && !d.voided)
    if (!due) throw new Error('الاستحقاق مش موجود')
    if (due.paid_amount > 0) throw new Error('الاستحقاق ده متحصّل منه جزء — الغي التحصيل الأول')
    due.status = 'waived'
    this.save()
  }

  async unwaiveDue(dueId: string) {
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer')) throw new Error('الإعفاء لمسؤول المتبرعين أو الخزينة')
    const due = this.s.dues.find((d) => d.id === dueId && d.status === 'waived' && !d.voided)
    if (!due) throw new Error('الشهر ده مش معفى')
    due.status = 'pending'
    this.save()
  }

  private donationRow(d: DemoDonation) {
    const trashed = this.s.trash.flatMap((t) => (t.rows.donors ?? []) as { id: string; name: string }[])
    return {
      ...d,
      donor_name: this.s.donors.find((x) => x.id === d.donor_id)?.name
        ?? trashed.find((x) => x.id === d.donor_id)?.name ?? d.source_name ?? '—',
      fund_name: this.s.funds.find((f) => f.id === d.fund_id)?.name ?? null,
      allocations: this.s.allocations.filter((a) => a.donation_id === d.id)
        .map((a) => ({ period: this.s.dues.find((x) => x.id === a.due_id)?.period ?? '', amount: a.amount }))
        .sort((a, b) => a.period.localeCompare(b.period)),
    }
  }

  async listDonations(period: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'donor_officer', 'auditor')) {
      throw new Error('سجل التحصيل للخزينة')
    }
    return this.s.donations
      .filter((d) => cairoPeriod(d.received_at) === period)
      .sort((a, b) => b.received_at.localeCompare(a.received_at) || b.receipt_no - a.receipt_no)
      .map((d) => this.donationRow(d))
  }

  async getReceipt(donationId: string): Promise<Receipt | null> {
    const d = this.s.donations.find((x) => x.id === donationId)
    if (!d) return null
    const { donor_name, ...donation } = this.donationRow(d)
    return { donation, donor_name, org_name: this.s.settings.org_name, received_by: this.s.session }
  }

  async donorStatement(donorId: string): Promise<DonorStatement> {
    await delay()
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer', 'auditor')) return { dues: [], donations: [] }
    const pledges = this.s.pledges.filter((p) => p.donor_id === donorId)
    return {
      dues: this.liveDues().filter((d) => pledges.some((p) => p.id === d.pledge_id))
        .map((d) => ({ ...d, pledge_active: pledges.find((p) => p.id === d.pledge_id)?.status === 'active' }))
        .sort((a, b) => b.period.localeCompare(a.period)),
      donations: this.s.donations.filter((d) => d.donor_id === donorId)
        .sort((a, b) => b.received_at.localeCompare(a.received_at))
        .map((d) => this.donationRow(d)),
    }
  }

  async listFunds() { return this.s.funds }

  async recordExpense(e: Parameters<Repo['recordExpense']>[0]) {
    if (!this.canMoney()) throw new Error('المصروفات للمدير أو أمين الصندوق')
    if (!(e.amount > 0)) throw new Error('المبلغ لازم يكون أكبر من صفر')
    if (!e.purpose.trim()) throw new Error('اكتب الفلوس اتصرفت في إيه')
    if (!this.s.funds.some((f) => f.id === e.fund_id)) throw new Error('اختار الصندوق اللي هيتصرف منه')
    const at = e.paid_at ?? nowISO()
    if (cairoDate(at) > today()) throw new Error('تاريخ الصرف مايصحّش يكون بعد النهارده')
    const id = `ex-${uid()}`
    this.s.disb.push({
      id, fund_id: e.fund_id, amount: e.amount, kind: 'expense', family_id: null, aid_due_id: null,
      payee_name: e.payee?.trim() || null, purpose: e.purpose.trim(), note: e.note?.trim() || null,
      paid_at: at, cancelled_reason: null,
    })
    this.save()
    return id
  }

  async cancelExpense(id: string, reason: string) {
    if (!this.canMoney()) throw new Error('إلغاء المصروف للمدير أو أمين الصندوق')
    if (!reason.trim()) throw new Error('اكتب سبب الإلغاء')
    const x = this.s.disb.find((d) => d.id === id && d.kind === 'expense' && !d.cancelled_reason)
    if (!x) throw new Error('المصروف مش موجود أو ملغي بالفعل')
    x.cancelled_reason = reason.trim()
    this.save()
  }

  async moneyMoves(period: string) {
    await delay()
    if (!hasRole(this.me(), 'admin', 'treasurer', 'auditor')) return { rows: [], in_total: 0, out_total: 0 }
    const rows: MoneyMove[] = [
      ...this.s.donations.filter((d) => cairoPeriod(d.received_at) === period).map((d): MoneyMove => {
        const r = this.donationRow(d)
        return {
          id: d.id, dir: 'in', at_ts: d.received_at, amount: d.amount, fund_name: r.fund_name,
          party: r.donor_name, detail: r.allocations.length ? 'تحصيل تعهد' : 'تبرع',
          receipt_no: d.receipt_no, cancelled_reason: d.cancelled_reason, kind: 'donation', family_id: null, note: d.note ?? null,
        }
      }),
      ...this.s.disb.filter((x) => cairoPeriod(x.paid_at) === period).map((x): MoneyMove => {
        const due = x.aid_due_id ? this.s.aidDues.find((a) => a.id === x.aid_due_id) : undefined
        return {
          id: x.id, dir: 'out', at_ts: x.paid_at, amount: x.amount,
          fund_name: this.s.funds.find((f) => f.id === x.fund_id)?.name ?? null,
          party: this.s.families.find((f) => f.id === x.family_id)?.head_name ?? x.payee_name ?? '—',
          detail: x.kind === 'expense' ? x.purpose ?? 'مصروف' : due ? `مساعدة ${due.period}` : 'مساعدة',
          receipt_no: null, cancelled_reason: x.cancelled_reason, kind: x.kind, family_id: x.family_id, note: x.note,
        }
      }),
    ].sort((a, b) => b.at_ts.localeCompare(a.at_ts))
    const live = rows.filter((r) => !r.cancelled_reason)
    return {
      rows,
      in_total: live.filter((r) => r.dir === 'in').reduce((t, r) => t + r.amount, 0),
      out_total: live.filter((r) => r.dir === 'out').reduce((t, r) => t + r.amount, 0),
    }
  }


  // ---------- المساعدات الشهرية ----------
  private aidDay(period: string, day: number) {
    const [y, m] = period.split('-').map(Number)
    const last = new Date(y, m, 0).getDate()
    return `${period}-${String(Math.min(day || 1, last)).padStart(2, '0')}`
  }

  async listAid(period: string, q?: string): Promise<AidRow[]> {
    await delay()
    const needle = arNorm(q ?? '')
    return this.s.aidDues
      .filter((d) => d.period === period)
      .map((due) => ({
        due,
        plan: this.s.aidPlans.find((p) => p.id === due.plan_id)!,
        family: this.s.families.find((f) => f.id === due.family_id)!,
      }))
      .filter((r) => r.plan && r.family)
      .filter((r) => !needle
        || arNorm(r.family.head_name).includes(needle)
        || r.family.code.toLowerCase().includes(needle)
        || r.family.phones.some((p) => p.includes(q ?? '')))
      .sort((a, b) => a.due.due_date.localeCompare(b.due.due_date)) as AidRow[]
  }

  async familyAid(familyId: string) {
    await delay()
    return {
      plan: this.s.aidPlans.find((p) => p.family_id === familyId && p.start_date !== p.end_date) ?? null,
      dues: this.s.aidDues.filter((d) => d.family_id === familyId)
        .sort((a, b) => b.due_date.localeCompare(a.due_date)),
    }
  }

  async saveAidPlan(p: AidPlanInput) {
    if (!hasRole(this.me(), 'admin', 'treasurer')) throw new Error('تخصيص المساعدات للمدير أو أمين الصندوق')
    const fam = this.s.families.find((f) => f.id === p.family_id)
    if (!fam) throw new Error('الحالة مش موجودة')
    if (fam.status !== 'approved') throw new Error('الحالة لازم تكون معتمدة الأول عشان تتخصّصلها مساعدة')
    if (p.amount < 0) throw new Error('المبلغ مايصحّش يكون بالسالب')
    if (p.due_day < 1 || p.due_day > 31) throw new Error('يوم الاستحقاق من ١ لـ ٣١')

    if (p.id) {
      const plan = this.s.aidPlans.find((x) => x.id === p.id)
      if (!plan) throw new Error('الخطة مش موجودة')
      Object.assign(plan, {
        aid_type: p.aid_type, amount: p.amount, due_day: p.due_day, note: p.note ?? null,
        ...(p.start_period ? { start_date: `${p.start_period}-01` } : {}),
      })
      // الاستحقاق اللي بقى قبل بداية الخطة ومحصلش فيه تسليم مالوش لازمة
      const from = plan.start_date.slice(0, 7)
      this.s.aidDues = this.s.aidDues.filter((d) =>
        !(d.plan_id === plan.id && d.paid_amount === 0 && d.status !== 'delivered' && d.period < from))
      // والمبلغ واليوم الجداد بيتظبطوا على اللي لسه ماتحركش
      for (const d of this.s.aidDues) {
        if (d.plan_id === plan.id && d.paid_amount === 0 && d.status === 'pending') {
          d.amount = p.amount
          d.due_date = this.aidDay(d.period, p.due_day)
        }
      }
      this.save()
      return plan.id
    }
    if (this.s.aidPlans.some((x) => x.family_id === p.family_id && x.status === 'active')) {
      throw new Error('الأسرة دي عندها خطة مساعدة شغالة — عدّلها أو أوقفها الأول')
    }
    const id = `ap-${uid()}`
    this.s.aidPlans.push({
      id, family_id: p.family_id, aid_type: p.aid_type, amount: p.amount, due_day: p.due_day,
      fund_id: p.fund_id ?? null, note: p.note ?? null, status: 'active',
      start_date: `${p.start_period ?? todayISO().slice(0, 7)}-01`, end_date: null,
    })
    this.save()
    return id
  }

  async stopAidPlan(id: string, note: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer')) throw new Error('إيقاف المساعدة للمدير أو أمين الصندوق')
    if (!note.trim()) throw new Error('اكتب سبب الإيقاف')
    const plan = this.s.aidPlans.find((x) => x.id === id && x.status === 'active')
    if (!plan) throw new Error('الخطة مش موجودة أو متوقفة بالفعل')
    plan.status = 'stopped'
    plan.end_date = todayISO()
    plan.note = `اتوقفت: ${note.trim()}`
    for (const d of this.s.aidDues) {
      if (d.plan_id === id && d.status === 'pending') { d.status = 'failed'; d.note = 'اتوقفت الخطة' }
    }
    this.save()
  }

  async generateAidDues(period: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer')) throw new Error('توليد استحقاقات الشهر للمدير أو أمين الصندوق')
    let n = 0
    for (const p of this.s.aidPlans.filter((x) => x.status === 'active' && x.start_date !== x.end_date)) {
      const fam = this.s.families.find((f) => f.id === p.family_id)
      if (!fam || fam.status !== 'approved') continue
      if (this.s.aidDues.some((d) => d.plan_id === p.id && d.period === period)) continue
      // الخطة مابتولّدش لشهر قبل بدايتها
      if (p.start_date.slice(0, 7) > period) continue
      this.s.aidDues.push({
        id: `ad-${uid()}`, plan_id: p.id, family_id: p.family_id, period,
        due_date: this.aidDay(period, p.due_day), amount: p.amount, paid_amount: 0,
        status: 'pending', delivered_at: null, delivered_by: null, note: null,
      })
      n++
    }
    this.save()
    return n
  }

  async deliverAid(dueId: string, by: string | null, note: string, amount?: number | null) {
    const me = this.me()
    if (!hasRole(me, 'admin', 'treasurer', 'distributor')) {
      throw new Error('تسجيل التسليم للمدير أو أمين الصندوق أو الموزّع')
    }
    const d = this.s.aidDues.find((x) => x.id === dueId)
    if (!d) throw new Error('الاستحقاق مش موجود')
    if (d.status === 'delivered') throw new Error('اتسلّم بالكامل بالفعل')
    const who = by ?? me.id
    if (who !== me.id && !hasRole(me, 'admin', 'treasurer')) throw new Error('تقدر تسجّل التسليم باسمك انت بس')

    // مساعدة عينية من غير مبلغ: بتتقفل على طول
    if (d.amount === 0) {
      d.status = 'delivered'
    } else {
      const rest = d.amount - d.paid_amount
      const pay = amount ?? rest
      if (pay <= 0) throw new Error('المبلغ لازم يكون أكبر من صفر')
      if (pay > rest) throw new Error(`المبلغ أكبر من المتبقي (${rest})`)
      d.paid_amount += pay
      d.status = d.paid_amount >= d.amount ? 'delivered' : 'pending'
      const plan = this.s.aidPlans.find((x) => x.id === d.plan_id)
      this.s.disb.push({
        id: `ds-${uid()}`, fund_id: plan?.fund_id ?? this.fundFor('sadaqa'), amount: pay, kind: 'monthly_aid',
        family_id: d.family_id, aid_due_id: d.id, payee_name: null, purpose: null, note: null,
        paid_at: nowISO(), cancelled_reason: null,
      })
    }
    d.delivered_at = nowISO()
    d.delivered_by = who
    d.note = note.trim() || null
    this.save()
  }

  async cancelAidDelivery(dueId: string, reason: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer')) throw new Error('إلغاء التسليم للمدير أو أمين الصندوق')
    if (!reason.trim()) throw new Error('اكتب سبب الإلغاء')
    const d = this.s.aidDues.find((x) => x.id === dueId)
    if (!d) throw new Error('الاستحقاق مش موجود')
    if (d.paid_amount === 0 && d.status !== 'delivered') throw new Error('مفيش تسليم مسجّل عشان يتلغي')
    for (const x of this.s.disb.filter((y) => y.aid_due_id === d.id && !y.cancelled_reason)) x.cancelled_reason = reason.trim()
    d.paid_amount = 0
    d.status = 'pending'
    d.delivered_at = null
    d.delivered_by = null
    d.note = `اتلغى التسليم: ${reason.trim()}`
    this.save()
  }

  async addOneOffAid(p: { family_id: string; aid_type: AidType; amount: number; note?: string | null; on_date?: string }) {
    if (!hasRole(this.me(), 'admin', 'treasurer')) throw new Error('صرف المساعدات للمدير أو أمين الصندوق')
    const fam = this.s.families.find((x) => x.id === p.family_id)
    if (!fam) throw new Error('الحالة مش موجودة')
    if (fam.status !== 'approved') throw new Error('الحالة لازم تكون معتمدة الأول')
    if (p.amount < 0) throw new Error('المبلغ مايصحّش يكون بالسالب')

    const on = p.on_date ?? todayISO()
    const planId = `ap-${uid()}`
    this.s.aidPlans.push({
      id: planId, family_id: p.family_id, aid_type: p.aid_type, amount: p.amount,
      due_day: Number(on.slice(8, 10)), fund_id: null, note: p.note ?? null,
      status: 'active', start_date: on, end_date: on,
    })
    const dueId = `ad-${uid()}`
    this.s.aidDues.push({
      id: dueId, plan_id: planId, family_id: p.family_id, period: on.slice(0, 7),
      due_date: on, amount: p.amount, paid_amount: 0,
      status: 'pending', delivered_at: null, delivered_by: null, note: null,
    })
    this.save()
    return dueId
  }

  async failAid(dueId: string, note: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'distributor')) {
      throw new Error('تعديل الاستحقاق للمدير أو أمين الصندوق أو الموزّع')
    }
    if (!note.trim()) throw new Error('اكتب السبب')
    const d = this.s.aidDues.find((x) => x.id === dueId)
    if (!d) throw new Error('الاستحقاق مش موجود')
    if (d.status === 'delivered') throw new Error('اتسلّم خلاص — مينفعش ترجّعه')
    d.status = 'failed'
    d.note = note.trim()
    this.save()
  }

  async aidSummary(period: string): Promise<AidSummary> {
    const rows = this.s.aidDues.filter((d) => d.period === period)
    const sum = (list: typeof rows) => list.reduce((t, d) => t + d.amount, 0)
    const today = todayISO()
    return {
      period,
      families: rows.length,
      due_total: sum(rows),
      delivered: rows.filter((d) => d.status === 'delivered').length,
      delivered_total: rows.reduce((t, d) => t + d.paid_amount, 0),
      partial: rows.filter((d) => d.status === 'pending' && d.paid_amount > 0).length,
      pending: rows.filter((d) => d.status === 'pending').length,
      failed: rows.filter((d) => d.status === 'failed').length,
      late: rows.filter((d) => d.status === 'pending' && d.due_date < today).length,
    }
  }

  // ---------- المخزن والموارد ----------
  private stockOf(itemId: string, except?: string) {
    return this.s.moves.filter((m) => m.item_id === itemId && !m.cancelled && m.id !== except)
      .reduce((t, m) => t + (m.direction === 'in' ? m.qty : -m.qty), 0)
  }

  async listStock(): Promise<StoreItem[]> {
    await delay()
    return this.s.items.map((i) => {
      const mine = this.s.moves.filter((m) => m.item_id === i.id && !m.cancelled)
      const sum = (dir: 'in' | 'out') => mine.filter((m) => m.direction === dir).reduce((t, m) => t + m.qty, 0)
      return {
        id: i.id!, name: i.name, unit: i.unit, category: i.category ?? null,
        est_value: i.est_value, qty: sum('in') - sum('out'),
        in_qty: sum('in'), out_qty: sum('out'),
        last_move: mine.map((m) => m.created_at).sort().pop() ?? null,
      }
    }).sort((a, b) => a.name.localeCompare(b.name, 'ar'))
  }

  async stockMoves(f: { item_id?: string; family_id?: string; period?: string }): Promise<StockMove[]> {
    await delay()
    const me = this.me()
    const storeRole = hasRole(me, 'admin', 'treasurer', 'auditor', 'distributor', 'supervisor')
    if (!storeRole) {
      const fam = f.family_id && !f.item_id ? this.s.families.find((x) => x.id === f.family_id) : undefined
      if (!fam || !canSeeFamily(me, fam, this.s.areas, this.access(me))) return []
    }
    const trashed = this.s.trash.flatMap((t) => (t.rows.donors ?? []) as { id: string; name: string }[])
    return this.s.moves
      .filter((m) => (!f.item_id || m.item_id === f.item_id) && (!f.family_id || m.family_id === f.family_id)
        && (!f.period || m.moved_on.slice(0, 7) === f.period))
      .sort((a, b) => b.moved_on.localeCompare(a.moved_on) || b.created_at.localeCompare(a.created_at))
      .slice(0, 300)
      .map((m) => {
        const it = this.s.items.find((x) => x.id === m.item_id)
        const fam = m.family_id ? this.s.families.find((x) => x.id === m.family_id) : undefined
        return {
          ...m,
          item_name: it?.name ?? '—', unit: it?.unit ?? '', category: it?.category ?? null,
          donor_name: m.donor_id ? this.s.donors.find((x) => x.id === m.donor_id)?.name ?? trashed.find((x) => x.id === m.donor_id)?.name ?? null : null,
          family_name: fam?.head_name ?? null, family_code: fam?.code ?? null,
          created_by_name: this.s.users.find((u) => u.id === m.created_by)?.full_name ?? null,
        }
      })
  }

  async saveItem(i: ItemInput) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'distributor')) {
      throw new Error('المخزن للمدير أو أمين الصندوق أو الموزّع')
    }
    const nm = i.name.trim()
    if (!nm) throw new Error('اكتب اسم الصنف')
    if (i.est_value < 0) throw new Error('القيمة مايصحّش تكون بالسالب')
    if (this.s.items.some((x) => x.id !== i.id && arNorm(x.name) === arNorm(nm))) {
      throw new Error('فيه صنف بنفس الاسم بالفعل')
    }
    if (i.id) {
      const it = this.s.items.find((x) => x.id === i.id)
      if (!it) throw new Error('الصنف مش موجود')
      Object.assign(it, { name: nm, unit: i.unit || 'قطعة', category: i.category?.trim() || null, est_value: i.est_value, note: i.note ?? null })
      this.save()
      return it.id!
    }
    const id = `it-${uid()}`
    this.s.items.push({ id, name: nm, unit: i.unit || 'قطعة', category: i.category?.trim() || null, est_value: i.est_value, note: i.note ?? null })
    this.save()
    return id
  }

  async stockIn(p: { item_id: string; qty: number; donor_id?: string | null; source?: string | null; note?: string | null; value?: number | null; on?: string | null }) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'distributor')) {
      throw new Error('الاستلام للمدير أو أمين الصندوق أو الموزّع')
    }
    const it = this.s.items.find((x) => x.id === p.item_id)
    if (!it) throw new Error('الصنف مش موجود')
    if (!(p.qty > 0)) throw new Error('الكمية لازم تكون أكبر من صفر')
    if ((p.value ?? 0) < 0) throw new Error('القيمة مايصحّش تكون بالسالب')
    if (!p.donor_id && !(p.source ?? '').trim()) throw new Error('اكتب مين تبرع بيها — متبرع مسجّل أو اسم')
    if (p.on && p.on > today()) throw new Error('تاريخ الاستلام مايصحّش يكون بعد النهارده')
    const id = `mv-${uid()}`
    this.s.moves.push({
      id, item_id: p.item_id, qty: p.qty, direction: 'in', moved_on: p.on || today(),
      donor_id: p.donor_id ?? null, source_name: p.donor_id ? null : (p.source ?? '').trim() || null,
      family_id: null, recipient_name: null, note: p.note?.trim() || null,
      est_value: p.value ?? it.est_value * p.qty,
      created_at: nowISO(), created_by: this.me().id, cancelled: false,
    })
    this.save()
    return id
  }

  async stockOut(p: { item_id: string; qty: number; family_id?: string | null; recipient?: string | null; note?: string | null; on?: string | null }) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'distributor')) {
      throw new Error('الصرف من المخزن للمدير أو أمين الصندوق أو الموزّع')
    }
    const it = this.s.items.find((x) => x.id === p.item_id)
    if (!it) throw new Error('الصنف مش موجود')
    if (!(p.qty > 0)) throw new Error('الكمية لازم تكون أكبر من صفر')
    if (!p.family_id && !(p.recipient ?? '').trim()) throw new Error('اكتب الصرف راح لمين — أسرة مسجّلة أو اسم الجهة/الشخص')
    if (p.family_id && !this.s.families.some((x) => x.id === p.family_id)) throw new Error('الحالة مش موجودة')
    if (p.on && p.on > today()) throw new Error('تاريخ الصرف مايصحّش يكون بعد النهارده')
    const have = this.stockOf(p.item_id)
    if (p.qty > have) throw new Error(`المتاح في المخزن ${have.toLocaleString('ar-EG')} ${it.unit} بس`)
    const id = `mv-${uid()}`
    this.s.moves.push({
      id, item_id: p.item_id, qty: p.qty, direction: 'out', moved_on: p.on || today(),
      donor_id: null, source_name: null, family_id: p.family_id ?? null,
      recipient_name: p.family_id ? null : p.recipient!.trim(),
      note: p.note?.trim() || null, est_value: Math.round(it.est_value * p.qty * 100) / 100,
      created_at: nowISO(), created_by: this.me().id, cancelled: false,
    })
    this.save()
    return id
  }

  async cancelStockMove(moveId: string, reason: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer')) throw new Error('إلغاء حركة المخزن للمدير أو أمين الصندوق')
    if (!reason.trim()) throw new Error('اكتب سبب الإلغاء')
    const m = this.s.moves.find((x) => x.id === moveId && !x.cancelled)
    if (!m) throw new Error('الحركة مش موجودة')
    if (m.direction === 'in' && this.stockOf(m.item_id, m.id) < 0) {
      throw new Error('الكمية دي اتصرفت خلاص — مينفعش تلغي استلامها')
    }
    m.cancelled = true
    m.note = `${m.note ? `${m.note} · ` : ''}اتلغت: ${reason.trim()}`
    this.save()
  }

  /** رصيد كل صندوق: اللي دخل ناقص اللي خرج (الملغي مش محسوب) */
  private fundBalances() {
    return this.s.funds.map((f) => ({
      ...f,
      balance: this.s.donations.filter((d) => d.fund_id === f.id && !d.cancelled_reason).reduce((t, d) => t + d.amount, 0)
        - this.s.disb.filter((x) => x.fund_id === f.id && !x.cancelled_reason).reduce((t, x) => t + x.amount, 0),
    }))
  }

  async resources(): Promise<ResourcesSummary> {
    await delay()
    if (!hasRole(this.me(), 'admin', 'treasurer', 'auditor')) {
      return {
        cash_total: 0, funds: [], donated_total: 0, spent_total: 0, aid_total: 0, expenses_total: 0, outside_total: 0,
        regular_total: 0, one_off_total: 0, regular_donors: 0, donors_total: 0,
        items_count: this.s.items.length, stock_value: 0, in_this_month: 0,
      }
    }
    const live = this.s.donations.filter((d) => !d.cancelled_reason)
    const liveIds = new Set(live.map((d) => d.id))
    const donated = live.reduce((t, d) => t + d.amount, 0)
    const regular = this.s.allocations.filter((a) => liveIds.has(a.donation_id)).reduce((t, a) => t + a.amount, 0)
    const out = this.s.disb.filter((x) => !x.cancelled_reason)
    const funds = this.fundBalances()
    const month = thisMonth()
    return {
      cash_total: funds.reduce((t, f) => t + f.balance, 0),
      funds: [...funds].sort((a, b) => a.name.localeCompare(b.name, 'ar')),
      donated_total: donated,
      spent_total: out.reduce((t, x) => t + x.amount, 0),
      aid_total: out.filter((x) => x.kind !== 'expense').reduce((t, x) => t + x.amount, 0),
      expenses_total: out.filter((x) => x.kind === 'expense').reduce((t, x) => t + x.amount, 0),
      outside_total: live.filter((d) => !d.donor_id).reduce((t, d) => t + d.amount, 0),
      regular_total: regular,
      one_off_total: donated - regular,
      regular_donors: new Set(this.s.pledges.filter((p) => p.status === 'active').map((p) => p.donor_id)).size,
      donors_total: this.s.donors.length,
      items_count: this.s.items.length,
      stock_value: this.s.items.reduce((t, i) => t + Math.max(0, this.stockOf(i.id!)) * i.est_value, 0),
      in_this_month: this.s.moves.filter((m) => !m.cancelled && m.direction === 'in' && m.moved_on.slice(0, 7) === month).length,
    }
  }

  async storageUsage() {
    const bytes = this.s.documents.reduce((t, d) => t + (d.size_bytes ?? 0), 0)
    return { files: this.s.documents.length, bytes, removed_bytes: 0 }
  }

  /** النسخة التجريبية بتحفظ التوثيق على الجهاز زي باقي المستندات */
  async attachAidProof(dueId: string, file: File) {
    const { file: small } = await compressImage(file)
    const data_url = await new Promise<string>((res, rej) => {
      const r = new FileReader()
      r.onload = () => res(String(r.result))
      r.onerror = () => rej(new Error('مش قادر أقرا الملف'))
      r.readAsDataURL(small)
    })
    this.s.documents.push({
      id: `doc-${uid()}`, owner_type: 'aid_due', owner_id: dueId, kind: 'delivery_proof',
      file_name: file.name, size_bytes: small.size, storage_path: file.name,
      is_sensitive: false, created_at: nowISO(), created_by: this.me().id, data_url,
    } as never)
    this.save()
  }

  async aidProofs(dueId: string) {
    await delay()
    return this.s.documents.filter((d) => (d as { owner_type?: string }).owner_type === 'aid_due' && d.owner_id === dueId)
  }


  async reportFamilies(): Promise<ReportFamily[]> {
    await delay()
    return this.visible(this.me()).map((f) => {
      const plan = this.s.aidPlans.find((p) => p.family_id === f.id && p.status === 'active' && p.start_date !== p.end_date)
      const last = this.s.aidDues
        .filter((d) => d.family_id === f.id && d.status === 'delivered' && d.delivered_at)
        .sort((a, b) => b.delivered_at!.localeCompare(a.delivered_at!))[0]
      return {
        family: f,
        area: this.s.areas.find((a) => a.id === f.area_id)?.name ?? '',
        categories: f.category_ids.map((id) => this.s.categories.find((c) => c.id === id)?.name ?? '').filter(Boolean),
        members: this.s.members.filter((m) => m.family_id === f.id),
        due_day: plan?.due_day ?? null, plan_amount: plan?.amount ?? null,
        last_amount: last ? last.paid_amount : null, last_date: last ? cairoDate(last.delivered_at!) : null,
      }
    })
  }

  async donorsReport(from: string, to: string): Promise<DonorReportRow[]> {
    await delay()
    if (!hasRole(this.me(), 'admin', 'treasurer', 'donor_officer', 'auditor')) return []
    return this.s.donations
      .filter((d) => !d.cancelled_reason && cairoDate(d.received_at) >= from && cairoDate(d.received_at) <= to)
      .sort((a, b) => b.received_at.localeCompare(a.received_at))
      .map((d) => ({
        donor_name: this.s.donors.find((x) => x.id === d.donor_id)?.name ?? d.source_name ?? '—',
        received_at: cairoDate(d.received_at), amount: d.amount,
        money_type: this.s.funds.find((f) => f.id === d.fund_id)?.kind ?? 'sadaqa',
      }))
  }

  async monthReport(period: string): Promise<MonthReport> {
    const inMonth = (iso: string | null | undefined) => !!iso && iso.slice(0, 7) === period
    const empty = { new: 0, researching: 0, pending_approval: 0, approved: 0, suspended: 0, closed: 0, rejected: 0 }
    const byStatus = { ...empty }
    for (const f of this.s.families) byStatus[f.status]++

    const count = (pick: (f: (typeof this.s.families)[number]) => string | null) => {
      const m = new Map<string, number>()
      for (const f of this.s.families) {
        if (f.status !== 'approved') continue
        const k = pick(f)
        if (k) m.set(k, (m.get(k) ?? 0) + 1)
      }
      return [...m].map(([name, c]) => ({ name, count: c })).sort((a, b) => b.count - a.count)
    }

    return {
      period,
      new_cases: this.s.families.filter((f) => inMonth(f.created_at)).length,
      approved_cases: this.s.requests.filter((r) => r.status === 'approved' && inMonth(r.decided_at)).length,
      rejected_cases: this.s.requests.filter((r) => r.status === 'rejected' && inMonth(r.decided_at)).length,
      assessments_done: this.s.assessments.filter((a) => inMonth(a.visit_date)).length,
      tasks_done: this.s.tasks.filter((t) => t.status === 'done' && inMonth(t.done_at)).length,
      families_total: this.s.families.length,
      by_status: byStatus,
      by_category: (() => {
        const m = new Map<string, number>()
        for (const f of this.s.families) {
          if (f.status !== 'approved') continue
          for (const c of f.category_ids) {
            const name = this.s.categories.find((x) => x.id === c)?.name
            if (name) m.set(name, (m.get(name) ?? 0) + 1)
          }
        }
        return [...m].map(([name, c]) => ({ name, count: c })).sort((a, b) => b.count - a.count)
      })(),
      by_area: count((f) => this.s.areas.find((a) => a.id === f.area_id)?.name ?? null),
      top_need: [...this.s.families]
        .filter((f) => f.status === 'approved')
        .sort((a, b) => b.need_score - a.need_score)
        .slice(0, 10)
        .map((f) => ({ code: f.code, name: f.head_name, score: f.need_score })),
    }
  }


  async dashboard(): Promise<DashboardStats> {
    await delay()
    const u = this.me()
    const fams = this.visible(u)
    const by_status = Object.fromEntries(
      (['new', 'researching', 'pending_approval', 'approved', 'suspended', 'closed', 'rejected'] as FamilyStatus[])
        .map((s) => [s, fams.filter((f) => f.status === s).length])) as Record<FamilyStatus, number>
    const active = fams.filter((f) => f.status === 'approved')
    const by_category = this.s.categories
      .map((c) => ({ id: c.id, name: c.name, count: active.filter((f) => f.category_ids.includes(c.id)).length }))
      .filter((x) => x.count > 0).sort((a, b) => b.count - a.count)
    const by_area = this.s.areas.filter((a) => a.parent_id)
      .map((a) => ({ id: a.id, name: a.name, count: active.filter((f) => f.area_id === a.id).length }))
      .filter((x) => x.count > 0).sort((a, b) => b.count - a.count)
    const today = new Date().toISOString().slice(0, 10)
    const open = this.s.requests.filter((r) => r.status === 'open')
    return {
      families_total: fams.length, by_status, by_category, by_area,
      open_requests: open.length,
      my_pending_votes: hasRole(u, 'committee') ? open.filter((r) => !r.votes.some((v) => v.member_id === u.id)).length : 0,
      tasks_overdue: this.s.tasks.filter((t) => (t.status === 'new' || t.status === 'in_progress') && t.due_at && t.due_at < today).length,
      my_open_tasks: this.s.tasks.filter((t) => t.assignee_id === u.id && (t.status === 'new' || t.status === 'in_progress')).length,
      reviews_due: active.filter((f) => f.next_review_at && f.next_review_at <= today).length,
      aid_late: this.s.aidDues.filter((x) => x.status === 'pending' && x.due_date < today).length,
      aid_pending: this.s.aidDues.filter((x) => x.status === 'pending' && x.due_date >= today).length,
      aid_unplanned: active.filter((f) => !this.s.aidPlans.some((p) => p.family_id === f.id && p.status === 'active')).length,
    }
  }
}

const statusText = (s: FamilyStatus) => ({
  new: 'جديدة', researching: 'قيد البحث', pending_approval: 'بانتظار اللجنة', approved: 'معتمدة',
  suspended: 'موقوفة مؤقتًا', closed: 'منتهية', rejected: 'مرفوضة',
})[s]

import { needScore } from '../needScore'
import { arNorm } from '../arabic'
import { compressImage } from '../image'
import { daysInMonth } from '../period'
import { canEditFamily, canSeeFamily, hasRole, supervisedAreas, type FamilyAccess } from '../permissions'
import type {
  AppUser, ApprovalRequest, Area, DashboardStats, DocumentRec, Duplicate, Family, FamilyFilter, FamilyFull,
  FamilyInput, FamilyStatus, ImportResult, ImportRow, Settings, Task, VoteChoice,
  DonorInput, DonorRow, MonthReport, MonthSummary, Receipt,
  DeletableEntity, DeletedRecord,
  AidPlanInput, AidRow, AidSummary, AidType,
  ItemInput, ResourcesSummary, StoreItem,
} from '../types'
import { normalizeUsername, passwordError, usernameError } from '../accounts'
import type { MemberUpdate, NewMember } from '../types'
import { buildEmptyState, mergeSample, type DemoState } from './demoSeed'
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
      if (s.version >= 2 && s.version <= 7) return migrate(s)
    }
  } catch { /* storage unavailable: fall back to fresh state */ }
  return buildEmptyState()
}

/**
 * ترحيل حالة محفوظة من نسخة أقدم: بنضيف اللي ناقص بس ومابنلمسش
 * أي بيانات موجودة. (٣ المتبرعين، ٤ المحذوفات، ٥ طريقة الاعتماد، ٦ المساعدات.)
 */
function migrate(s: DemoState): DemoState {
  return {
    ...s,
    version: 7,
    trash: s.trash ?? [],
    items: s.items ?? [],
    moves: s.moves ?? [],
    aidPlans: s.aidPlans ?? [],
    aidDues: s.aidDues ?? [],
    donors: s.donors ?? [],
    pledges: s.pledges ?? [],
    dues: s.dues ?? [],
    donations: s.donations ?? [],
    allocations: s.allocations ?? [],
    receiptSeq: s.receiptSeq ?? 0,
    settings: { ...s.settings, org_name: s.settings?.org_name ?? 'الجمعية الخيرية', approval_mode: s.settings?.approval_mode ?? 'committee' },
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
    let rows = this.visible(this.me())
    if (f.q) {
      const raw = f.q.trim()
      const name = arNorm(raw)
      const digits = raw.replace(/\D/g, '')
      rows = rows.filter((x) =>
        (!!name && (arNorm(x.head_name).includes(name) || x.code.toLowerCase().includes(name)))
        || (digits.length >= 3 && ((x.national_id ?? '').includes(digits) || x.phones.some((p) => p.includes(digits)))))
    }
    if (f.area_id) {
      const sub = new Set([f.area_id, ...this.s.areas.filter((a) => a.parent_id === f.area_id).map((a) => a.id)])
      rows = rows.filter((x) => x.area_id && sub.has(x.area_id))
    }
    if (f.category_id) rows = rows.filter((x) => x.category_ids.includes(f.category_id!))
    if (f.status) rows = rows.filter((x) => x.status === f.status)
    const sort = f.sort ?? 'need'
    rows = [...rows].sort((a, b) =>
      sort === 'need' ? b.need_score - a.need_score
        : sort === 'name' ? a.head_name.localeCompare(b.head_name, 'ar')
          : b.created_at.localeCompare(a.created_at))
    const size = f.pageSize ?? 25
    const page = f.page ?? 0
    return { rows: rows.slice(page * size, page * size + size), total: rows.length }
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
      is_sensitive: sensitive, created_at: nowISO(), created_by: this.s.session, data_url: dataUrl,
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
        national_id: row.national_id, phones: row.phones, address: row.address, landmark: null,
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
  private canMoney() { return hasRole(this.me(), 'admin', 'treasurer') }
  private canDonors() { return hasRole(this.me(), 'admin', 'donor_officer') }

  async listDonors(period: string, q?: string): Promise<DonorRow[]> {
    await delay()
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer', 'auditor')) {
      throw new Error('المتبرعين لمسؤول المتبرعين والخزينة')
    }
    const raw = (q ?? '').trim()
    const name = arNorm(raw)
    const digits = raw.replace(/\D/g, '')
    return this.s.donors
      .filter((d) => !raw
        || (!!name && arNorm(d.name).includes(name))
        || (digits.length >= 3 && (d.phone ?? '').includes(digits)))
      .map((donor) => {
        const pledge = this.s.pledges.find((p) => p.donor_id === donor.id && p.status === 'active') ?? null
        const due = pledge ? this.s.dues.find((x) => x.pledge_id === pledge.id && x.period === period) ?? null : null
        return { donor, pledge, due }
      })
      .sort((a, b) => a.donor.name.localeCompare(b.donor.name, 'ar'))
  }

  async saveDonor(d: DonorInput) {
    if (!this.canDonors()) throw new Error('إدارة المتبرعين لمسؤول المتبرعين أو المدير')
    if (!d.name.trim()) throw new Error('اكتب اسم المتبرع')
    let id = d.id
    if (id) {
      const donor = this.s.donors.find((x) => x.id === id)!
      Object.assign(donor, { name: d.name.trim(), phone: d.phone, notes: d.notes })
    } else {
      id = `dn-${uid()}`
      this.s.donors.push({ id, name: d.name.trim(), phone: d.phone, is_anonymous: false, notes: d.notes, created_at: nowISO() })
    }
    const existing = this.s.pledges.find((p) => p.donor_id === id && p.status === 'active')
    if (d.monthly > 0) {
      if (existing) Object.assign(existing, { amount: d.monthly, due_day: d.due_day, money_type: d.money_type })
      else {
        this.s.pledges.push({
          id: `pl-${uid()}`, donor_id: id, amount: d.monthly, due_day: d.due_day,
          money_type: d.money_type, start_date: nowISO().slice(0, 10), status: 'active',
        })
      }
    } else if (existing) existing.status = 'stopped'
    // استحقاق الشهر الحالي بيتولّد على طول زي الإنتاج
    if (d.monthly > 0) {
      const period = todayISO().slice(0, 7)
      for (const p of this.s.pledges.filter((x) => x.donor_id === id && x.status === 'active')) {
        if (this.s.dues.some((x) => x.pledge_id === p.id && x.period === period)) continue
        this.s.dues.push({
          id: `du-${uid()}`, pledge_id: p.id, period,
          due_date: `${period}-${String(Math.min(p.due_day || 1, daysInMonth(period))).padStart(2, '0')}`,
          expected_amount: p.amount, paid_amount: 0, status: 'pending',
        })
      }
    }
    this.save()
    return id
  }

  async generateMonthDues(period: string) {
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer')) {
      throw new Error('توليد الاستحقاقات لمسؤول المتبرعين أو الخزينة')
    }
    let n = 0
    for (const p of this.s.pledges.filter((x) => x.status === 'active')) {
      if (this.s.dues.some((d) => d.pledge_id === p.id && d.period === period)) continue
      this.s.dues.push({
        id: `du-${uid()}`, pledge_id: p.id, period,
        due_date: `${period}-${String(Math.min(p.due_day || 1, daysInMonth(period))).padStart(2, '0')}`,
        expected_amount: p.amount, paid_amount: 0, status: 'pending',
      })
      n++
    }
    this.save()
    return n
  }

  async monthSummary(period: string): Promise<MonthSummary> {
    const dues = this.s.dues.filter((d) => d.period === period)
    const today = todayISO()
    const oneOff = this.s.donations.filter((d) => !d.cancelled_reason && d.received_at.slice(0, 7) === period
      && !this.s.allocations.some((a) => a.donation_id === d.id))
    return {
      period,
      expected: dues.filter((d) => d.status !== 'waived').reduce((a, d) => a + d.expected_amount, 0),
      collected: dues.reduce((a, d) => a + d.paid_amount, 0),
      one_off: oneOff.reduce((a, d) => a + d.amount, 0),
      donors_total: this.s.donors.length,
      dues_total: dues.length,
      dues_paid: dues.filter((d) => d.status === 'paid').length,
      dues_partial: dues.filter((d) => d.status === 'partial').length,
      dues_pending: dues.filter((d) => d.status === 'pending').length,
      dues_waived: dues.filter((d) => d.status === 'waived').length,
      late: dues.filter((d) => (d.status === 'pending' || d.status === 'partial') && d.due_date < today).length,
    }
  }

  async recordDonation(input: Parameters<Repo['recordDonation']>[0]) {
    if (!this.canMoney()) throw new Error('تسجيل التحصيل لأمين الصندوق أو المدير')
    if (!(input.amount > 0)) throw new Error('المبلغ لازم يكون أكبر من صفر')
    const due = input.due_id ? this.s.dues.find((d) => d.id === input.due_id) : undefined
    if (input.due_id && !due) throw new Error('الاستحقاق مش موجود')
    if (due?.status === 'paid') throw new Error('الاستحقاق ده متحصّل بالكامل')
    const id = `do-${uid()}`
    this.s.receiptSeq++
    this.s.donations.push({
      id, donor_id: input.donor_id, amount: input.amount, method: input.method,
      received_at: input.received_at ?? nowISO(), receipt_no: this.s.receiptSeq, cancelled_reason: null,
    })
    if (due) {
      this.s.allocations.push({ donation_id: id, due_id: due.id, amount: input.amount })
      due.paid_amount += input.amount
      due.status = due.paid_amount >= due.expected_amount ? 'paid' : 'partial'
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
      due.status = due.paid_amount <= 0 ? 'pending' : due.paid_amount >= due.expected_amount ? 'paid' : 'partial'
    }
    this.save()
  }

  async waiveDue(dueId: string, note: string) {
    if (!hasRole(this.me(), 'admin', 'donor_officer', 'treasurer')) {
      throw new Error('الإعفاء لمسؤول المتبرعين أو الخزينة')
    }
    if (!note.trim()) throw new Error('اكتب سبب الإعفاء')
    const due = this.s.dues.find((d) => d.id === dueId)
    if (!due) throw new Error('الاستحقاق مش موجود')
    if (due.paid_amount > 0) throw new Error('الاستحقاق ده متحصّل منه جزء — الغي التحصيل الأول')
    due.status = 'waived'
    this.save()
  }

  async listDonations(period: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'donor_officer', 'auditor')) {
      throw new Error('سجل التحصيل للخزينة')
    }
    return this.s.donations
      .filter((d) => d.received_at.slice(0, 7) === period)
      .sort((a, b) => b.received_at.localeCompare(a.received_at))
      .map((d) => ({ ...d, donor_name: this.s.donors.find((x) => x.id === d.donor_id)?.name ?? '—' }))
  }

  async getReceipt(donationId: string): Promise<Receipt | null> {
    const donation = this.s.donations.find((d) => d.id === donationId)
    if (!donation) return null
    const alloc = this.s.allocations.find((a) => a.donation_id === donationId)
    return {
      donation,
      donor_name: this.s.donors.find((x) => x.id === donation.donor_id)?.name ?? '—',
      org_name: this.s.settings.org_name,
      received_by: this.s.session,
      period: alloc ? this.s.dues.find((d) => d.id === alloc.due_id)?.period ?? null : null,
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
  private stockOf(itemId: string) {
    return this.s.moves.filter((m) => m.item_id === itemId)
      .reduce((t, m) => t + (m.direction === 'in' ? m.qty : -m.qty), 0)
  }

  async listStock(): Promise<StoreItem[]> {
    await delay()
    return this.s.items.map((i) => {
      const mine = this.s.moves.filter((m) => m.item_id === i.id)
      const sum = (dir: 'in' | 'out') => mine.filter((m) => m.direction === dir).reduce((t, m) => t + m.qty, 0)
      return {
        id: i.id!, name: i.name, unit: i.unit, category: i.category ?? null,
        est_value: i.est_value, qty: sum('in') - sum('out'),
        in_qty: sum('in'), out_qty: sum('out'),
        last_move: mine.length ? mine[mine.length - 1].created_at : null,
      }
    }).sort((a, b) => a.name.localeCompare(b.name, 'ar'))
  }

  async itemMoves(itemId: string) {
    await delay()
    return this.s.moves.filter((m) => m.item_id === itemId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 50)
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
      Object.assign(it, { name: nm, unit: i.unit || 'قطعة', category: i.category ?? null, est_value: i.est_value, note: i.note ?? null })
      this.save()
      return it.id!
    }
    const id = `it-${uid()}`
    this.s.items.push({ id, name: nm, unit: i.unit || 'قطعة', category: i.category ?? null, est_value: i.est_value, note: i.note ?? null })
    this.save()
    return id
  }

  async stockIn(p: { item_id: string; qty: number; donor_id?: string | null; source?: string | null; note?: string | null; value?: number | null }) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'distributor')) {
      throw new Error('الاستلام للمدير أو أمين الصندوق أو الموزّع')
    }
    const it = this.s.items.find((x) => x.id === p.item_id)
    if (!it) throw new Error('الصنف مش موجود')
    if (p.qty <= 0) throw new Error('الكمية لازم تكون أكبر من صفر')
    if (!p.donor_id && !(p.source ?? '').trim()) throw new Error('اكتب مين تبرع بيها — متبرع مسجّل أو اسم')
    const id = `mv-${uid()}`
    this.s.moves.push({
      id, item_id: p.item_id, qty: p.qty, direction: 'in',
      donor_id: p.donor_id ?? null, source_name: (p.source ?? '').trim() || null,
      family_id: null, note: p.note?.trim() || null,
      est_value: p.value ?? it.est_value * p.qty,
      created_at: nowISO(), created_by: this.me().id,
    })
    this.save()
    return id
  }

  async stockOut(p: { item_id: string; qty: number; family_id?: string | null; note?: string | null }) {
    if (!hasRole(this.me(), 'admin', 'treasurer', 'distributor')) {
      throw new Error('الصرف من المخزن للمدير أو أمين الصندوق أو الموزّع')
    }
    const it = this.s.items.find((x) => x.id === p.item_id)
    if (!it) throw new Error('الصنف مش موجود')
    if (p.qty <= 0) throw new Error('الكمية لازم تكون أكبر من صفر')
    const have = this.stockOf(p.item_id)
    if (p.qty > have) throw new Error(`المتاح في المخزن ${have} ${it.unit} بس`)
    const id = `mv-${uid()}`
    this.s.moves.push({
      id, item_id: p.item_id, qty: p.qty, direction: 'out',
      donor_id: null, source_name: null, family_id: p.family_id ?? null,
      note: p.note?.trim() || null, est_value: 0,
      created_at: nowISO(), created_by: this.me().id,
    })
    this.save()
    return id
  }

  async cancelStockMove(moveId: string, reason: string) {
    if (!hasRole(this.me(), 'admin', 'treasurer')) throw new Error('إلغاء حركة المخزن للمدير أو أمين الصندوق')
    if (!reason.trim()) throw new Error('اكتب سبب الإلغاء')
    const m = this.s.moves.find((x) => x.id === moveId)
    if (!m) throw new Error('الحركة مش موجودة')
    if (m.direction === 'in') {
      const after = this.stockOf(m.item_id) - m.qty
      if (after < 0) throw new Error('الكمية دي اتصرفت خلاص — مينفعش تلغي استلامها')
    }
    this.s.moves = this.s.moves.filter((x) => x.id !== moveId)
    this.save()
  }

  async resources(): Promise<ResourcesSummary> {
    await delay()
    const live = this.s.donations.filter((d) => !d.cancelled_reason)
    const donated = live.reduce((t, d) => t + d.amount, 0)
    const regular = live.filter((d) => this.s.allocations.some((a) => a.donation_id === d.id))
      .reduce((t, d) => t + d.amount, 0)
    const stockValue = this.s.items.reduce((t, i) => t + Math.max(0, this.stockOf(i.id!)) * i.est_value, 0)
    const month = todayISO().slice(0, 7)
    return {
      cash_total: donated,
      funds: [],
      donated_total: donated,
      spent_total: 0,
      regular_total: regular,
      one_off_total: donated - regular,
      regular_donors: new Set(this.s.pledges.filter((p) => p.status === 'active').map((p) => p.donor_id)).size,
      donors_total: this.s.donors.length,
      items_count: this.s.items.length,
      stock_value: stockValue,
      in_this_month: this.s.moves.filter((m) => m.direction === 'in' && m.created_at.slice(0, 7) === month).length,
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

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { compareAid, isAidSort } from '../aidSort'
import { arNorm, toLatinDigits } from '../arabic'
import { compressImage } from '../image'
import { STATUS_LABEL } from '../labels'
import { areaSubtree } from '../permissions'
import type {
  AppUser, ApprovalRequest, Area, Category, DashboardStats, DocumentRec, Duplicate, Family, FamilyDocs, FamilyFilter,
  FamilyFull, FamilyInput, FamilyMember, FamilyStatus, ImportBatch, ImportResult, ImportRow, MemberUpdate, NewMember, Settings, Task,
  Volunteer, VoteChoice,
  Donation, DonorInput, DonorRow, MonthReport, MonthSummary, Pledge, PledgeDue, Receipt, Fund, MoneyMoves, DonorStatement,
  DeletableEntity, DeletedRecord, ReportFamily, DonorReportRow,
  AidDue, AidPlan, AidPlanInput, AidRow, AidSummary, AidType,
  ItemInput, ResourcesSummary, StockMove, StoreItem, StorageUsage,
} from '../types'
import { normalizeUsername, passwordError, usernameError, usernameToEmail } from '../accounts'
import { cairoDate } from '../period'
import { matchesStage } from '../education'
import type { Repo } from './repo'

const FAMILY_COLS = 'id,code,head_name,national_id,spouse_name,spouse_national_id,spouse_status,phones,address,landmark,area_id,members_count,monthly_income,income_source,housing,rent,has_provider,need_score,status,status_note,next_review_at,notes,created_at,created_by,family_categories(category_id)'

type FamilyRow = Omit<Family, 'category_ids'> & { family_categories: { category_id: string }[]; family_members?: unknown }
// family_members بيرجع بس لما فلتر ولاد/بنات شغال (inner join) — مش جزء من الحالة
const toFamily = ({ family_categories, family_members: _fm, ...f }: FamilyRow): Family =>
  ({ ...f, monthly_income: Number(f.monthly_income), rent: Number(f.rent), category_ids: family_categories.map((c) => c.category_id) })

/** اسم الملف الأصلي — والقديم اللي مالوش اسم بيتاخد من مفتاح التخزين */
const docName = (d: { file_name?: string | null; storage_path: string }) =>
  d.file_name || d.storage_path.split('/').pop()?.replace(/^[0-9a-f-]{36}-/, '') || d.storage_path

/** PostgREST بيرجّع ١٠٠٠ صف بالكتير في الطلب، وقايمة in() الطويلة بتكسر طول الرابط */
const PAGE_ROWS = 1000
const IN_CHUNK = 150

/**
 * رسايل RLS بتطلع بالإنجليزي ومابتقولش للمستخدم يعمل إيه.
 * دي بتترجمها لسبب مفهوم مع الخطوة اللي تحلّه.
 */
function rlsError(msg: string, what: string): string {
  if (/row-level security/i.test(msg)) {
    return `مش من صلاحيتك ${what}. لو انت المدير، اعمل تسجيل خروج ودخول تاني — ولو الرسالة فضلت، يبقى حسابك مش متربط بدور في قاعدة البيانات.`
  }
  if (/permission denied/i.test(msg)) return 'الجلسة انتهت — اعمل تسجيل خروج ودخول تاني'
  return msg
}

/** ترجمة أخطاء Postgres لصفوف الاستيراد */
function importError(msg: string): string {
  if (/duplicate key.*national_id/i.test(msg)) return 'الرقم القومي متسجّل بالفعل'
  if (/violates row-level security/i.test(msg)) return 'مش من صلاحيتك تسجّل في المنطقة دي'
  if (/invalid input syntax/i.test(msg)) return 'في عمود قيمته مش مفهومة'
  if (/value too long/i.test(msg)) return 'في قيمة أطول من المسموح'
  return msg
}

function check<T>(r: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (r.error) throw new Error(r.error.message)
  return r.data as NonNullable<T>
}

export class SupabaseRepo implements Repo {
  readonly mode = 'supabase' as const
  private sb: SupabaseClient
  private areasCache: Area[] | null = null
  private catsCache: Category[] | null = null

  private url: string
  private key: string

  constructor(url: string, key: string) {
    this.url = url
    this.key = key
    this.sb = createClient(url, key)
  }

  private async uid() {
    const { data } = await this.sb.auth.getUser()
    if (!data.user) throw new Error('سجّل الدخول الأول')
    return data.user.id
  }

  /** ترجمة رسايل Supabase للعربي */
  private authError(msg: string): Error {
    if (/invalid login credentials/i.test(msg)) return new Error('اسم المستخدم أو كلمة السر مش صح')
    if (/already registered|already exists/i.test(msg)) return new Error('اسم المستخدم ده محجوز — اختار اسم تاني')
    if (/email not confirmed/i.test(msg)) return new Error('لازم تقفل "Confirm email" من إعدادات Supabase (شوف README)')
    if (/signups not allowed|signup.*disabled/i.test(msg)) return new Error('التسجيل مقفول في Supabase — فعّل Email provider (شوف README)')
    if (/rate limit/i.test(msg)) return new Error('محاولات كتير ورا بعض — استنى دقيقة وحاول تاني')
    return new Error(msg)
  }

  // ---------- الدخول ----------
  private async loadUser(id: string): Promise<AppUser | null> {
    const p = await this.sb.from('profiles').select('id,full_name,username,phone,area_id,is_active').eq('id', id).maybeSingle()
    if (!p.data) return null
    const roles = check(await this.sb.from('user_roles').select('role,area_id').eq('user_id', id))
    return { ...p.data, username: p.data.username ?? '', roles: roles as AppUser['roles'] }
  }

  async needsSetup() {
    return check(await this.sb.rpc('needs_setup')) as boolean
  }

  async registerAdmin(m: { full_name: string; username: string; password: string }) {
    const e = usernameError(m.username) ?? passwordError(m.password)
    if (e) throw new Error(e)
    if (!(await this.needsSetup())) throw new Error('حساب المدير اتعمل قبل كده — سجّل دخول')
    const { data, error } = await this.sb.auth.signUp({
      email: usernameToEmail(m.username), password: m.password,
      options: { data: { full_name: m.full_name.trim(), username: normalizeUsername(m.username) } },
    })
    if (error) throw this.authError(error.message)
    if (!data.session) throw new Error('الحساب اتعمل بس لازم تقفل "Confirm email" من إعدادات Supabase وبعدين تسجّل دخول (شوف README)')
    const u = await this.loadUser(data.user!.id)
    if (!u) throw new Error('حصلت مشكلة في إنشاء الملف — اتأكد إنك شغّلت setup.sql')
    return u
  }

  async currentUser() {
    const { data } = await this.sb.auth.getSession()
    if (!data.session) return null
    const u = await this.loadUser(data.session.user.id)
    if (u && !u.is_active) { await this.sb.auth.signOut(); return null }
    return u
  }

  async signIn(username: string, password: string) {
    const { data, error } = await this.sb.auth.signInWithPassword({ email: usernameToEmail(username), password })
    if (error) throw this.authError(error.message)
    const u = await this.loadUser(data.user.id)
    if (!u) throw new Error('الحساب موجود لكن مالوش ملف — كلّم مدير الجمعية')
    if (!u.is_active) { await this.sb.auth.signOut(); throw new Error('الحساب ده موقوف — كلّم مدير الجمعية') }
    return u
  }

  async signOut() { await this.sb.auth.signOut() }

  // ---------- الأعضاء ----------
  /**
   * إضافة عضو من غير ما المدير يخرج من حسابه:
   * عميل Supabase تاني مؤقت (من غير حفظ جلسة) بيعمل التسجيل، وبعدين المدير يدّي الأدوار.
   */
  async createMember(m: NewMember) {
    const e = usernameError(m.username) ?? passwordError(m.password)
    if (e) throw new Error(e)
    if (!m.full_name.trim()) throw new Error('اكتب اسم العضو')
    const username = normalizeUsername(m.username)
    // الدعوة الأول: من غيرها القاعدة بترفض أي تسجيل (التسجيل الذاتي مقفول)،
    // والأدوار بتتعلّق على الدعوة فالعضو بيخرج بأدواره من أول لحظة.
    const inv = await this.sb.from('member_invites').insert({
      username, full_name: m.full_name.trim(), phone: m.phone, roles: m.roles, created_by: await this.uid(),
    }).select('username').single()
    if (inv.error) {
      throw new Error(/duplicate key/i.test(inv.error.message)
        ? 'اسم المستخدم ده متحجوز أو مدعو بالفعل — اختار اسم تاني'
        : inv.error.message)
    }
    const temp = createClient(this.url, this.key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'athar-member-create' },
    })
    try {
      const { data, error } = await temp.auth.signUp({
        email: usernameToEmail(username), password: m.password,
        options: { data: { full_name: m.full_name.trim(), username, phone: m.phone } },
      })
      if (error) throw this.authError(error.message)
      const id = data.user?.id
      // Supabase بيرجّع user من غير identities لو الإيميل متسجّل قبل كده
      if (!id || data.user?.identities?.length === 0) throw new Error('اسم المستخدم ده محجوز — اختار اسم تاني')
      await temp.auth.signOut().catch(() => {})
      return id
    } catch (e) {
      // التسجيل فشل؟ نشيل الدعوة عشان الاسم ما يفضلش محجوز
      await this.sb.from('member_invites').delete().eq('username', username).is('used_at', null)
      throw e
    }
  }

  async updateMember(id: string, m: MemberUpdate) {
    const me = await this.uid()
    if (id === me && (!m.is_active || !m.roles.some((r) => r.role === 'admin'))) throw new Error('مينفعش توقف حسابك أو تشيل منه صلاحية المدير')
    check(await this.sb.from('profiles').update({ full_name: m.full_name.trim(), phone: m.phone, is_active: m.is_active }).eq('id', id))
    check(await this.sb.from('user_roles').delete().eq('user_id', id))
    if (m.roles.length) check(await this.sb.from('user_roles').insert(m.roles.map((r) => ({ ...r, user_id: id }))))
  }

  async resetPassword(id: string, password: string) {
    const e = passwordError(password)
    if (e) throw new Error(e)
    check(await this.sb.rpc('admin_set_password', { p_user: id, p_password: password }))
  }

  // ---------- المرجعيات ----------
  async listAreas() {
    this.areasCache ??= check(await this.sb.from('areas').select('id,name,parent_id').is('deleted_at', null).order('name')) as Area[]
    return this.areasCache
  }
  async saveArea(a: Partial<Area> & { name: string }) {
    this.areasCache = null
    const q = a.id
      ? this.sb.from('areas').update({ name: a.name, parent_id: a.parent_id ?? null }).eq('id', a.id)
      : this.sb.from('areas').insert({ name: a.name, parent_id: a.parent_id ?? null })
    return check(await q.select('id,name,parent_id').single()) as Area
  }
  async listCategories() {
    this.catsCache ??= check(await this.sb.from('categories').select('id,code,name').is('deleted_at', null).order('sort')) as Category[]
    return this.catsCache
  }
  async saveCategory(name: string, id?: string) {
    const r = check(await this.sb.rpc('save_category', { p_name: name, p_id: id ?? null }))
    this.catsCache = null
    return r as string
  }
  async getSettings(): Promise<Settings> {
    const rows = check(await this.sb.from('settings').select('key,value')) as { key: string; value: unknown }[]
    const get = (k: string) => rows.find((r) => r.key === k)?.value
    return {
      quorum: (get('quorum') as Settings['quorum']) ?? { mode: 'count', normal: 3, urgent: 2 },
      review_months: Number(get('review_months') ?? 6),
      org_name: String(get('org_name') ?? 'الجمعية الخيرية'),
      approval_mode: (get('approval_mode') as Settings['approval_mode']) ?? 'committee',
      doc_kinds: Array.isArray(get('doc_kinds')) ? (get('doc_kinds') as Settings['doc_kinds']) : [],
    }
  }
  async saveSettings(s: Settings) {
    check(await this.sb.from('settings').upsert([
      { key: 'quorum', value: s.quorum }, { key: 'review_months', value: s.review_months },
      { key: 'org_name', value: s.org_name }, { key: 'approval_mode', value: s.approval_mode },
      { key: 'doc_kinds', value: s.doc_kinds ?? [] },
    ]))
  }
  async listUsers() {
    const profiles = check(await this.sb.from('profiles').select('id,full_name,username,phone,area_id,is_active').is('deleted_at', null).order('full_name'))
    const roles = (await this.sb.from('user_roles').select('user_id,role,area_id')).data ?? []
    return profiles.map((p) => ({
      ...p, username: p.username ?? '',
      roles: roles.filter((r) => r.user_id === p.id).map(({ role, area_id }) => ({ role, area_id })),
    })) as AppUser[]
  }

  // ---------- الحالات ----------
  /** استعلام الحالات بفلتر القايمة — نفسه للعرض وللتنزيل */
  private async familiesQuery(cols: string, f: FamilyFilter, count: boolean) {
    const cats = f.category_ids?.filter(Boolean) ?? []
    if (cats.length) cols = cols.replace('family_categories(', 'family_categories!inner(')
    const kids = f.children === 'boys' ? 'ابن' : f.children === 'girls' ? 'ابنة' : ''
    if (kids) cols += ',family_members!inner(relation)'
    let q = this.sb.from('families').select(cols, count ? { count: 'exact' } : undefined).is('deleted_at', null)
    if (f.q) {
      // PostgREST بيفسّر الرموز دي جوه or(...) — بنشيلها عشان البحث ما يكسرش
      const raw = toLatinDigits(f.q).trim().replace(/[%,()*{}\\"'.]/g, ' ').trim()
      const name = arNorm(raw)          // «احمد» تلاقي «أحمد»
      const digits = raw.replace(/\D/g, '')
      const or: string[] = []
      // اسم رب الأسرة، الزوج، أو أي فرد (search_name و search_kids بيتحدّثوا من القاعدة)
      if (name) or.push(`search_name.ilike.%${name}%`, `search_kids.ilike.%${name}%`, `code.ilike.%${raw}%`)
      // جزء من الرقم كفاية: آخر أرقام التليفون أو نص الرقم القومي
      if (digits.length >= 3) or.push(`national_id.ilike.%${digits}%`, `spouse_national_id.ilike.%${digits}%`, `search_kids.ilike.%${digits}%`, `search_phones.ilike.%${digits}%`)
      if (or.length) q = q.or(or.join(','))
    }
    if (f.area_id) q = q.in('area_id', [...areaSubtree(await this.listAreas(), f.area_id)])
    if (cats.length) q = q.in('family_categories.category_id', cats)
    if (f.status) q = q.eq('status', f.status)
    if (kids) q = q.eq('family_members.relation', kids).is('family_members.deleted_at', null)
    const sort = f.sort ?? 'need'
    // id في الآخر: ترتيب ثابت، عشان الصفحات ماتكررش ولا تفوّت حالة.
    // جوه object: الاستعلام نفسه thenable، فلو رجع لوحده من async كان هيتنفّذ هنا
    return { q: (sort === 'need' ? q.order('need_score', { ascending: false })
      : sort === 'name' ? q.order('head_name') : q.order('created_at', { ascending: false })).order('id') }
  }

  /** قيمة المساعدة الشهرية الشغالة لكل أسرة */
  private async monthlyAid(): Promise<Map<string, number>> {
    const plans = await this.fetchAll<{ family_id: string; amount: number }>(
      () => this.sb.from('aid_plans').select('family_id,amount')
        .eq('status', 'active').eq('frequency', 'monthly').is('deleted_at', null).order('id'))
    return new Map(plans.map((p) => [p.family_id, Number(p.amount)]))
  }

  /** الأسر اللي فيها فرد في المرحلة المطلوبة — التصنيف نفسه زي اللي في الشاشة بالظبط */
  private async stageFamilyIds(f: FamilyFilter): Promise<Set<string>> {
    const members = await this.fetchAll<{ family_id: string; education: string; relation: string }>(
      () => this.sb.from('family_members').select('family_id,education,relation')
        .is('deleted_at', null).not('education', 'is', null).order('id'))
    return new Set(members.filter((m) => matchesStage(m, [f.education!], f.children)).map((m) => m.family_id))
  }

  async listFamilies(f: FamilyFilter) {
    const size = f.pageSize ?? 25
    const page = f.page ?? 0
    const aidSort = isAidSort(f.sort) ? f.sort : null
    if (f.education || aidSort) {
      // المرحلة مستنتجة من نص حر، والمساعدة في جدول تاني: بنجيب أرقام النتايج كلها بالترتيب،
      // نفلترها ونرتبها، وبعدين نجيب صفحة واحدة
      const [all, inStage, aid] = await Promise.all([
        this.fetchAll<{ id: string }>(() => ({
          range: async (a: number, b: number) => (await this.familiesQuery('id,family_categories(category_id)', f, false)).q.range(a, b),
        })),
        f.education ? this.stageFamilyIds(f) : null,
        aidSort ? this.monthlyAid() : null,
      ])
      let ids = all.map((x) => x.id)
      if (inStage) ids = ids.filter((id) => inStage.has(id))
      if (aidSort) ids.sort((x, y) => compareAid(aidSort, aid!.get(x), aid!.get(y)))
      const slice = ids.slice(page * size, page * size + size)
      const found = slice.length
        ? check(await this.sb.from('families').select(FAMILY_COLS).in('id', slice)) as unknown as FamilyRow[]
        : []
      const byId = new Map(found.map((r) => [r.id, r]))
      return {
        rows: slice.flatMap((id) => { const r = byId.get(id); return r ? [{ ...toFamily(r), monthly_aid: aid?.get(id) ?? null }] : [] }),
        total: ids.length,
      }
    }
    const { q } = await this.familiesQuery(FAMILY_COLS, f, true)
    const res = await q.range(page * size, page * size + size - 1)
    if (res.error) throw new Error(res.error.message)
    return { rows: (res.data as unknown as FamilyRow[]).map(toFamily), total: res.count ?? 0 }
  }

  async getFamily(id: string): Promise<FamilyFull | null> {
    const fr = await this.sb.from('families').select(FAMILY_COLS).eq('id', id).maybeSingle()
    if (!fr.data) return null
    const [members, assessments, documents, audit, req] = await Promise.all([
      this.sb.from('family_members').select('*').eq('family_id', id).is('deleted_at', null).order('created_at'),
      this.sb.from('assessments').select('*').eq('family_id', id).is('deleted_at', null).order('visit_date', { ascending: false }),
      this.sb.from('documents').select('*').eq('owner_type', 'family').eq('owner_id', id).is('deleted_at', null).order('created_at', { ascending: false }),
      this.sb.from('audit_log').select('at,user_id,action,old,new').eq('table_name', 'families').eq('row_id', id).order('at', { ascending: false }).limit(50),
      this.sb.from('approval_requests').select('*, approvals(member_id,vote,note,voted_at)').eq('entity_id', id).eq('status', 'open').maybeSingle(),
    ])
    const label = (v: unknown) => STATUS_LABEL[v as FamilyStatus] ?? String(v ?? '—')
    const history = (audit.data ?? []).map((h) => {
      const changed = h.old?.status !== h.new?.status
      const note = changed ? h.new?.status_note : null
      return {
        at: h.at, user_id: h.user_id, action: h.action,
        detail: h.action === 'insert' ? 'تسجيل الحالة'
          : changed ? `تغيير الحالة: ${label(h.old?.status)} ← ${label(h.new?.status)}${note ? ` — ${note}` : ''}`
            : 'تعديل بيانات الحالة',
      }
    })
    return {
      ...toFamily(fr.data as unknown as FamilyRow),
      members: members.data ?? [], assessments: assessments.data ?? [],
      documents: (documents.data ?? []).map((d) => ({ ...d, file_name: docName(d) })),
      history,
      open_request: req.data ? this.toRequest(req.data) : null,
    }
  }

  /** درجة الاحتياج بتتحسب في القاعدة (trigger families_score) — مش بنبعتها من المتصفح */
  async saveFamily(input: FamilyInput) {
    const { members, category_ids, id, ...data } = input
    let familyId = id
    if (familyId) {
      check(await this.sb.from('families').update(data).eq('id', familyId))
      check(await this.sb.from('family_categories').delete().eq('family_id', familyId))
    } else {
      const r = await this.sb.from('families')
        .insert({ ...data, members_count: Math.max(1, members.length) })
        .select('id').single()
      if (r.error) throw new Error(rlsError(r.error.message, 'تسجّل حالة جديدة'))
      const row = r.data as { id: string }
      familyId = row.id as string
      if (members.length) check(await this.sb.from('family_members').insert(members.map((m) => ({ ...m, family_id: familyId }))))
    }
    if (category_ids.length) check(await this.sb.from('family_categories').insert(category_ids.map((c) => ({ family_id: familyId, category_id: c }))))
    return familyId!
  }

  /** [C1] السبب بيتكتب في سجل التدقيق جوه الدالة، فمش بيضيع */
  async setFamilyStatus(id: string, status: FamilyStatus, note: string) {
    check(await this.sb.rpc('set_family_status', { p_family: id, p_status: status, p_note: note }))
  }

  async decideFamily(id: string, approved: boolean, note: string) {
    check(await this.sb.rpc('decide_family', { p_family: id, p_approved: approved, p_note: note }))
  }

  async deleteRecord(entity: DeletableEntity, id: string, note: string) {
    check(await this.sb.rpc('delete_record', { p_entity: entity, p_id: id, p_note: note }))
  }
  async restoreRecord(entity: DeletableEntity, id: string) {
    check(await this.sb.rpc('restore_record', { p_entity: entity, p_id: id }))
  }
  async purgeRecord(entity: DeletableEntity, id: string) {
    // المستند: الملف نفسه بيتشال من التخزين كمان، مش السطر بس
    if (entity === 'document') {
      const doc = await this.sb.from('documents').select('storage_path').eq('id', id).maybeSingle()
      check(await this.sb.rpc('purge_record', { p_entity: entity, p_id: id }))
      if (doc.data?.storage_path) await this.sb.storage.from('documents').remove([doc.data.storage_path])
      return
    }
    check(await this.sb.rpc('purge_record', { p_entity: entity, p_id: id }))
  }
  async listDeleted() {
    return check(await this.sb.rpc('deleted_records')) as DeletedRecord[]
  }

  async findDuplicates(nationalId: string | null, phones: string[], excludeId?: string) {
    const r = await this.sb.rpc('find_family_duplicates', { p_national_id: nationalId || null, p_phones: phones.filter(Boolean), p_exclude: excludeId ?? null })
    return check(r) as Duplicate[]
  }

  /** عدد الأفراد بس — الدرجة بتتحسب في القاعدة لوحدها */
  private async refreshFamily(familyId: string) {
    const { count } = await this.sb.from('family_members')
      .select('id', { count: 'exact', head: true }).eq('family_id', familyId).is('deleted_at', null)
    await this.sb.from('families').update({ members_count: Math.max(1, count ?? 1) }).eq('id', familyId)
  }
  async saveMember(m: Parameters<Repo['saveMember']>[0]) {
    const { id, ...data } = m
    check(await (id ? this.sb.from('family_members').update(data).eq('id', id) : this.sb.from('family_members').insert(data)))
    await this.refreshFamily(m.family_id)
  }
  async removeMember(id: string) {
    const row = check(await this.sb.from('family_members').update({ deleted_at: new Date().toISOString() }).eq('id', id).select('family_id').single())
    await this.refreshFamily(row.family_id)
  }

  async addAssessment(a: Parameters<Repo['addAssessment']>[0]) {
    check(await this.sb.from('assessments').insert({ ...a }))
  }

  async addDocument(familyId: string, kind: string, file: File, sensitive: boolean): Promise<DocumentRec> {
    // مفتاح التخزين بيتولّد نضيف: مفيش مسافات ولا عربي ولا رموز.
    // أسماء زي "Screenshot 2026-10-10 at 15.53.12.png" كانت بتعمل
    // مفتاح مكسور فالملف مايفتحش بعدين. الاسم الأصلي بيتخزّن في
    // العمود file_name وبيتعرض زي ما هو.
    // الصورة بتتصغّر قبل الرفع — نفس الوضوح ومساحة أقل بكتير
    const { file: small } = await compressImage(file)
    const ext = (small.name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? 'bin').toLowerCase()
    const path = `families/${familyId}/${crypto.randomUUID()}.${ext}`
    check(await this.sb.storage.from('documents').upload(path, small, { contentType: small.type || undefined }))
    const row = check(await this.sb.from('documents').insert({
      owner_type: 'family', owner_id: familyId, kind, storage_path: path,
      is_sensitive: sensitive, file_name: file.name, size_bytes: small.size,
    }).select('*').single())
    return { ...row, file_name: file.name }
  }
  async removeDocument(id: string, note: string) {
    check(await this.sb.rpc('remove_document', { p_doc: id, p_note: note }))
  }
  async documentUrl(doc: DocumentRec) {
    const r = await this.sb.storage.from('documents').createSignedUrl(doc.storage_path, 600)
    if (r.error) {
      throw new Error(/not found|does not exist/i.test(r.error.message)
        ? 'الملف مش موجود في التخزين — غالبًا اترفع بمشكلة، ارفعه تاني'
        : `مش قادر أفتح الملف: ${r.error.message}`)
    }
    return r.data.signedUrl
  }

  async familyDocuments(sel: { ids: string[] } | { filter: FamilyFilter }): Promise<FamilyDocs[]> {
    type Row = { id: string; code: string; head_name: string; family_categories: { category_id: string }[] }
    const cols = 'id,code,head_name,family_categories(category_id)'
    const fams: Row[] = []
    if ('ids' in sel) {
      const ids = [...new Set(sel.ids)]
      for (let i = 0; i < ids.length; i += IN_CHUNK) {
        fams.push(...check(await this.sb.from('families').select(cols).is('deleted_at', null)
          .in('id', ids.slice(i, i + IN_CHUNK))) as unknown as Row[])
      }
    } else {
      for (let from = 0; ; from += PAGE_ROWS) {
        const { q } = await this.familiesQuery(cols, sel.filter, false)
        const page = check(await q.range(from, from + PAGE_ROWS - 1)) as unknown as Row[]
        fams.push(...page)
        if (page.length < PAGE_ROWS) break
      }
    }
    if ('filter' in sel && sel.filter.education) {
      const inStage = await this.stageFamilyIds(sel.filter)
      fams.splice(0, fams.length, ...fams.filter((x) => inStage.has(x.id)))
    }
    const docs = new Map<string, DocumentRec[]>()
    const ids = fams.map((x) => x.id)
    for (let i = 0; i < ids.length; i += IN_CHUNK) {
      for (let from = 0; ; from += PAGE_ROWS) {
        const page = check(await this.sb.from('documents')
          .select('id,owner_id,kind,file_name,size_bytes,storage_path,is_sensitive,created_at,created_by')
          .eq('owner_type', 'family').in('owner_id', ids.slice(i, i + IN_CHUNK)).is('deleted_at', null)
          .order('created_at').order('id').range(from, from + PAGE_ROWS - 1)) as DocumentRec[]
        for (const d of page) {
          if (!docs.has(d.owner_id)) docs.set(d.owner_id, [])
          docs.get(d.owner_id)!.push({ ...d, file_name: docName(d) })
        }
        if (page.length < PAGE_ROWS) break
      }
    }
    // مع الفلتر بالتصنيف، الـ inner join بيرجّع التصنيفات المطابقة بس — وده اللي عايزينه للفولدر
    return fams.map((x) => ({
      id: x.id, code: x.code, head_name: x.head_name,
      category_ids: x.family_categories.map((c) => c.category_id),
      documents: docs.get(x.id) ?? [],
    }))
  }
  async documentBlob(doc: DocumentRec) {
    const r = await this.sb.storage.from('documents').download(doc.storage_path)
    if (r.error || !r.data) {
      const msg = r.error?.message ?? ''
      throw new Error(/not found|does not exist|object not found/i.test(msg) || (r.error as { status?: number } | null)?.status === 400
        ? 'الملف مش موجود في التخزين' : msg || 'التحميل فشل')
    }
    return r.data
  }
  async logDocumentsExport(e: { scope: string; families: number; files: number; failed: number }) {
    check(await this.sb.rpc('log_documents_export', { p_scope: e.scope, p_families: e.families, p_files: e.files, p_failed: e.failed }))
  }

  // ---------- اللجنة ----------
  private toRequest(r: Record<string, unknown> & { approvals?: ApprovalRequest['votes'] }): ApprovalRequest {
    const { approvals, ...rest } = r
    return { ...(rest as unknown as ApprovalRequest), votes: approvals ?? [] }
  }
  async submitForApproval(familyId: string, summary: string, urgent: boolean) {
    check(await this.sb.rpc('submit_family_for_approval', { p_family: familyId, p_summary: summary || null, p_urgent: urgent }))
  }
  async listRequests(status: 'open' | 'closed') {
    let q = this.sb.from('approval_requests').select('*, approvals(member_id,vote,note,voted_at)')
    q = status === 'open'
      ? q.eq('status', 'open').order('is_urgent', { ascending: false }).order('created_at')
      : q.neq('status', 'open').order('decided_at', { ascending: false }).limit(100)
    return (check(await q) as Record<string, unknown>[]).map((r) => this.toRequest(r))
  }
  async castVote(requestId: string, vote: VoteChoice, note: string) {
    const member_id = await this.uid()
    check(await this.sb.from('approvals').upsert({ request_id: requestId, member_id, vote, note: note || null, voted_at: new Date().toISOString() }, { onConflict: 'request_id,member_id' }))
  }
  async withdrawRequest(requestId: string, note: string) {
    check(await this.sb.rpc('withdraw_request', { p_request: requestId, p_note: note }))
  }
  async committeeSize() { return check(await this.sb.rpc('committee_size')) as number }

  // ---------- المتطوعين والمهام ----------
  async listVolunteers() {
    return check(await this.sb.from('volunteers').select('id,profile_id,skills,has_car,available_days,notes').is('deleted_at', null)) as Volunteer[]
  }
  async saveVolunteer(v: Parameters<Repo['saveVolunteer']>[0]) {
    const { id, ...data } = v
    check(await (id ? this.sb.from('volunteers').update(data).eq('id', id) : this.sb.from('volunteers').insert(data)))
  }
  async listTasks(f: Parameters<Repo['listTasks']>[0]) {
    let q = this.sb.from('tasks').select('*').is('deleted_at', null)
    if (f.assignee_id) q = q.eq('assignee_id', f.assignee_id)
    if (f.family_id) q = q.eq('family_id', f.family_id)
    if (f.status === 'open') q = q.in('status', ['new', 'in_progress'])
    else if (f.status) q = q.eq('status', f.status)
    return check(await q.order('due_at', { ascending: true, nullsFirst: false }).limit(500)) as Task[]
  }
  async saveTask(t: Partial<Task> & { title: string }) {
    const { id, ...data } = t
    if (id) check(await this.sb.from('tasks').update(data).eq('id', id))
    else check(await this.sb.from('tasks').insert({ ...data, assigned_by: await this.uid() }))
  }
  async updateTaskStatus(id: string, status: Task['status'], note?: string) {
    check(await this.sb.from('tasks').update({
      status, ...(status === 'done' ? { done_at: new Date().toISOString(), done_note: note || null } : {}),
    }).eq('id', id))
  }

  // ---------- الاستيراد ----------
  async importFamilies(fileName: string, rows: ImportRow[], skipDuplicates: boolean): Promise<ImportResult> {
    const me = await this.uid()
    const [areas, cats] = await Promise.all([this.listAreas(), this.listCategories()])

    // كشف التكرار مع الموجود في قاعدة البيانات (على دفعات)
    const nids = [...new Set(rows.map((r) => r.national_id).filter((x): x is string => !!x))]
    const existing = new Map<string, string>()
    for (let i = 0; i < nids.length; i += 300) {
      const part = check(await this.sb.from('families').select('code,head_name,national_id').in('national_id', nids.slice(i, i + 300)))
      part.forEach((f) => existing.set(f.national_id!, `${f.code} — ${f.head_name}`))
    }
    const phones = [...new Set(rows.flatMap((r) => r.phones))]
    const existingPhones = new Map<string, string>()
    for (let i = 0; i < phones.length; i += 200) {
      const part = check(await this.sb.from('families').select('code,head_name,phones').overlaps('phones', phones.slice(i, i + 200)))
      part.forEach((f) => f.phones.forEach((p: string) => existingPhones.set(p, `${f.code} — ${f.head_name}`)))
    }

    const batch = check(await this.sb.from('import_batches').insert({ file_name: fileName, uploaded_by: me, rows_total: rows.length })
      .select('*').single()) as ImportBatch
    const duplicates: ImportResult['duplicates'] = []
    const failed: ImportResult['failed'] = []
    const toInsert: { row: ImportRow; cats: string[]; n: number }[] = []
    let invalid = 0
    const seenNid = new Set<string>()
    rows.forEach((row, i) => {
      const n = i + 2
      if (!row.head_name) { invalid++; return }
      const nidDup = row.national_id
        ? existing.get(row.national_id) ?? (seenNid.has(row.national_id) ? 'مكرر داخل نفس الملف' : undefined)
        : undefined
      const ex = nidDup ?? row.phones.map((p) => existingPhones.get(p)).find(Boolean)
      if (ex) {
        duplicates.push({ row: n, name: row.head_name, existing: ex })
        // تكرار الرقم القومي ممنوع في القاعدة نفسها، فبيتخطّى دايمًا مهما كان الاختيار
        if (skipDuplicates || nidDup) return
      }
      if (row.national_id) seenNid.add(row.national_id)
      const catIds = row.category_names.map((c) => cats.find((x) => x.name === c.trim() || x.code === c.trim())?.id).filter((x): x is string => !!x)
      toInsert.push({ row, cats: catIds, n })
    })

    const payload = (row: ImportRow) => ({
      head_name: row.head_name, national_id: row.national_id, phones: row.phones, address: row.address,
      area_id: areas.find((a) => a.name === row.area_name?.trim())?.id ?? null,
      members_count: Math.max(1, row.members_count), monthly_income: row.monthly_income, notes: row.notes,
      import_batch_id: batch.id,
    })
    const linkCats = async (familyId: string, ids: string[]) => {
      if (ids.length) await this.sb.from('family_categories').insert(ids.map((c) => ({ family_id: familyId, category_id: c })))
    }

    let imported = 0
    for (let i = 0; i < toInsert.length; i += 200) {
      const chunk = toInsert.slice(i, i + 200)
      const res = await this.sb.from('families').insert(chunk.map((x) => payload(x.row))).select('id')
      if (!res.error) {
        const links = res.data.flatMap((f, k) => chunk[k].cats.map((c) => ({ family_id: f.id, category_id: c })))
        if (links.length) check(await this.sb.from('family_categories').insert(links))
        imported += res.data.length
        continue
      }
      // صف واحد وحش كان بيوقّع الدفعة كلها (٢٠٠ صف) — بنعيد المحاولة صف صف
      for (const item of chunk) {
        const one = await this.sb.from('families').insert(payload(item.row)).select('id').single()
        if (one.error) {
          failed.push({ row: item.n, name: item.row.head_name, reason: importError(one.error.message) })
          continue
        }
        await linkCats(one.data.id as string, item.cats)
        imported++
      }
    }
    const done = check(await this.sb.from('import_batches').update({
      rows_imported: imported, rows_duplicate: duplicates.length, rows_invalid: invalid + failed.length,
    }).eq('id', batch.id).select('*').single()) as ImportBatch
    return { batch: done, duplicates, failed }
  }
  async listImportBatches() {
    return check(await this.sb.from('import_batches').select('*').order('created_at', { ascending: false }).limit(50)) as ImportBatch[]
  }

  // ---------- المساعدات الشهرية ----------
  async listAid(period: string, q?: string): Promise<AidRow[]> {
    const dues = check(await this.sb.from('aid_dues')
      .select('id,plan_id,family_id,period,due_date,amount,paid_amount,status,delivered_at,delivered_by,note')
      .eq('period', period).is('deleted_at', null).order('due_date')) as AidDue[]
    if (!dues.length) return []

    const [plans, fams] = await Promise.all([
      this.sb.from('aid_plans').select('id,aid_type,amount,due_day,note')
        .in('id', [...new Set(dues.map((d) => d.plan_id))]),
      this.sb.from('families').select('id,code,head_name,area_id,phones')
        .in('id', [...new Set(dues.map((d) => d.family_id))]),
    ])
    const planBy = new Map((plans.data ?? []).map((p) => [p.id as string, p]))
    const famBy = new Map((fams.data ?? []).map((f) => [f.id as string, f]))

    const needle = arNorm(q ?? '')
    return dues
      .map((due) => ({
        due: { ...due, amount: Number(due.amount), paid_amount: Number(due.paid_amount) },
        plan: planBy.get(due.plan_id) as AidRow['plan'],
        family: famBy.get(due.family_id) as AidRow['family'],
      }))
      .filter((r) => r.plan && r.family)
      .filter((r) => !needle
        || arNorm(r.family.head_name).includes(needle)
        || r.family.code.toLowerCase().includes(needle)
        || (r.family.phones ?? []).some((p) => p.includes(q ?? '')))
  }

  async familyAid(familyId: string) {
    const [plan, dues] = await Promise.all([
      this.sb.from('aid_plans')
        .select('id,family_id,aid_type,amount,due_day,fund_id,note,status,start_date,end_date')
        .eq('family_id', familyId).eq('frequency', 'monthly').is('deleted_at', null)
        .order('created_at', { ascending: false }).limit(1).maybeSingle(),
      this.sb.from('aid_dues')
        .select('id,plan_id,family_id,period,due_date,amount,paid_amount,status,delivered_at,delivered_by,note')
        .eq('family_id', familyId).is('deleted_at', null).order('due_date', { ascending: false }),
    ])
    return {
      plan: plan.data ? { ...plan.data, amount: Number(plan.data.amount) } as AidPlan : null,
      dues: ((dues.data ?? []) as AidDue[]).map((d) => ({
        ...d, amount: Number(d.amount), paid_amount: Number(d.paid_amount),
      })),
    }
  }

  async saveAidPlan(p: AidPlanInput) {
    return check(await this.sb.rpc('save_aid_plan', {
      p_family: p.family_id, p_type: p.aid_type, p_amount: p.amount,
      p_due_day: p.due_day, p_fund: p.fund_id ?? null, p_note: p.note ?? null, p_id: p.id ?? null,
      p_start: p.start_period ? `${p.start_period}-01` : null,
    })) as string
  }
  async stopAidPlan(id: string, note: string) {
    check(await this.sb.rpc('stop_aid_plan', { p_plan: id, p_note: note }))
  }
  async generateAidDues(period: string) {
    return check(await this.sb.rpc('generate_aid_dues', { p_period: period })) as number
  }
  async deliverAid(dueId: string, by: string | null, note: string, amount?: number | null) {
    check(await this.sb.rpc('deliver_aid', {
      p_due: dueId, p_by: by, p_note: note || null, p_amount: amount ?? null,
    }))
  }
  async cancelAidDelivery(dueId: string, reason: string) {
    check(await this.sb.rpc('cancel_aid_delivery', { p_due: dueId, p_reason: reason }))
  }
  async addOneOffAid(p: { family_id: string; aid_type: AidType; amount: number; note?: string | null; on_date?: string }) {
    return check(await this.sb.rpc('add_one_off_aid', {
      p_family: p.family_id, p_type: p.aid_type, p_amount: p.amount,
      p_fund: null, p_note: p.note ?? null, p_date: p.on_date ?? null,
    })) as string
  }
  async failAid(dueId: string, note: string) {
    check(await this.sb.rpc('fail_aid', { p_due: dueId, p_note: note }))
  }
  async aidSummary(period: string) {
    return check(await this.sb.rpc('aid_month_summary', { p_period: period })) as AidSummary
  }

  // ---------- المخزن والموارد ----------
  async listStock() {
    const rows = check(await this.sb.rpc('stock_levels')) as StoreItem[]
    return rows.map((r) => ({
      ...r,
      est_value: Number(r.est_value), qty: Number(r.qty),
      in_qty: Number(r.in_qty), out_qty: Number(r.out_qty),
    }))
  }
  async stockMoves(f: { item_id?: string; family_id?: string; period?: string }) {
    const rows = check(await this.sb.rpc('stock_moves_list', {
      p_item: f.item_id ?? null, p_family: f.family_id ?? null, p_period: f.period ?? null,
    })) as StockMove[]
    return rows.map((m) => ({ ...m, qty: Number(m.qty), est_value: Number(m.est_value) }))
  }
  async saveItem(i: ItemInput) {
    return check(await this.sb.rpc('save_item', {
      p_name: i.name, p_unit: i.unit, p_category: i.category ?? null,
      p_est_value: i.est_value, p_note: i.note ?? null, p_id: i.id ?? null,
    })) as string
  }
  async stockIn(p: { item_id: string; qty: number; donor_id?: string | null; source?: string | null; note?: string | null; value?: number | null; on?: string | null }) {
    return check(await this.sb.rpc('stock_in', {
      p_item: p.item_id, p_qty: p.qty, p_donor: p.donor_id ?? null,
      p_source: p.source ?? null, p_note: p.note ?? null, p_value: p.value ?? null, p_on: p.on ?? null,
    })) as string
  }
  async stockOut(p: { item_id: string; qty: number; family_id?: string | null; recipient?: string | null; note?: string | null; on?: string | null }) {
    return check(await this.sb.rpc('stock_out', {
      p_item: p.item_id, p_qty: p.qty, p_family: p.family_id ?? null, p_note: p.note ?? null,
      p_recipient: p.recipient ?? null, p_on: p.on ?? null,
    })) as string
  }
  async cancelStockMove(moveId: string, reason: string) {
    check(await this.sb.rpc('cancel_stock_move', { p_move: moveId, p_reason: reason }))
  }
  async resources() {
    const r = check(await this.sb.rpc('resources_summary')) as ResourcesSummary
    const n = (v: unknown) => Number(v ?? 0)
    return {
      ...r,
      cash_total: n(r.cash_total), donated_total: n(r.donated_total), spent_total: n(r.spent_total),
      aid_total: n(r.aid_total), expenses_total: n(r.expenses_total), outside_total: n(r.outside_total),
      regular_total: n(r.regular_total), one_off_total: n(r.one_off_total), stock_value: n(r.stock_value),
      funds: r.funds.map((x) => ({ ...x, balance: n(x.balance) })),
    }
  }

  async storageUsage() {
    return check(await this.sb.rpc('storage_usage')) as StorageUsage
  }

  async attachAidProof(dueId: string, file: File) {
    const { file: small } = await compressImage(file)
    const ext = (small.name.match(/\.([A-Za-z0-9]{1,8})$/)?.[1] ?? 'bin').toLowerCase()
    const path = `aid/${dueId}/${crypto.randomUUID()}.${ext}`
    check(await this.sb.storage.from('documents').upload(path, small, { contentType: small.type || undefined }))
    check(await this.sb.rpc('attach_aid_proof', { p_due: dueId, p_path: path, p_name: file.name }))
  }

  async aidProofs(dueId: string) {
    const rows = check(await this.sb.from('documents')
      .select('id,owner_id,kind,file_name,size_bytes,storage_path,is_sensitive,created_at,created_by')
      .eq('owner_type', 'aid_due').eq('owner_id', dueId).is('deleted_at', null)
      .order('created_at', { ascending: false })) as DocumentRec[]
    return rows.map((d) => ({ ...d, file_name: d.file_name || 'توثيق التسليم' }))
  }


  /** يجيب كل صفوف استعلام على صفحات من ألف (حد PostgREST) */
  private async fetchAll<T>(build: () => { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> }): Promise<T[]> {
    const out: T[] = []
    for (let from = 0; ; from += PAGE_ROWS) {
      const page = check(await build().range(from, from + PAGE_ROWS - 1)) as unknown as T[]
      out.push(...page)
      if (page.length < PAGE_ROWS) break
    }
    return out
  }

  async reportFamilies(): Promise<ReportFamily[]> {
    const MEMBER_COLS = 'id,family_id,name,relation,birth_date,national_id,gender,birth_order,is_orphan,health_note,education'
    const [fams, cats, areas, plans, dues] = await Promise.all([
      this.fetchAll<FamilyRow & { family_members: FamilyMember[] }>(
        () => this.sb.from('families').select(`${FAMILY_COLS},family_members(${MEMBER_COLS})`)
          .is('deleted_at', null).is('family_members.deleted_at', null).order('code').order('id')),
      this.listCategories(),
      this.listAreas(),
      this.fetchAll<{ family_id: string; due_day: number | null; amount: number }>(
        () => this.sb.from('aid_plans').select('family_id,due_day,amount').eq('status', 'active').eq('frequency', 'monthly').is('deleted_at', null).order('id')),
      this.fetchAll<{ family_id: string; paid_amount: number; delivered_at: string }>(
        () => this.sb.from('aid_dues').select('family_id,paid_amount,delivered_at').eq('status', 'delivered').not('delivered_at', 'is', null).is('deleted_at', null).order('delivered_at', { ascending: false }).order('id')),
    ])
    const catName = new Map(cats.map((c) => [c.id, c.name]))
    const areaNm = new Map(areas.map((a) => [a.id, a.name]))
    const plan = new Map<string, { due_day: number | null; amount: number }>()
    for (const p of plans) if (!plan.has(p.family_id)) plan.set(p.family_id, { due_day: p.due_day, amount: Number(p.amount) })
    const last = new Map<string, { amount: number; at: string }>()
    for (const d of dues) if (!last.has(d.family_id)) last.set(d.family_id, { amount: Number(d.paid_amount), at: d.delivered_at })
    return fams.map((row) => {
      const members = row.family_members ?? []
      const family = toFamily(row)
      const l = last.get(family.id)
      return {
        family: { ...family, monthly_income: Number(family.monthly_income), rent: Number(family.rent) },
        area: (family.area_id && areaNm.get(family.area_id)) || '',
        categories: family.category_ids.map((id) => catName.get(id) ?? '').filter(Boolean),
        members: [...members].sort((x, y) => (x.birth_order ?? 99) - (y.birth_order ?? 99) || (x.birth_date ?? '9').localeCompare(y.birth_date ?? '9')),
        due_day: plan.get(family.id)?.due_day ?? null,
        plan_amount: plan.get(family.id)?.amount ?? null,
        last_amount: l ? l.amount : null,
        last_date: l ? cairoDate(l.at) : null,
      }
    })
  }

  async donorsReport(from: string, to: string): Promise<DonorReportRow[]> {
    const lo = new Date(`${from}T00:00:00Z`); lo.setUTCDate(lo.getUTCDate() - 1)
    const hi = new Date(`${to}T00:00:00Z`); hi.setUTCDate(hi.getUTCDate() + 2)
    const rows = await this.fetchAll<{ id: string; amount: number; received_at: string; source_name: string | null; donors: { name: string } | null; funds: { kind: string } | null }>(
      () => this.sb.from('donations').select('id,amount,received_at,source_name,donors(name),funds(kind)')
        .is('cancelled_reason', null).gte('received_at', lo.toISOString()).lt('received_at', hi.toISOString())
        .order('received_at', { ascending: false }).order('id'))
    return rows
      .map((r) => ({ ...r, day: cairoDate(r.received_at) }))
      .filter((r) => r.day >= from && r.day <= to)
      .map((r) => ({ donor_name: r.donors?.name ?? r.source_name ?? '—', received_at: r.day, amount: Number(r.amount), money_type: r.funds?.kind ?? 'sadaqa' }))
  }

  async monthReport(period: string) {
    return check(await this.sb.rpc('month_report', { p_period: period })) as MonthReport
  }

  // ---------- لوحة التحكم ----------
  async dashboard(): Promise<DashboardStats> {
    const d = check(await this.sb.rpc('dashboard_stats')) as DashboardStats
    const empty = { new: 0, researching: 0, pending_approval: 0, approved: 0, suspended: 0, closed: 0, rejected: 0 }
    return { ...d, by_status: { ...empty, ...d.by_status } }
  }

  // ---------- المتبرعين والتحصيل ----------
  /**
   * الكشف من دالة واحدة في القاعدة. قبلها بنولّد استحقاقات الشهر الحالي
   * وما قبله، فالمتبرع المنتظم عمره ما يفضل «من غير استحقاق»، وأي تحصيل
   * يتسجّل له بيتحسب على الشهر صح.
   */
  async listDonors(period: string, q?: string): Promise<DonorRow[]> {
    await this.sb.rpc('ensure_pledge_dues')
    type Raw = {
      id: string; name: string; phone: string | null; notes: string | null; created_at: string
      pledge: (Omit<Pledge, 'amount'> & { amount: number | string }) | null
      due: PledgeDue | null; open_dues: PledgeDue[]
      arrears: number | string; month_paid: number | string; month_count: number; month_last_at: string | null
    }
    const rows = check(await this.sb.rpc('donors_month', { p_period: period, p_q: toLatinDigits(q ?? '').trim() || null })) as Raw[]
    const dueNum = (d: PledgeDue): PledgeDue => ({ ...d, expected_amount: Number(d.expected_amount), paid_amount: Number(d.paid_amount) })
    return rows.map((r) => ({
      donor: { id: r.id, name: r.name, phone: r.phone, notes: r.notes, is_anonymous: false, created_at: r.created_at },
      pledge: r.pledge ? { ...r.pledge, amount: Number(r.pledge.amount) } : null,
      due: r.due ? dueNum(r.due) : null,
      open_dues: (r.open_dues ?? []).map(dueNum),
      arrears: Number(r.arrears),
      month_paid: Number(r.month_paid),
      month_count: r.month_count,
      month_last_at: r.month_last_at,
    }))
  }

  async saveDonor(d: DonorInput) {
    return check(await this.sb.rpc('save_donor', {
      p_name: d.name, p_phone: d.phone, p_notes: d.notes,
      p_monthly: d.monthly > 0 ? d.monthly : 0, p_due_day: d.due_day, p_money_type: d.money_type,
      p_start: d.start_period ?? null, p_id: d.id ?? null,
    })) as string
  }

  async generateMonthDues(period: string) {
    return check(await this.sb.rpc('generate_month_dues', { p_period: period })) as number
  }
  async monthSummary(period: string) {
    const r = check(await this.sb.rpc('month_summary', { p_period: period })) as MonthSummary
    return {
      ...r,
      expected: Number(r.expected), collected: Number(r.collected), received: Number(r.received ?? 0),
      for_this_month: Number(r.for_this_month ?? 0), for_other_months: Number(r.for_other_months ?? 0),
      one_off: Number(r.one_off), arrears: Number(r.arrears ?? 0),
    }
  }
  async recordDonation(d: Parameters<Repo['recordDonation']>[0]) {
    return check(await this.sb.rpc('record_donation', {
      p_donor: d.donor_id, p_amount: d.amount, p_method: d.method,
      p_received_at: d.received_at ?? new Date().toISOString(),
      p_period: d.period ?? null, p_fund: d.fund_id ?? null,
      p_source: d.source ?? null, p_note: d.note ?? null,
    })) as string
  }
  async cancelDonation(id: string, reason: string) {
    check(await this.sb.rpc('cancel_donation', { p_donation: id, p_reason: reason }))
  }
  async waiveDue(dueId: string, note: string) {
    check(await this.sb.rpc('waive_due', { p_due: dueId, p_note: note }))
  }
  async unwaiveDue(dueId: string) {
    check(await this.sb.rpc('unwaive_due', { p_due: dueId }))
  }

  private async donationRows(args: { p_period?: string; p_id?: string }) {
    const rows = check(await this.sb.rpc('donation_rows', { p_period: args.p_period ?? null, p_id: args.p_id ?? null })) as
      (Donation & { donor_name: string; received_by: string | null })[]
    return rows.map((d) => ({
      ...d, amount: Number(d.amount),
      allocations: (d.allocations ?? []).map((a) => ({ ...a, amount: Number(a.amount) })),
    }))
  }

  async listDonations(period: string) {
    return this.donationRows({ p_period: period })
  }

  async getReceipt(donationId: string): Promise<Receipt | null> {
    const [row] = await this.donationRows({ p_id: donationId })
    if (!row) return null
    const { donor_name, received_by, ...donation } = row
    return { donation, donor_name, org_name: (await this.getSettings()).org_name, received_by }
  }

  async donorStatement(donorId: string) {
    const r = check(await this.sb.rpc('donor_statement', { p_donor: donorId })) as DonorStatement
    return {
      dues: r.dues.map((d) => ({ ...d, expected_amount: Number(d.expected_amount), paid_amount: Number(d.paid_amount) })),
      donations: r.donations.map((d) => ({
        ...d, donor_id: donorId, amount: Number(d.amount),
        allocations: (d.allocations ?? []).map((a) => ({ ...a, amount: Number(a.amount) })),
      })),
    }
  }

  async listFunds() {
    return check(await this.sb.from('funds').select('id,name,kind').is('deleted_at', null).order('created_at')) as Fund[]
  }
  async recordExpense(e: Parameters<Repo['recordExpense']>[0]) {
    return check(await this.sb.rpc('record_expense', {
      p_fund: e.fund_id, p_amount: e.amount, p_purpose: e.purpose, p_payee: e.payee ?? null,
      p_paid_at: e.paid_at ?? new Date().toISOString(), p_note: e.note ?? null,
    })) as string
  }
  async cancelExpense(id: string, reason: string) {
    check(await this.sb.rpc('cancel_expense', { p_id: id, p_reason: reason }))
  }
  async moneyMoves(period: string) {
    const r = check(await this.sb.rpc('money_moves', { p_period: period })) as MoneyMoves
    return {
      rows: r.rows.map((x) => ({ ...x, amount: Number(x.amount) })),
      in_total: Number(r.in_total), out_total: Number(r.out_total),
    }
  }
}


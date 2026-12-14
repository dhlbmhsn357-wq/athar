import { needScore } from '../needScore'
import { genderFromRelation } from '../labels'
import type {
  AppUser, ApprovalRequest, Area, Assessment, Category, Family, FamilyMember, FamilyStatus, HistoryEntry,
  Housing, Settings, Task, Volunteer,
} from '../types'

export interface DemoState {
  version: number
  session: string | null
  /** النسخة التجريبية فقط: كلمات السر محفوظة على الجهاز */
  passwords: Record<string, string>
  areas: Area[]
  categories: Category[]
  users: AppUser[]
  settings: Settings
  families: Family[]
  members: FamilyMember[]
  assessments: Assessment[]
  documents: import('../types').DocumentRec[]
  history: (HistoryEntry & { family_id: string })[]
  requests: ApprovalRequest[]
  volunteers: Volunteer[]
  tasks: Task[]
  batches: import('../types').ImportBatch[]
  donors: import('../types').Donor[]
  pledges: import('../types').Pledge[]
  /** voided: اتلغى لأن التعهد اتوقف أو بدايته اتأخرت (مابيتمسحش) */
  dues: (import('../types').PledgeDue & { voided?: boolean })[]
  donations: DemoDonation[]
  funds: import('../types').Fund[]
  /** كل فلوس خرجت: مساعدة لأسرة أو مصروف عام */
  disb: DemoDisb[]
  /** ربط التحصيل بالاستحقاق — عشان الإلغاء يرجّع المبلغ صح */
  allocations: { donation_id: string; due_id: string; amount: number }[]
  receiptSeq: number
  aidPlans: import('../types').AidPlan[]
  aidDues: import('../types').AidDue[]
  items: import('../types').ItemInput[]
  moves: DemoMove[]
  /** سلة المحذوفات: الصفوف نفسها محفوظة عشان الاسترجاع يرجّعها زي ما هي */
  trash: TrashEntry[]
  seq: number
}

export type DemoDonation = import('../types').Donation & { fund_id: string }

export interface DemoDisb {
  id: string
  fund_id: string
  amount: number
  kind: 'monthly_aid' | 'expense'
  family_id: string | null
  aid_due_id: string | null
  payee_name: string | null
  purpose: string | null
  note: string | null
  paid_at: string
  cancelled_reason: string | null
}

/** حركة مخزن زي ما بتتحفظ — الأسماء بتتجاب وقت القراءة */
export interface DemoMove {
  id: string
  item_id: string
  qty: number
  direction: 'in' | 'out'
  moved_on: string
  donor_id: string | null
  source_name: string | null
  family_id: string | null
  recipient_name: string | null
  note: string | null
  est_value: number
  created_at: string
  created_by: string | null
  cancelled: boolean
}

/** نفس صناديق seed.sql */
export const DEMO_FUNDS: import('../types').Fund[] = [
  { id: 'fd-zakat', name: 'صندوق الزكاة', kind: 'zakat' },
  { id: 'fd-sadaqa', name: 'الصدقات العامة', kind: 'sadaqa' },
  { id: 'fd-orphan', name: 'كفالة الأيتام', kind: 'orphan' },
  { id: 'fd-urgent', name: 'الحالات العاجلة', kind: 'urgent' },
]

export interface TrashEntry {
  entity: import('../types').DeletableEntity
  row_id: string
  label: string
  note: string
  deleted_at: string
  deleted_by_name: string | null
  /** اسم المصفوفة في الحالة ← الصفوف اللي اتشالت منها */
  rows: Record<string, unknown[]>
}

// مولّد أرقام عشوائية ثابت عشان البيانات التجريبية تطلع نفسها كل مرة
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const FEMALE = ['فاطمة', 'زينب', 'سعاد', 'نجلاء', 'هناء', 'أمل', 'صفاء', 'رضا', 'سامية', 'منى', 'عزة', 'وفاء', 'نادية', 'حنان', 'إيمان', 'ثريا', 'كريمة', 'سناء']
const MALE = ['محمد', 'أحمد', 'محمود', 'علي', 'حسن', 'إبراهيم', 'عبد الرحمن', 'سيد', 'مصطفى', 'عادل', 'جمال', 'رمضان', 'صابر', 'فتحي', 'عبد الله', 'سعيد']
const FAMILY = ['عبد العزيز', 'السيد', 'الشافعي', 'عبد الحميد', 'البنا', 'منصور', 'الجمال', 'عطية', 'حسانين', 'سليمان', 'الشرقاوي', 'عبد الفتاح', 'زيدان', 'رضوان', 'خليل', 'النجار']
const STREETS = ['شارع الجامع', 'شارع المدرسة', 'شارع البحر', 'خلف الوحدة الصحية', 'شارع السوق', 'بجوار المخبز', 'شارع المحطة', 'حارة الشيخ']
const KIDS_M = ['يوسف', 'عمر', 'آدم', 'مالك', 'زياد', 'حمزة', 'ياسين', 'كريم']
const KIDS_F = ['مريم', 'جنى', 'ملك', 'سلمى', 'رقية', 'حبيبة', 'نور', 'هاجر']

export const DEMO_IDS = {
  admin: 'u-admin', sup: 'u-sup', r1: 'u-r1', r2: 'u-r2',
  c: ['u-c1', 'u-c2', 'u-c3', 'u-c4', 'u-c5'],
}

export function buildDemoState(): DemoState {
  const r = rng(20261009)
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const now = Date.now()
  const daysAgo = (d: number) => new Date(now - d * 864e5).toISOString()

  const areas: Area[] = [
    { id: 'a-town', name: 'البلد', parent_id: null },
    { id: 'a-east', name: 'الحي الشرقي', parent_id: 'a-town' },
    { id: 'a-west', name: 'الحي الغربي', parent_id: 'a-town' },
    { id: 'a-south', name: 'الحي القبلي', parent_id: 'a-town' },
    { id: 'a-north', name: 'الحي البحري', parent_id: 'a-town' },
    { id: 'a-ezba', name: 'العزبة', parent_id: 'a-town' },
  ]
  const leafAreas = areas.slice(1)

  const categories: Category[] = [
    ['cancer', 'مريض سرطان'], ['chronic', 'مرض مزمن'], ['widow', 'أرملة'], ['orphans', 'أيتام'],
    ['divorced', 'مطلقة تعول'], ['elderly', 'كبير سن بلا عائل'], ['disability', 'ذوي إعاقة'],
    ['debtor', 'غارم'], ['student', 'طالب علم'], ['poor', 'أسرة فقيرة'],
  ].map(([code, name]) => ({ id: `c-${code}`, code, name }))
  const cat = (code: string) => `c-${code}`

  const u = (id: string, full_name: string, username: string, roles: AppUser['roles'], phone: string): AppUser =>
    ({ id, full_name, username, phone, area_id: null, is_active: true, roles })
  const users: AppUser[] = [
    u(DEMO_IDS.admin, 'أ. محمود عبد الغني', 'mahmoud', [{ role: 'admin', area_id: null }], '01001234501'),
    u('u-c1', 'د. عبد الله الشريف', 'abdallah', [{ role: 'committee', area_id: null }], '01001234502'),
    u('u-c2', 'الحاج سيد عطية', 'sayed', [{ role: 'committee', area_id: null }], '01001234503'),
    u('u-c3', 'أ. فاطمة الزهراء', 'fatma', [{ role: 'committee', area_id: null }], '01001234504'),
    u('u-c4', 'م. حسن رضوان', 'hassan', [{ role: 'committee', area_id: null }], '01001234505'),
    u('u-c5', 'الشيخ عمر خليل', 'omar.k', [{ role: 'committee', area_id: null }], '01001234506'),
    u(DEMO_IDS.sup, 'إبراهيم منصور', 'ibrahim', [{ role: 'supervisor', area_id: 'a-east' }], '01001234507'),
    u(DEMO_IDS.r1, 'يوسف النجار', 'yousef', [{ role: 'researcher', area_id: null }, { role: 'distributor', area_id: null }], '01001234508'),
    u(DEMO_IDS.r2, 'مريم سليمان', 'mariam', [{ role: 'researcher', area_id: null }], '01001234509'),
    u('u-v1', 'عمر زيدان', 'omar.z', [{ role: 'distributor', area_id: null }], '01001234510'),
    u('u-v2', 'خالد البنا', 'khaled', [{ role: 'researcher', area_id: null }, { role: 'distributor', area_id: null }], '01001234511'),
  ]
  const researchers = [DEMO_IDS.r1, DEMO_IDS.r2, 'u-v2']

  const volunteers: Volunteer[] = [
    { id: 'v-1', profile_id: DEMO_IDS.sup, skills: ['يسوق', 'عنده عربية'], has_car: true, available_days: [0, 1, 2, 3, 4], notes: null },
    { id: 'v-2', profile_id: DEMO_IDS.r1, skills: ['يسوق', 'كتابة وإدخال بيانات'], has_car: false, available_days: [0, 2, 4, 5], notes: null },
    { id: 'v-3', profile_id: DEMO_IDS.r2, skills: ['خلفية طبية'], has_car: false, available_days: [1, 3, 5], notes: 'طالبة صيدلة' },
    { id: 'v-4', profile_id: 'u-v1', skills: ['يسوق', 'عنده عربية'], has_car: true, available_days: [4, 5, 6], notes: null },
    { id: 'v-5', profile_id: 'u-v2', skills: ['تصوير', 'كتابة وإدخال بيانات'], has_car: false, available_days: [0, 1, 2, 3], notes: null },
  ]

  const statusBag: FamilyStatus[] = [
    ...Array(108).fill('approved'), ...Array(7).fill('pending_approval'), ...Array(22).fill('researching'),
    ...Array(16).fill('new'), ...Array(6).fill('suspended'), ...Array(5).fill('closed'), ...Array(3).fill('rejected'),
  ]

  const families: Family[] = []
  const members: FamilyMember[] = []
  const assessments: Assessment[] = []
  const history: DemoState['history'] = []
  let seq = 0

  statusBag.forEach((status, i) => {
    seq++
    const id = `f-${seq}`
    const kind = r()
    const cats: string[] = []
    let headName: string
    let hasProvider = false
    const kids = 1 + Math.floor(r() * 4)
    let orphans = 0
    const mem: Omit<FamilyMember, 'id' | 'family_id' | 'national_id' | 'gender' | 'birth_order'>[] = []
    const fam = pick(FAMILY)

    if (kind < 0.38) {
      headName = `${pick(FEMALE)} ${pick(MALE)} ${fam}`
      cats.push(cat('widow'), cat('orphans')); orphans = kids
      mem.push({ name: headName, relation: 'الأم', birth_date: `${1975 + Math.floor(r() * 15)}-0${1 + Math.floor(r() * 9)}-15`, is_orphan: false, health_note: null, education: null })
    } else if (kind < 0.58) {
      headName = `${pick(MALE)} ${pick(MALE)} ${fam}`
      cats.push(cat(r() < 0.6 ? 'cancer' : 'chronic'))
      mem.push({ name: headName, relation: 'الأب', birth_date: `${1960 + Math.floor(r() * 25)}-05-01`, is_orphan: false, health_note: r() < 0.5 ? 'علاج كيماوي شهري' : 'غسيل كلوي ٣ مرات أسبوعيًا', education: null })
    } else if (kind < 0.68) {
      headName = `${pick(FEMALE)} ${pick(MALE)} ${fam}`
      cats.push(cat('divorced'))
      mem.push({ name: headName, relation: 'الأم', birth_date: `${1985 + Math.floor(r() * 10)}-03-10`, is_orphan: false, health_note: null, education: null })
    } else if (kind < 0.78) {
      headName = `${pick(r() < 0.5 ? MALE : FEMALE)} ${pick(MALE)} ${fam}`
      cats.push(cat('elderly'))
      mem.push({ name: headName, relation: 'الأب', birth_date: `${1940 + Math.floor(r() * 12)}-01-01`, is_orphan: false, health_note: 'ضغط وسكر', education: null })
    } else {
      headName = `${pick(MALE)} ${pick(MALE)} ${fam}`
      cats.push(cat('poor')); hasProvider = true
      if (r() < 0.3) cats.push(cat('debtor'))
      if (r() < 0.25) cats.push(cat('disability'))
      mem.push({ name: headName, relation: 'الأب', birth_date: `${1975 + Math.floor(r() * 15)}-07-20`, is_orphan: false, health_note: null, education: null })
    }
    if (kind > 0.58 && kind < 0.68 && r() < 0.3) cats.push(cat('student'))
    const elderly = cats.includes(cat('elderly'))
    for (let k = 0; k < (elderly ? 0 : kids); k++) {
      const boy = r() < 0.5
      const by = 2008 + Math.floor(r() * 16)
      mem.push({
        name: `${pick(boy ? KIDS_M : KIDS_F)} ${headName.split(' ')[kind < 0.38 || (kind >= 0.58 && kind < 0.68) ? 1 : 0]}`,
        relation: boy ? 'ابن' : 'ابنة', birth_date: `${by}-0${1 + Math.floor(r() * 9)}-0${1 + Math.floor(r() * 9)}`,
        is_orphan: orphans > 0, health_note: null,
        education: by > 2019 ? null : by > 2013 ? `ابتدائي — مدرسة ${pick(['البلد', 'الشهيد', 'النصر'])}` : 'إعدادي / ثانوي',
      })
    }

    const income = pick([0, 0, 600, 900, 1200, 1500, 2200, 3000, 3800])
    const housing: Housing = pick(['rented', 'rented', 'owned', 'family', 'rented', 'other'])
    const rent = housing === 'rented' ? pick([400, 600, 800, 1000, 1200]) : 0
    const area = leafAreas[i % leafAreas.length]
    const createdDays = Math.floor(r() * 400) + 5
    const f: Family = {
      id, code: `F-${String(seq).padStart(5, '0')}`, head_name: headName, status_note: null,
      national_id: r() < 0.92 ? `2${String(Math.floor(r() * 1e13)).padStart(13, '0')}` : null,
      spouse_name: null, spouse_national_id: null, spouse_status: null,
      phones: [`01${pick(['0', '1', '2', '5'])}${String(Math.floor(r() * 1e8)).padStart(8, '0')}`],
      address: `${pick(STREETS)}، ${area.name}`, landmark: r() < 0.4 ? 'بجوار البقال' : null,
      area_id: area.id, members_count: mem.length, monthly_income: income,
      income_source: income === 0 ? null : pick(['معاش تكافل وكرامة', 'عمل باليومية', 'معاش', 'مساعدة من الأهل']),
      housing, rent, has_provider: hasProvider, need_score: 0, status,
      next_review_at: status === 'approved' ? new Date(now + (Math.floor(r() * 200) - 30) * 864e5).toISOString().slice(0, 10) : null,
      notes: null, category_ids: cats, created_at: daysAgo(createdDays),
      created_by: pick(researchers),
    }
    f.need_score = needScore({ ...f, orphans }, categories).total
    families.push(f)
    mem.forEach((m, k) => members.push({ national_id: null, gender: genderFromRelation(m.relation), birth_order: null, ...m, id: `${id}-m${k}`, family_id: id }))
    history.push({ family_id: id, at: f.created_at, user_id: f.created_by, action: 'create', detail: 'تسجيل الحالة' })

    if (['approved', 'pending_approval', 'suspended', 'closed', 'rejected'].includes(status)) {
      const rid = pick(researchers)
      assessments.push({
        id: `as-${seq}`, family_id: id, researcher_id: rid, visit_date: daysAgo(createdDays - 3).slice(0, 10),
        answers: {
          'حالة السكن': pick(['متواضع وبحاجة لترميم', 'غرفة واحدة مشتركة', 'مقبول', 'سيء جدًا — سقف خشب']),
          'الأجهزة': pick(['ثلاجة قديمة فقط', 'لا يوجد أجهزة أساسية', 'أجهزة أساسية']),
          'الديون': pick(['لا يوجد', 'إيجار متأخر ٣ شهور', 'ديون علاج']),
        },
        recommendation: pick(['تستحق مساعدة شهرية نقدية + كرتونة', 'مساعدة شهرية نقدية', 'كفالة الأيتام + كرتونة شهرية', 'علاج شهري']),
        score: f.need_score, created_at: daysAgo(createdDays - 3),
      })
      history.push({ family_id: id, at: daysAgo(createdDays - 3), user_id: rid, action: 'assessment', detail: 'بحث اجتماعي ميداني' })
    }
    if (status === 'approved')
      history.push({ family_id: id, at: daysAgo(createdDays - 7), user_id: null, action: 'approved', detail: 'اعتمدتها اللجنة' })
  })

  // طلبات اللجنة
  const requests: ApprovalRequest[] = []
  const committee = DEMO_IDS.c
  families.filter((f) => f.status === 'pending_approval').forEach((f, i) => {
    const votes = committee.slice(0, i % 3).map((m, k) => ({
      member_id: m, vote: (k === 1 && i === 4 ? 'clarify' : 'approve') as ApprovalRequest['votes'][0]['vote'],
      note: k === 1 && i === 4 ? 'محتاجين تقرير طبي أحدث' : null, voted_at: daysAgo(1),
    }))
    const urgent = i === 0
    requests.push({
      id: `rq-${i + 1}`, entity_type: 'family', entity_id: f.id, title: `اعتماد حالة: ${f.head_name}`,
      summary: assessments.find((a) => a.family_id === f.id)?.recommendation ?? null, amount: null,
      is_urgent: urgent, required_votes: urgent ? 2 : 3, status: 'open', decided_at: null,
      opened_by: DEMO_IDS.sup, created_at: daysAgo(2 + i), votes: urgent ? votes.slice(0, 1) : votes,
    })
  })
  families.filter((f) => f.status === 'approved').slice(0, 6).forEach((f, i) => {
    requests.push({
      id: `rq-h${i}`, entity_type: 'family', entity_id: f.id, title: `اعتماد حالة: ${f.head_name}`,
      summary: null, amount: null, is_urgent: false, required_votes: 3, status: 'approved',
      decided_at: daysAgo(10 + i * 4), opened_by: DEMO_IDS.sup, created_at: daysAgo(14 + i * 4),
      votes: committee.slice(0, 3).map((m) => ({ member_id: m, vote: 'approve', note: null, voted_at: daysAgo(10 + i * 4) })),
    })
  })
  families.filter((f) => f.status === 'rejected').forEach((f, i) => {
    requests.push({
      id: `rq-x${i}`, entity_type: 'family', entity_id: f.id, title: `اعتماد حالة: ${f.head_name}`,
      summary: null, amount: null, is_urgent: false, required_votes: 3, status: 'rejected',
      decided_at: daysAgo(20 + i), opened_by: DEMO_IDS.sup, created_at: daysAgo(25 + i),
      votes: committee.slice(1, 4).map((m) => ({ member_id: m, vote: 'reject', note: 'الدخل كافٍ ويوجد عائل', voted_at: daysAgo(20 + i) })),
    })
  })

  // المهام
  const tasks: Task[] = []
  let t = 0
  const addTask = (x: Partial<Task> & { title: string }) =>
    tasks.push({
      id: `t-${++t}`, type: 'general', details: null, assignee_id: null, assigned_by: DEMO_IDS.sup, due_at: null,
      priority: 'normal', status: 'new', family_id: null, done_note: null, done_at: null, created_at: daysAgo(3), ...x,
    })
  families.filter((f) => f.status === 'new' || f.status === 'researching').slice(0, 14).forEach((f, i) => {
    const assignee = researchers[i % researchers.length]
    addTask({
      type: 'research', title: `بحث اجتماعي: ${f.head_name}`, family_id: f.id, assignee_id: assignee,
      due_at: new Date(now + (i - 4) * 864e5).toISOString().slice(0, 10),
      status: f.status === 'researching' ? 'in_progress' : 'new', priority: i % 5 === 0 ? 'high' : 'normal',
    })
  })
  families.filter((f) => f.status === 'approved' && f.next_review_at && new Date(f.next_review_at).getTime() < now)
    .slice(0, 5).forEach((f, i) => addTask({
      type: 'follow_up', title: `زيارة متابعة (إعادة تقييم): ${f.head_name}`, family_id: f.id,
      assignee_id: researchers[(i + 1) % researchers.length], due_at: new Date(now + i * 2 * 864e5).toISOString().slice(0, 10),
    }))
  addTask({ type: 'escort', title: 'مرافقة الحاج رمضان لمعهد الأورام يوم الخميس', assignee_id: 'u-v1', priority: 'high', due_at: new Date(now + 2 * 864e5).toISOString().slice(0, 10) })
  addTask({ type: 'purchase', title: 'شراء علاج الضغط والسكر لـ ٤ حالات', assignee_id: DEMO_IDS.r2, due_at: new Date(now + 864e5).toISOString().slice(0, 10) })
  addTask({ type: 'general', title: 'إدخال ملف Excel القديم (الحي الغربي)', assignee_id: 'u-v2', status: 'done', done_note: 'اتدخل ٤٠ حالة', done_at: daysAgo(1) })

  // ---------- متبرعين تجريبيين ----------
  const DONOR_NAMES = [
    'الحاج سيد عبد الرحمن', 'م. طارق الشناوي', 'د. هالة عبد العزيز', 'أ. كريم فؤاد',
    'الحاجة زينب مصطفى', 'شركة النيل للمقاولات', 'أ. منى السيد', 'الحاج عبد الله حسن',
    'د. أحمد الديب', 'أ. سلمى عادل', 'الحاج محمود القاضي', 'فاعل خير',
  ]
  const MONTHLY = [100, 150, 200, 250, 300, 500, 500, 750, 1000, 1500, 2000, 0]
  const nowMonth = new Date().toISOString().slice(0, 7)
  const donors: import('../types').Donor[] = []
  const pledges: import('../types').Pledge[] = []
  const dues: import('../types').PledgeDue[] = []
  const donations: DemoDonation[] = []
  const allocations: { donation_id: string; due_id: string; amount: number }[] = []
  DONOR_NAMES.forEach((name, i) => {
    const id = `dn-${i + 1}`
    donors.push({
      id, name,
      phone: `01${pick(['0', '1', '2', '5'])}${String(Math.floor(r() * 1e8)).padStart(8, '0')}`,
      is_anonymous: false, notes: null, created_at: daysAgo(120 - i),
    })
    const amount = MONTHLY[i]
    if (!amount) return
    const dueDay = [1, 5, 10, 15, 28][i % 5]
    pledges.push({
      id: `pl-${i + 1}`, donor_id: id, amount, due_day: dueDay,
      money_type: i % 3 === 0 ? 'zakat' : 'sadaqa', start_period: nowMonth, status: 'active',
    })
    // استحقاق الشهر الحالي، وبعضهم متحصّل كامل أو جزئي
    const paid = i % 4 === 0 ? 0 : i % 4 === 1 ? amount : i % 4 === 2 ? Math.round(amount / 2) : amount
    dues.push({
      id: `du-${i + 1}`, pledge_id: `pl-${i + 1}`, period: nowMonth,
      due_date: `${nowMonth}-${String(dueDay).padStart(2, '0')}`,
      expected_amount: amount, paid_amount: paid,
      status: paid >= amount ? 'paid' : paid > 0 ? 'partial' : 'pending',
    })
    if (paid > 0) {
      const did = `do-${i + 1}`
      donations.push({
        id: did, donor_id: id, amount: paid, method: 'cash', receipt_no: donations.length + 1,
        received_at: `${nowMonth}-01T10:00:00.000Z`, cancelled_reason: null,
        fund_id: i % 3 === 0 ? 'fd-zakat' : 'fd-sadaqa',
      })
      allocations.push({ donation_id: did, due_id: `du-${i + 1}`, amount: paid })
    }
  })

  const settings: Settings = { quorum: { mode: 'count', normal: 3, urgent: 2 }, review_months: 6, org_name: 'جمعية البر والتقوى', approval_mode: 'committee', doc_kinds: [] }

  return {
    version: 8, session: null, passwords: Object.fromEntries(users.map((x) => [x.id, DEMO_PASSWORD])),
    areas, categories, users, settings, families, members, assessments,
    documents: [], history, requests, volunteers, tasks, batches: [], seq,
    donors, pledges, dues, donations, allocations, receiptSeq: donations.length, funds: DEMO_FUNDS, disb: [],
    aidPlans: [], aidDues: [], items: [], moves: [], trash: [],
  }
}

/** كلمة السر لكل حسابات البيانات التجريبية */
export const DEMO_PASSWORD = '123456'

/** بداية نظيفة: مفيش أي حساب، والمناطق والتصنيفات جاهزة — أول واحد يسجّل يبقى المدير */
export function buildEmptyState(): DemoState {
  const full = buildDemoState()
  return {
    ...full, users: [], passwords: {}, families: [], members: [], assessments: [], documents: [],
    history: [], requests: [], volunteers: [], tasks: [], batches: [], seq: 0,
    donors: [], pledges: [], dues: [], donations: [], allocations: [], receiptSeq: 0, funds: DEMO_FUNDS, disb: [],
    aidPlans: [], aidDues: [], items: [], moves: [], trash: [],
  }
}

/**
 * يضيف البيانات التجريبية فوق حساب المدير الحالي:
 * كل حاجة كانت باسم المدير الوهمي بتتنسب للمدير الحقيقي.
 */
export function mergeSample(state: DemoState): DemoState {
  const admin = state.users.find((x) => x.roles.some((r) => r.role === 'admin'))!
  const sample = JSON.parse(JSON.stringify(buildDemoState()).replaceAll(`"${DEMO_IDS.admin}"`, `"${admin.id}"`)) as DemoState
  const taken = new Set(state.users.map((x) => x.username))
  const extraUsers = sample.users.filter((x) => x.id !== admin.id && !taken.has(x.username))
  return {
    ...state,
    users: [...state.users, ...extraUsers],
    passwords: { ...state.passwords, ...Object.fromEntries(extraUsers.map((x) => [x.id, DEMO_PASSWORD])) },
    families: [...state.families, ...sample.families],
    members: [...state.members, ...sample.members],
    assessments: [...state.assessments, ...sample.assessments],
    history: [...state.history, ...sample.history],
    requests: [...state.requests, ...sample.requests],
    volunteers: [...state.volunteers, ...sample.volunteers.filter((v) => v.profile_id !== admin.id)],
    tasks: [...state.tasks, ...sample.tasks],
    donors: [...state.donors, ...sample.donors],
    pledges: [...state.pledges, ...sample.pledges],
    dues: [...state.dues, ...sample.dues],
    donations: [...state.donations, ...sample.donations.map((d) => ({ ...d, receipt_no: d.receipt_no + state.receiptSeq }))],
    allocations: [...state.allocations, ...sample.allocations],
    receiptSeq: state.receiptSeq + sample.receiptSeq,
    seq: Math.max(state.seq, sample.seq),
  }
}

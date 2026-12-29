import { FileSpreadsheet, Printer, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button, Check, ErrorBox, Loading, Panel } from '../components/ui'
import { compareAid, isAidSort } from '../lib/aidSort'
import { repo } from '../lib/db'
import { downloadWorkbook } from '../lib/export/excel'
import { GENDERS, HOUSING_LABEL, SPOUSE_STATUS, STATUS_LABEL, STATUS_ORDER, date, money } from '../lib/labels'
import { arNorm, toLatinDigits } from '../lib/arabic'
import { today } from '../lib/period'
import { ageFromNationalId } from '../lib/nationalId'
import { EDU_KEYS, EDU_STAGES, eduStage, matchesStage } from '../lib/education'
import { useApp } from '../lib/store'
import { useAction, useAsync } from '../lib/useAsync'
import type { FamilyMember, ReportFamily } from '../lib/types'

// ============================================================
// أعمدة التقرير: كل بيانات الحالة وكل بيانات الفرد — المستخدم يختار اللي يظهر
// ============================================================
interface Col {
  key: string
  label: string
  group: 'family' | 'member'
  width: number
  money?: boolean
  get: (r: ReportFamily, m?: FamilyMember) => string | number
}

const yes = (b: boolean) => (b ? 'نعم' : 'لا')
const ageOf = (bd: string | null) => {
  if (!bd) return ''
  const b = new Date(bd), n = new Date()
  let a = n.getFullYear() - b.getFullYear()
  if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--
  return a >= 0 ? a : ''
}
const isMale = (m: FamilyMember) => m.gender === 'male' || (!m.gender && m.relation === 'ابن')
const isFemale = (m: FamilyMember) => m.gender === 'female' || (!m.gender && m.relation === 'ابنة')
const memberLine = (m: FamilyMember) =>
  [m.name, m.relation, m.national_id, m.birth_date ? `${ageOf(m.birth_date)} سنة` : '', m.education].filter((x) => x !== '' && x != null).join(' • ')

const stageLabel = (m?: FamilyMember) => { const s = eduStage(m?.education); return s ? EDU_STAGES[s] : '' }
const stageSummary = (ms: FamilyMember[]) =>
  EDU_KEYS.map((k) => [k, ms.filter((m) => eduStage(m.education) === k).length] as const)
    .filter(([, n]) => n).map(([k, n]) => `${EDU_STAGES[k]}: ${n.toLocaleString('ar-EG')}`).join('، ')

const COLS: Col[] = [
  { key: 'code', label: 'الكود', group: 'family', width: 10, get: (r) => r.family.code },
  { key: 'name', label: 'اسم الحالة', group: 'family', width: 30, get: (r) => r.family.head_name },
  { key: 'nid', label: 'الرقم القومي', group: 'family', width: 18, get: (r) => r.family.national_id ?? '' },
  { key: 'age', label: 'السن', group: 'family', width: 8, get: (r) => ageFromNationalId(r.family.national_id) ?? '' },
  { key: 'phones', label: 'التليفون', group: 'family', width: 18, get: (r) => r.family.phones.join(' - ') },
  { key: 'cats', label: 'الصفة / التصنيف', group: 'family', width: 22, get: (r) => r.categories.join('، ') },
  { key: 'area', label: 'المنطقة', group: 'family', width: 18, get: (r) => r.area },
  { key: 'address', label: 'العنوان', group: 'family', width: 28, get: (r) => r.family.address ?? '' },
  { key: 'landmark', label: 'علامة مميزة', group: 'family', width: 22, get: (r) => r.family.landmark ?? '' },
  { key: 'status', label: 'حالة الملف', group: 'family', width: 14, get: (r) => STATUS_LABEL[r.family.status] },
  { key: 'spouse', label: 'اسم الزوج/الزوجة', group: 'family', width: 28, get: (r) => r.family.spouse_name ?? '' },
  { key: 'spouse_nid', label: 'الرقم القومي للزوج/الزوجة', group: 'family', width: 18, get: (r) => r.family.spouse_national_id ?? '' },
  { key: 'spouse_age', label: 'سن الزوج/الزوجة', group: 'family', width: 12, get: (r) => (r.family.spouse_status === 'deceased' ? 'متوفى' : ageFromNationalId(r.family.spouse_national_id) ?? '') },
  { key: 'spouse_status', label: 'حالة الزوج/الزوجة', group: 'family', width: 14, get: (r) => (r.family.spouse_status ? SPOUSE_STATUS[r.family.spouse_status] : '') },
  { key: 'members_count', label: 'عدد الأسرة (المسجّل)', group: 'family', width: 12, get: (r) => r.family.members_count },
  { key: 'kids', label: 'عدد الأفراد المسجّلين', group: 'family', width: 12, get: (r) => r.members.length },
  { key: 'boys', label: 'عدد الأولاد', group: 'family', width: 10, get: (r) => r.members.filter(isMale).length },
  { key: 'girls', label: 'عدد البنات', group: 'family', width: 10, get: (r) => r.members.filter(isFemale).length },
  { key: 'orphans', label: 'عدد الأيتام', group: 'family', width: 10, get: (r) => r.members.filter((m) => m.is_orphan).length },
  { key: 'edu_summary', label: 'المراحل التعليمية', group: 'family', width: 30, get: (r) => stageSummary(r.members) },
  { key: 'members_text', label: 'الأفراد (كلهم في خانة واحدة)', group: 'family', width: 60, get: (r) => r.members.map(memberLine).join('\n') },
  { key: 'income', label: 'الدخل الشهري', group: 'family', width: 14, money: true, get: (r) => r.family.monthly_income },
  { key: 'income_source', label: 'مصدر الدخل', group: 'family', width: 26, get: (r) => r.family.income_source ?? '' },
  { key: 'housing', label: 'السكن', group: 'family', width: 12, get: (r) => (r.family.housing ? HOUSING_LABEL[r.family.housing] : '') },
  { key: 'rent', label: 'الإيجار', group: 'family', width: 12, money: true, get: (r) => r.family.rent },
  { key: 'provider', label: 'فيه عائل', group: 'family', width: 10, get: (r) => yes(r.family.has_provider) },
  { key: 'need', label: 'درجة الاحتياج', group: 'family', width: 12, get: (r) => r.family.need_score },
  { key: 'due_day', label: 'يوم المساعدة الشهرية', group: 'family', width: 12, get: (r) => r.due_day ?? '' },
  { key: 'plan', label: 'قيمة المساعدة الشهرية', group: 'family', width: 14, money: true, get: (r) => r.plan_amount ?? '' },
  { key: 'last_amount', label: 'آخر مساعدة', group: 'family', width: 14, money: true, get: (r) => r.last_amount ?? '' },
  { key: 'last_date', label: 'تاريخ آخر مساعدة', group: 'family', width: 14, get: (r) => r.last_date ?? '' },
  { key: 'review', label: 'موعد المراجعة', group: 'family', width: 14, get: (r) => r.family.next_review_at ?? '' },
  { key: 'created', label: 'تاريخ التسجيل', group: 'family', width: 14, get: (r) => r.family.created_at.slice(0, 10) },
  { key: 'notes', label: 'ملاحظات', group: 'family', width: 30, get: (r) => r.family.notes ?? '' },

  { key: 'm_name', label: 'اسم الفرد', group: 'member', width: 30, get: (_r, m) => m?.name ?? '' },
  { key: 'm_relation', label: 'الصلة', group: 'member', width: 10, get: (_r, m) => m?.relation ?? '' },
  { key: 'm_gender', label: 'النوع', group: 'member', width: 8, get: (_r, m) => (m?.gender ? GENDERS[m.gender] : '') },
  { key: 'm_nid', label: 'الرقم القومي للفرد', group: 'member', width: 18, get: (_r, m) => m?.national_id ?? '' },
  { key: 'm_birth', label: 'تاريخ الميلاد', group: 'member', width: 14, get: (_r, m) => m?.birth_date ?? '' },
  { key: 'm_age', label: 'السن', group: 'member', width: 8, get: (_r, m) => (m ? ageOf(m.birth_date) : '') },
  { key: 'm_order', label: 'ترتيب الميلاد', group: 'member', width: 10, get: (_r, m) => m?.birth_order ?? '' },
  { key: 'm_stage', label: 'المرحلة التعليمية', group: 'member', width: 14, get: (_r, m) => stageLabel(m) },
  { key: 'm_edu', label: 'السنة الدراسية', group: 'member', width: 24, get: (_r, m) => m?.education ?? '' },
  { key: 'm_orphan', label: 'يتيم', group: 'member', width: 8, get: (_r, m) => (m ? yes(m.is_orphan) : '') },
  { key: 'm_health', label: 'ملاحظة صحية', group: 'member', width: 24, get: (_r, m) => m?.health_note ?? '' },
]

const DEFAULT_COLS = ['code', 'name', 'nid', 'phones', 'cats', 'area', 'due_day', 'plan', 'last_amount', 'last_date']
const FAMILY_COLS_ALL = COLS.filter((c) => c.group === 'family').map((c) => c.key)

// ============================================================
// الفلاتر: كل خاصية في الحالة ليها فلتر
// ============================================================
interface Filters {
  q: string
  cats: string[]
  catsAll: boolean
  areas: string[]
  noArea: boolean
  statuses: string[]
  spouse: string[]
  housing: string[]
  stages: string[]
  provider: '' | 'yes' | 'no'
  orphans: '' | 'yes' | 'no'
  kids: '' | 'boys' | 'girls'
  plan: '' | 'yes' | 'no'
  incMin: string
  incMax: string
  cntMin: string
  cntMax: string
}
const EMPTY: Filters = {
  q: '', cats: [], catsAll: false, areas: [], noArea: false, statuses: [], spouse: [], housing: [], stages: [],
  provider: '', orphans: '', kids: '', plan: '', incMin: '', incMax: '', cntMin: '', cntMax: '',
}

const num = (s: string) => (s.trim() === '' ? null : Number(toLatinDigits(s)))

function applyFilters(rows: ReportFamily[], f: Filters, catIdByName: Map<string, string>): ReportFamily[] {
  const q = arNorm(toLatinDigits(f.q).trim())
  const digits = toLatinDigits(f.q).replace(/\D/g, '')
  const incMin = num(f.incMin), incMax = num(f.incMax), cntMin = num(f.cntMin), cntMax = num(f.cntMax)
  return rows.filter((r) => {
    const fam = r.family
    if (q || digits.length >= 3) {
      const hit = (!!q && (arNorm(`${fam.head_name} ${fam.spouse_name ?? ''}`).includes(q) || fam.code.toLowerCase().includes(q)
          || r.members.some((m) => arNorm(m.name).includes(q))))
        || (digits.length >= 3 && ((fam.national_id ?? '').includes(digits) || (fam.spouse_national_id ?? '').includes(digits)
          || fam.phones.some((p) => p.includes(digits)) || r.members.some((m) => (m.national_id ?? '').includes(digits))))
      if (!hit) return false
    }
    if (f.cats.length) {
      const mine = new Set(fam.category_ids)
      const ids = f.cats.map((c) => catIdByName.get(c)).filter(Boolean) as string[]
      if (f.catsAll ? !ids.every((i) => mine.has(i)) : !ids.some((i) => mine.has(i))) return false
    }
    if (f.areas.length || f.noArea) {
      const ok = (f.noArea && !fam.area_id) || (!!r.area && f.areas.includes(r.area))
      if (!ok) return false
    }
    if (f.statuses.length && !f.statuses.includes(fam.status)) return false
    if (f.spouse.length && !f.spouse.includes(fam.spouse_status ?? 'none')) return false
    if (f.housing.length && !f.housing.includes(fam.housing ?? 'none')) return false
    if (f.stages.length && !r.members.some((m) => matchesStage(m, f.stages, f.kids))) return false
    if (f.provider && fam.has_provider !== (f.provider === 'yes')) return false
    if (f.orphans) {
      const has = r.members.some((m) => m.is_orphan) || r.categories.includes('أيتام')
      if (has !== (f.orphans === 'yes')) return false
    }
    if (f.kids === 'boys' && !r.members.some(isMale)) return false
    if (f.kids === 'girls' && !r.members.some(isFemale)) return false
    if (f.plan && (r.plan_amount != null) !== (f.plan === 'yes')) return false
    if (incMin != null && fam.monthly_income < incMin) return false
    if (incMax != null && fam.monthly_income > incMax) return false
    if (cntMin != null && Math.max(fam.members_count, r.members.length) < cntMin) return false
    if (cntMax != null && Math.max(fam.members_count, r.members.length) > cntMax) return false
    return true
  })
}

const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])

function ChipGroup({ label, options, value, onChange }: {
  label: string; options: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void
}) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] font-semibold text-ink-soft">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.id)
          return (
            <button key={o.id} type="button" onClick={() => onChange(toggle(value, o.id))}
              className={`rounded-full border px-3 py-1 text-[13px] transition-colors ${on ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink-soft hover:border-line-strong'}`}>
              {o.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

const YesNo = ({ label, value, onChange, yesLabel = 'نعم', noLabel = 'لا' }: {
  label: string; value: string; onChange: (v: never) => void; yesLabel?: string; noLabel?: string
}) => (
  <label className="block text-[12px] font-semibold text-ink-soft">
    {label}
    <select className="field mt-1.5 font-normal" value={value} onChange={(e) => onChange(e.target.value as never)}>
      <option value="">الكل</option>
      <option value="yes">{yesLabel}</option>
      <option value="no">{noLabel}</option>
    </select>
  </label>
)

export default function CustomReport() {
  const org = useApp((s) => s.settings?.org_name) ?? 'الجمعية'
  const data = useAsync(() => repo.reportFamilies(), [])
  const cats = useAsync(() => repo.listCategories(), [])
  const areas = useAsync(() => repo.listAreas(), [])
  const { busy, act } = useAction()

  const [f, setF] = useState<Filters>(EMPTY)
  const [cols, setCols] = useState<string[]>(DEFAULT_COLS)
  const [perMember, setPerMember] = useState(false)
  const [order, setOrder] = useState<'code' | 'aid_high' | 'aid_low'>('code')
  const [title, setTitle] = useState('تقرير الحالات')
  const set = (p: Partial<Filters>) => setF((x) => ({ ...x, ...p }))

  const catIdByName = useMemo(() => new Map((cats.data ?? []).map((c) => [c.name, c.id])), [cats.data])
  const rows = useMemo(() => {
    const found = applyFilters(data.data ?? [], f, catIdByName)
    return isAidSort(order) ? [...found].sort((a, b) => compareAid(order, a.plan_amount, b.plan_amount)) : found
  }, [data.data, f, catIdByName, order])

  if (data.error) return <ErrorBox text={data.error} retry={data.reload} />
  if (!data.data || !cats.data || !areas.data) return <Loading />

  // الأعمدة بالترتيب الثابت (مش بترتيب الضغط)، وأعمدة الأفراد بس لما «صف لكل فرد»
  const active = COLS.filter((c) => cols.includes(c.key) && (perMember || c.group === 'family'))
  const lines: { r: ReportFamily; m?: FamilyMember }[] = perMember
    // مع فلتر المرحلة: سطور الأفراد اللي في المرحلة دي بس
    ? rows.flatMap((r) => {
      const ms = f.stages.length ? r.members.filter((m) => matchesStage(m, f.stages, f.kids)) : r.members
      return ms.length ? ms.map((m) => ({ r, m })) : [{ r }]
    })
    : rows.map((r) => ({ r }))
  const cell = (c: Col, l: { r: ReportFamily; m?: FamilyMember }) => c.get(l.r, l.m)
  const filtered = JSON.stringify(f) !== JSON.stringify(EMPTY)

  const excel = () => act(async () => {
    await downloadWorkbook(`${title}-${today()}`, [{
      name: 'التقرير',
      title,
      subtitle: `${org} — ${rows.length} حالة${perMember ? ` / ${lines.length} صف` : ''}`,
      sections: [{
        heading: title,
        columns: active.map((c) => ({ header: c.label, key: c.key, width: c.width, money: c.money })),
        rows: lines.map((l) => Object.fromEntries(active.map((c) => [c.key, cell(c, l)]))),
      }],
    }])
  })

  const groupCols = (g: Col['group']) => COLS.filter((c) => c.group === g)

  return (
    <>
      <style>{'@media print { @page { size: A4 landscape; } }'}</style>

      <div className="no-print space-y-4">
        <Panel title="١) اختار الحالات" actions={filtered && (
          <Button size="sm" onClick={() => setF(EMPTY)}><RotateCcw className="h-3.5 w-3.5" /> مسح الفلاتر</Button>
        )}>
          <div className="space-y-4">
            <label className="block text-[12px] font-semibold text-ink-soft">
              بحث (اسم، رقم قومي، تليفون، كود، اسم أي فرد)
              <input className="field mt-1.5 font-normal" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="اكتب للبحث…" />
            </label>

            <div className="space-y-2">
              <ChipGroup label="الصفة / التصنيف" value={f.cats} onChange={(v) => set({ cats: v })}
                options={cats.data.map((c) => ({ id: c.name, label: c.name }))} />
              {f.cats.length > 1 && (
                <Check checked={f.catsAll} onChange={(v) => set({ catsAll: v })}>لازم يكون عنده كل التصنيفات دي مع بعض (مش واحد منها)</Check>
              )}
            </div>

            <div className="space-y-2">
              <ChipGroup label="المنطقة" value={f.areas} onChange={(v) => set({ areas: v })}
                options={areas.data.map((a) => ({ id: a.name, label: a.name }))} />
              <Check checked={f.noArea} onChange={(v) => set({ noArea: v })}>الحالات اللي من غير منطقة</Check>
            </div>

            <ChipGroup label="حالة الملف" value={f.statuses} onChange={(v) => set({ statuses: v })}
              options={STATUS_ORDER.map((s) => ({ id: s, label: STATUS_LABEL[s] }))} />
            <ChipGroup label="حالة الزوج/الزوجة" value={f.spouse} onChange={(v) => set({ spouse: v })}
              options={[...Object.entries(SPOUSE_STATUS).map(([id, label]) => ({ id, label })), { id: 'none', label: 'غير مسجّلة' }]} />
            <ChipGroup label="السكن" value={f.housing} onChange={(v) => set({ housing: v })}
              options={[...Object.entries(HOUSING_LABEL).map(([id, label]) => ({ id, label })), { id: 'none', label: 'غير مسجّل' }]} />

            <ChipGroup label="المرحلة التعليمية (أسر فيها فرد في المرحلة دي)" value={f.stages} onChange={(v) => set({ stages: v })}
              options={EDU_KEYS.map((id) => ({ id, label: EDU_STAGES[id] }))} />

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <YesNo label="فيه عائل" value={f.provider} onChange={(v) => set({ provider: v })} />
              <YesNo label="عنده أيتام" value={f.orphans} onChange={(v) => set({ orphans: v })} />
              <YesNo label="عنده خطة مساعدة شهرية" value={f.plan} onChange={(v) => set({ plan: v })} />
              <label className="block text-[12px] font-semibold text-ink-soft">
                الأبناء
                <select className="field mt-1.5 font-normal" value={f.kids} onChange={(e) => set({ kids: e.target.value as Filters['kids'] })}>
                  <option value="">الكل</option>
                  <option value="boys">عنده أولاد</option>
                  <option value="girls">عنده بنات</option>
                </select>
              </label>
              {([['incMin', 'الدخل من'], ['incMax', 'الدخل إلى'], ['cntMin', 'عدد الأسرة من'], ['cntMax', 'عدد الأسرة إلى']] as const).map(([k, l]) => (
                <label key={k} className="block text-[12px] font-semibold text-ink-soft">
                  {l}
                  <input className="field mt-1.5 font-normal" inputMode="numeric" value={f[k]} onChange={(e) => set({ [k]: e.target.value })} />
                </label>
              ))}
            </div>
          </div>
        </Panel>

        <Panel title="٢) اختار اللي يظهر في التقرير" actions={
          <div className="flex gap-1.5">
            <Button size="sm" onClick={() => setCols(DEFAULT_COLS)}>الأساسي</Button>
            <Button size="sm" onClick={() => setCols(perMember ? COLS.map((c) => c.key) : FAMILY_COLS_ALL)}>كل الأعمدة</Button>
            <Button size="sm" onClick={() => setCols([])}>إلغاء الكل</Button>
          </div>
        }>
          <div className="space-y-4">
            <div>
              <div className="mb-2 text-[12px] font-semibold text-ink-soft">بيانات الحالة</div>
              <div className="grid gap-x-4 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {groupCols('family').map((c) => (
                  <Check key={c.key} checked={cols.includes(c.key)} onChange={() => setCols(toggle(cols, c.key))}>{c.label}</Check>
                ))}
              </div>
            </div>

            <div className="border-t border-line pt-4">
              <Check checked={perMember} onChange={setPerMember}>
                <span className="font-medium">صف لكل فرد</span>
                <span className="text-ink-faint"> — كل فرد في الأسرة يبقى في سطر، وبيانات الحالة بتتكرر معاه</span>
              </Check>
              {perMember && (
                <div className="mt-3 grid gap-x-4 gap-y-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {groupCols('member').map((c) => (
                    <Check key={c.key} checked={cols.includes(c.key)} onChange={() => setCols(toggle(cols, c.key))}>{c.label}</Check>
                  ))}
                </div>
              )}
            </div>

            <label className="block text-[12px] font-semibold text-ink-soft">
              الترتيب
              <select className="field mt-1.5 max-w-md font-normal" value={order} onChange={(e) => {
                const v = e.target.value as typeof order
                setOrder(v)
                // الترتيب بالمساعدة من غير عمودها مالوش معنى
                if (v !== 'code' && !cols.includes('plan')) setCols([...cols, 'plan'])
              }}>
                <option value="code">بالكود</option>
                <option value="aid_high">قيمة المساعدة الشهرية: من الأعلى للأدنى</option>
                <option value="aid_low">قيمة المساعدة الشهرية: من الأدنى للأعلى</option>
              </select>
            </label>

            <label className="block text-[12px] font-semibold text-ink-soft">
              عنوان التقرير
              <input className="field mt-1.5 max-w-md font-normal" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
          </div>
        </Panel>

        <div className="flex flex-wrap items-center gap-2">
          <Button kind="primary" onClick={() => window.print()} disabled={!active.length}>
            <Printer className="h-4 w-4" /> طباعة / حفظ PDF
          </Button>
          <Button busy={busy} onClick={excel} disabled={!active.length}>
            <FileSpreadsheet className="h-4 w-4" /> تحميل Excel
          </Button>
          <span className="text-sm text-ink-soft">
            {rows.length.toLocaleString('ar-EG')} حالة من {data.data.length.toLocaleString('ar-EG')}
            {perMember && ` — ${lines.length.toLocaleString('ar-EG')} سطر`}
          </span>
        </div>
      </div>

      <div id="report-sheet" className="print-area mt-4 overflow-x-auto rounded-xl border border-line bg-white p-5 print:border-0 print:p-0">
        <div className="mb-3 flex items-baseline justify-between gap-4">
          <h1 className="text-lg font-semibold text-ink">{title}</h1>
          <div className="text-xs text-ink-faint">{org} — {date(today())} — {rows.length.toLocaleString('ar-EG')} حالة</div>
        </div>
        {!active.length ? (
          <p className="py-8 text-center text-sm text-ink-faint">اختار عمود واحد على الأقل.</p>
        ) : !lines.length ? (
          <p className="py-8 text-center text-sm text-ink-faint">مفيش حالات بالفلاتر دي.</p>
        ) : (
          <table className="w-full border-collapse text-[13px] print:text-[10px]">
            <thead>
              <tr className="border-b-2 border-line-strong">
                <th className="py-2 pl-2 text-right text-[12px] font-semibold text-ink-soft">#</th>
                {active.map((c) => <th key={c.key} className="px-2 py-2 text-right text-[12px] font-semibold text-ink-soft">{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={`${l.r.family.id}-${l.m?.id ?? i}`} className="border-b border-line align-top last:border-0">
                  <td className="py-1.5 pl-2 text-ink-faint">{i + 1}</td>
                  {active.map((c) => {
                    const v = cell(c, l)
                    return (
                      <td key={c.key} className="whitespace-pre-line px-2 py-1.5 text-ink-soft">
                        {c.money && v !== '' ? money(Number(v)) : typeof v === 'number' ? v.toLocaleString('ar-EG') : v}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

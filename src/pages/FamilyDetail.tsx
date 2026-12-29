import { CheckCircle2, Download, FileText, Lock, Pencil, Phone, Plus, Send, Trash2, XCircle } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import RequestCard from '../components/RequestCard'
import { DeleteButton, DeleteRecord } from '../components/DeleteRecord'
import { FamilyAid } from './Aid'
import { ageFromNationalId, birthFromNationalId } from '../lib/nationalId'
import TaskModal from '../components/TaskModal'
import FilePicker from '../components/FilePicker'
import DocsDownload from '../components/DocsDownload'
import { Button, Check, Chip, Empty, ErrorBox, Field, Loading, Modal, NeedGauge, Panel, StatusBadge, Tabs } from '../components/ui'
import { repo } from '../lib/db'
import { EDU_SUGGESTIONS } from '../lib/education'
import { toLatinDigits } from '../lib/arabic'
import {
  date, dateTime, DOC_KINDS, GENDERS, genderFromRelation, HOUSING_LABEL, money, people, PRIORITY_LABEL, RELATIONS, SENSITIVE_DOC_KINDS,
  SPOUSE_STATUS, TASK_STATUS_LABEL, todayISO,
} from '../lib/labels'
import { can, hasRole, supervisedAreas } from '../lib/permissions'
import { areaName, useApp, userName } from '../lib/store'
import type { FamilyFull, FamilyMember, FamilyStatus } from '../lib/types'
import { useAction, useAsync } from '../lib/useAsync'

type Tab = 'info' | 'members' | 'research' | 'docs' | 'aid' | 'tasks' | 'history'

export default function FamilyDetail() {
  const { id } = useParams()
  const { data: f, loading, error, reload } = useAsync(() => repo.getFamily(id!), [id])
  const [tab, setTab] = useState<Tab>('info')
  const [modal, setModal] = useState<'submit' | 'status' | 'task' | 'assessment' | 'delete' | 'approve' | 'reject' | null>(null)
  const { user, areas, settings } = useApp()
  const nav = useNavigate()

  if (error) return <ErrorBox text={error} retry={reload} />
  if (loading && !f) return <Loading />
  if (!f) return <Empty title="الحالة مش موجودة" action={<Button onClick={() => nav('/families')}>رجوع للحالات</Button>}>ممكن تكون مش من صلاحيتك.</Empty>

  const u = user!
  const sup = supervisedAreas(u, areas)
  const inMyArea = sup === 'all' || (!!f.area_id && sup.has(f.area_id))
  const canEdit = hasRole(u, 'admin') || inMyArea || (hasRole(u, 'researcher') && (f.status === 'new' || f.status === 'researching'))
  const direct = settings?.approval_mode === 'direct'
  const canSubmit = !direct && canEdit && !f.open_request && ['new', 'researching', 'suspended', 'rejected'].includes(f.status)
  // في الوضع المباشر المدير بيقرر من غير تصويت، والسبب إلزامي
  const canDecide = direct && hasRole(u, 'admin')
  const canStatus = hasRole(u, 'admin') || inMyArea
  const canResearch = hasRole(u, 'researcher', 'admin', 'supervisor')

  return (
    <div>
      <div className="mb-1 text-sm"><Link to="/families" className="text-ink-soft hover:text-brand">الحالات</Link></div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold md:text-[28px]">{f.head_name}</h1>
            <StatusBadge status={f.status} />
          </div>
          <p className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-ink-soft">
            <bdi dir="ltr" className="num">{f.code}</bdi>
            <span>{areaName(f.area_id)}</span>
            <span>{people(f.members_count)}</span>
            <span>سُجّلت {date(f.created_at)}</span>
          </p>
        </div>
        <NeedGauge score={f.need_score} size="lg" />
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {canSubmit && <Button kind="primary" onClick={() => setModal('submit')}><Send className="h-4 w-4" /> ارفعها للجنة</Button>}
        {canDecide && f.status !== 'approved' && <Button kind="primary" onClick={() => setModal('approve')}><CheckCircle2 className="h-4 w-4" /> اعتماد الحالة</Button>}
        {canDecide && f.status !== 'rejected' && <Button kind="danger" onClick={() => setModal('reject')}><XCircle className="h-4 w-4" /> رفض الحالة</Button>}
        {canResearch && <Button onClick={() => setModal('assessment')}><FileText className="h-4 w-4" /> تسجيل بحث ميداني</Button>}
        {canEdit && <Button onClick={() => nav(`/families/${f.id}/edit`)}><Pencil className="h-4 w-4" /> تعديل البيانات</Button>}
        {can.assignTask(u) && <Button onClick={() => setModal('task')}><Plus className="h-4 w-4" /> إسناد مهمة</Button>}
        {canStatus && f.status !== 'pending_approval' && <Button kind="ghost" onClick={() => setModal('status')}>إيقاف / إنهاء</Button>}
        <Button kind="ghost" onClick={() => nav(`/reports?family=${f.id}`)}><FileText className="h-4 w-4" /> تقرير</Button>
        {hasRole(u, 'admin') && <Button kind="ghost" onClick={() => setModal('delete')}><Trash2 className="h-4 w-4" /> حذف</Button>}
      </div>

      {f.open_request && (
        <div className="mb-5">
          <RequestCard req={f.open_request} onChange={reload} showLink={false} />
        </div>
      )}

      <Tabs<Tab>
        value={tab} onChange={setTab}
        tabs={[
          { id: 'info', label: 'البيانات' },
          { id: 'members', label: 'الأفراد', count: f.members.length },
          { id: 'research', label: 'البحث الاجتماعي', count: f.assessments.length },
          { id: 'docs', label: 'المستندات', count: f.documents.length },
          ...(can.aid(u) ? [{ id: 'aid' as Tab, label: 'المساعدات' }] : []),
          { id: 'tasks', label: 'المهام' },
          { id: 'history', label: 'السجل' },
        ]}
      />

      {tab === 'info' && <InfoTab f={f} />}
      {tab === 'members' && <MembersTab f={f} canEdit={canEdit} reload={reload} />}
      {tab === 'research' && <ResearchTab f={f} reload={reload} />}
      {tab === 'docs' && <DocsTab f={f} reload={reload} canEdit={canEdit} />}
      {tab === 'aid' && <FamilyAid familyId={f.id} status={f.status} />}
      {tab === 'tasks' && <FamilyTasks familyId={f.id} familyName={f.head_name} />}
      {tab === 'history' && <HistoryTab f={f} />}

      {modal === 'submit' && <SubmitModal f={f} onClose={() => setModal(null)} onDone={reload} />}
      {(modal === 'approve' || modal === 'reject') && (
        <DecideModal f={f} approve={modal === 'approve'} onClose={() => setModal(null)} onDone={reload} />
      )}
      {modal === 'status' && <StatusModal f={f} onClose={() => setModal(null)} onDone={reload} />}
      {modal === 'assessment' && <AssessmentModal f={f} onClose={() => setModal(null)} onDone={() => { reload(); setTab('research') }} />}
      {modal === 'delete' && <DeleteModal f={f} onClose={() => setModal(null)} />}
      {modal === 'task' && <TaskModal open onClose={() => setModal(null)} onSaved={() => setTab('tasks')} familyId={f.id} familyName={f.head_name} />}
    </div>
  )
}

// ---------- البيانات ----------
function InfoTab({ f }: { f: FamilyFull }) {
  const categories = useApp((s) => s.categories)
  const years = (n: number) => `${n.toLocaleString('ar-EG')} سنة`
  const own = ageFromNationalId(f.national_id)
  const age = own === null ? null : years(own)
  // المتوفى مالوش سن حالي — بنعرض سنة ميلاده بس
  const born = birthFromNationalId(f.spouse_national_id)
  const theirs = ageFromNationalId(f.spouse_national_id)
  const spouseAge = !born || theirs === null ? '—'
    : f.spouse_status === 'deceased' ? born.getFullYear().toLocaleString('ar-EG', { useGrouping: false }) : years(theirs)
  const rows: [string, React.ReactNode][] = [
    ['الرقم القومي', f.national_id ? <span key="nid" className="num" dir="ltr">{f.national_id}</span> : '—'],
    ['السن', age ?? '—'],
    ['اسم الزوج / الزوجة', f.spouse_name || '—'],
    [f.spouse_status === 'deceased' ? 'سنة ميلاد الزوج / الزوجة' : 'سن الزوج / الزوجة', spouseAge],
    ['حالة الزوج / الزوجة', f.spouse_status ? SPOUSE_STATUS[f.spouse_status] : '—'],
    ['الرقم القومي للزوج / الزوجة', f.spouse_national_id ? <span key="snid" className="num" dir="ltr">{f.spouse_national_id}</span> : '—'],
    ['التليفون', f.phones.length ? <span key="phones" className="flex flex-wrap gap-3">{f.phones.map((p) => <a key={p} href={`tel:${p}`} className="num inline-flex items-center gap-1 text-brand" dir="ltr"><Phone className="h-3.5 w-3.5" />{p}</a>)}</span> : '—'],
    ['العنوان', f.address || '—'],
    ['علامة مميزة', f.landmark || '—'],
    ['الدخل الشهري', `${money(f.monthly_income)}${f.income_source ? ` — ${f.income_source}` : ''}`],
    ['الدخل للفرد', money(f.monthly_income / Math.max(1, f.members_count))],
    ['السكن', f.housing ? `${HOUSING_LABEL[f.housing]}${f.housing === 'rented' ? ` — ${money(f.rent)} شهريًا` : ''}` : '—'],
    ['عائل قادر على العمل', f.has_provider ? 'يوجد' : 'لا يوجد'],
    ['إعادة التقييم', f.next_review_at ? date(f.next_review_at) : '—'],
    ...(f.status_note ? [['سبب آخر تغيير', f.status_note] as [string, React.ReactNode]] : []),
  ]
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Panel className="lg:col-span-2">
        <dl className="divide-y divide-line">
          {rows.map(([k, v]) => (
            <div key={k} className="grid grid-cols-[8.5rem_1fr] gap-3 py-2.5 text-sm first:pt-0 last:pb-0">
              <dt className="text-ink-soft">{k}</dt><dd>{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>
      <div className="space-y-5">
        <Panel title="التصنيف">
          {f.category_ids.length
            ? <div className="flex flex-wrap gap-1.5">{f.category_ids.map((c) => <Chip key={c} tone="brand">{categories.find((x) => x.id === c)?.name}</Chip>)}</div>
            : <p className="text-sm text-ink-soft">مفيش تصنيف.</p>}
        </Panel>
        {f.notes && <Panel title="ملاحظات"><p className="whitespace-pre-line text-sm">{f.notes}</p></Panel>}
      </div>
    </div>
  )
}

// ---------- الأفراد ----------
function MembersTab({ f, canEdit, reload }: { f: FamilyFull; canEdit: boolean; reload: () => void }) {
  const [edit, setEdit] = useState<Partial<FamilyMember> | null>(null)
  const { busy, act } = useAction()
  const sensitive = can.seeSensitive(useApp.getState().user)
  const [now] = useState(() => Date.now())
  const age = (d: string | null) => (d ? Math.floor((now - new Date(d).getTime()) / 3.15576e10) : null)

  const save = () => act(async () => {
    if (!edit?.name?.trim()) throw new Error('اكتب الاسم')
    if (edit.national_id && !/^\d{14}$/.test(edit.national_id)) throw new Error('الرقم القومي لازم يكون ١٤ رقم — صلّحه أو سيبه فاضي')
    await repo.saveMember({
      id: edit.id, family_id: f.id, name: edit.name.trim(), relation: edit.relation ?? 'ابن', birth_date: edit.birth_date ?? null, national_id: edit.national_id ?? null,
      gender: edit.gender ?? null, birth_order: edit.birth_order ?? null, is_orphan: !!edit.is_orphan, health_note: edit.health_note ?? null, education: edit.education ?? null,
    })
    setEdit(null); reload()
  }, 'اتحفظ')
  const [removing, setRemoving] = useState<FamilyMember | null>(null)
  const remove = () => act(async () => { await repo.removeMember(removing!.id); setRemoving(null); reload() }, 'اتحذف')

  return (
    <Panel pad={false} title={f.members.length ? people(f.members.length) : 'الأفراد'}
      actions={canEdit && <Button kind="ghost" onClick={() => setEdit({ relation: 'ابن', gender: 'male', is_orphan: false })}><Plus className="h-4 w-4" /> إضافة فرد</Button>}>
      {f.members.length === 0 ? <Empty title="مفيش أفراد متسجلين" /> : (
        <ul className="divide-y divide-line">
          {f.members.map((m) => (
            <li key={m.id} className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
              <div>
                <div className="font-semibold">{m.birth_order && <span className="num me-1 text-sm font-normal text-ink-soft">#{m.birth_order.toLocaleString('ar-EG')}</span>}{m.name} <span className="text-sm font-normal text-ink-soft">— {m.relation}{m.gender ? ` (${GENDERS[m.gender]})` : ''}</span> {m.is_orphan && <Chip tone="gold">يتيم</Chip>}</div>
                <div className="mt-0.5 text-sm text-ink-soft">
                  {age(m.birth_date) !== null && <span className="num">{age(m.birth_date)!.toLocaleString('ar-EG')} سنة</span>}
                  {m.education && <> · {m.education}</>}
                  {m.national_id && <> · <span className="num" dir="ltr">{m.national_id}</span></>}
                </div>
                {m.health_note && sensitive && <div className="mt-1 inline-flex items-center gap-1 text-sm text-bad"><Lock className="h-3.5 w-3.5" />{m.health_note}</div>}
              </div>
              {canEdit && (
                <div className="flex gap-1">
                  <Button kind="ghost" onClick={() => setEdit(m)}>تعديل</Button>
                  <Button kind="ghost" onClick={() => setRemoving(m)}>حذف</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <Modal open={!!removing} onClose={() => setRemoving(null)} title="حذف فرد"
        footer={<><Button kind="danger" busy={busy} onClick={remove}>حذف {removing?.name}</Button><Button kind="ghost" onClick={() => setRemoving(null)}>رجوع</Button></>}>
        <p className="text-sm">هيتشال {removing?.name} من أفراد الأسرة، ودرجة الاحتياج هتتحسب من جديد. الحذف بيتسجّل في سجل الحالة.</p>
      </Modal>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'تعديل فرد' : 'إضافة فرد'}
        footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ</Button><Button kind="ghost" onClick={() => setEdit(null)}>إلغاء</Button></>}>
        {edit && (
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="الاسم" className="md:col-span-2"><input className="field" value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="صلة القرابة"><select className="field" value={edit.relation} onChange={(e) => setEdit({ ...edit, relation: e.target.value, gender: genderFromRelation(e.target.value) ?? edit.gender ?? null })}>{RELATIONS.map((r) => <option key={r}>{r}</option>)}</select></Field>
            <Field label="تاريخ الميلاد"><input type="date" className="field" value={edit.birth_date ?? ''} onChange={(e) => setEdit({ ...edit, birth_date: e.target.value || null })} /></Field>
            <Field label="النوع"><select className="field" value={edit.gender ?? ''} onChange={(e) => setEdit({ ...edit, gender: (e.target.value || null) as FamilyMember['gender'] })}><option value="">غير محدد</option>{Object.entries(GENDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="ترتيب الميلاد" hint="١ = المولود الأول"><input className="field num" type="number" min={1} max={30} inputMode="numeric" value={edit.birth_order ?? ''} onChange={(e) => setEdit({ ...edit, birth_order: e.target.value ? Math.min(30, Math.max(1, Math.floor(Number(e.target.value)))) : null })} /></Field>
            <Field label="الرقم القومي" hint={edit.national_id && !/^\d{14}$/.test(edit.national_id) ? <span className="text-bad">١٤ رقم</span> : undefined} className="md:col-span-2">
              <input className="field num" inputMode="numeric" dir="ltr" maxLength={14} value={edit.national_id ?? ''} onChange={(e) => setEdit({ ...edit, national_id: toLatinDigits(e.target.value).replace(/\D/g, '') || null })} />
            </Field>
            <Field label="الحالة الصحية" hint="حساسة" className="md:col-span-2"><input className="field" value={edit.health_note ?? ''} onChange={(e) => setEdit({ ...edit, health_note: e.target.value || null })} /></Field>
            <Field label="السنة الدراسية" className="md:col-span-2"><input className="field" list="edu-stages" placeholder="مثلًا: الصف الرابع الابتدائي" value={edit.education ?? ''} onChange={(e) => setEdit({ ...edit, education: e.target.value || null })} /><datalist id="edu-stages">{EDU_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist></Field>
            <Check checked={!!edit.is_orphan} onChange={(v) => setEdit({ ...edit, is_orphan: v })}>يتيم</Check>
          </div>
        )}
      </Modal>
    </Panel>
  )
}

// ---------- البحث الاجتماعي ----------
const QUESTIONS = ['حالة السكن', 'الأجهزة', 'الديون', 'ملاحظات الزيارة']

function ResearchTab({ f, reload }: { f: FamilyFull; reload: () => void }) {
  const isAdmin = hasRole(useApp((s) => s.user), 'admin')
  const [del, setDel] = useState<string | null>(null)
  if (!f.assessments.length) return <Panel><Empty title="لسه مفيش بحث ميداني">الباحث يسجّل الزيارة من زرار "تسجيل بحث ميداني" فوق.</Empty></Panel>
  return (
    <div className="space-y-4">
      {f.assessments.map((a) => (
        <Panel key={a.id} title={`زيارة ${date(a.visit_date)}`} actions={
          <span className="flex items-center gap-2 text-sm text-ink-soft">
            {userName(a.researcher_id)}
            {isAdmin && <DeleteButton onClick={() => setDel(a.id)} label="" />}
          </span>}>
          <dl className="grid gap-3 text-sm md:grid-cols-2">
            {Object.entries(a.answers).filter(([, v]) => v).map(([k, v]) => (
              <div key={k}><dt className="text-ink-soft">{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          {a.recommendation && (
            <div className="mt-4 border-r-2 border-brand pr-3 text-sm">
              <div className="text-ink-soft">توصية الباحث</div>
              <div className="font-semibold">{a.recommendation}</div>
            </div>
          )}
        </Panel>
      ))}
      {del && <DeleteRecord entity="assessment" id={del} name={`زيارة ${date(f.assessments.find((a) => a.id === del)?.visit_date)}`}
        onClose={() => setDel(null)} onDone={reload} />}
    </div>
  )
}

function AssessmentModal({ f, onClose, onDone }: { f: FamilyFull; onClose: () => void; onDone: () => void }) {
  const user = useApp((s) => s.user)!
  const { busy, act } = useAction()
  const [visit, setVisit] = useState(todayISO())
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [rec, setRec] = useState('')
  const save = () => act(async () => {
    if (!rec.trim()) throw new Error('اكتب توصيتك')
    await repo.addAssessment({ family_id: f.id, researcher_id: user.id, visit_date: visit, answers, recommendation: rec.trim(), score: f.need_score })
    onClose(); onDone()
  }, 'اتسجّل البحث')
  return (
    <Modal open onClose={onClose} title="تسجيل بحث ميداني" wide
      footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ البحث</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="grid gap-4">
        <Field label="تاريخ الزيارة"><input type="date" className="field md:w-48" value={visit} onChange={(e) => setVisit(e.target.value)} /></Field>
        {QUESTIONS.map((q) => (
          <Field key={q} label={q}><textarea className="field min-h-16" value={answers[q] ?? ''} onChange={(e) => setAnswers({ ...answers, [q]: e.target.value })} /></Field>
        ))}
        <Field label="التوصية" hint="نوع المساعدة اللي تقترحها ومقدارها"><input className="field" placeholder="مثلًا: مساعدة شهرية نقدية + كرتونة" value={rec} onChange={(e) => setRec(e.target.value)} /></Field>
        <p className="text-xs text-ink-faint">صوّر المستندات وارفعها من تبويب المستندات. ممنوع تصوير وشوش المستفيدين أو الأطفال.</p>
      </div>
    </Modal>
  )
}

// ---------- المستندات ----------
const NEW_KIND = '__new__'

function DocsTab({ f, reload, canEdit }: { f: FamilyFull; reload: () => void; canEdit: boolean }) {
  const { user, settings, refreshRefs } = useApp()
  const custom = settings?.doc_kinds ?? []
  const isAdmin = hasRole(user, 'admin')
  const [kind, setKind] = useState('national_id')
  const [newName, setNewName] = useState('')
  const [newSensitive, setNewSensitive] = useState(false)
  // المستند بيتخزن بمفتاح النوع الجاهز، أو باسم النوع المضاف نفسه
  const customKind = custom.find((c) => c.name === kind)
  const sensitive = kind === NEW_KIND ? newSensitive : customKind ? customKind.sensitive : SENSITIVE_DOC_KINDS.has(kind)
  const [file, setFile] = useState<File | null>(null)
  const { busy, act } = useAction()
  const [removing, setRemoving] = useState<FamilyFull['documents'][number] | null>(null)
  const [why, setWhy] = useState('')
  const remove = () => act(async () => {
    if (!why.trim()) throw new Error('اكتب سبب الإزالة')
    await repo.removeDocument(removing!.id, why.trim())
    setRemoving(null); setWhy(''); reload()
  }, 'اتشال المستند')
  const upload = () => act(async () => {
    if (!file) throw new Error('اختار الملف')
    let k = kind
    if (kind === NEW_KIND) {
      const name = newName.trim()
      if (name.length < 2) throw new Error('اكتب اسم نوع المستند')
      const builtIn = Object.entries(DOC_KINDS).find(([, v]) => v === name)?.[0]
      k = builtIn ?? name
      // المدير بس اللي يحفظ النوع للكل — غيره بيستخدمه للمستند ده بس
      if (!builtIn && isAdmin && settings && !custom.some((c) => c.name === name)) {
        await repo.saveSettings({ ...settings, doc_kinds: [...custom, { name, sensitive: newSensitive }] })
        await refreshRefs()
      }
    }
    await repo.addDocument(f.id, k, file, kind === NEW_KIND ? newSensitive : sensitive)
    setFile(null); setNewName(''); setNewSensitive(false)
    if (kind === NEW_KIND) setKind(k)
    reload()
  }, 'اترفع المستند')
  const [preview, setPreview] = useState<{ name: string; url: string } | null>(null)
  const [broken, setBroken] = useState(false)
  const [dl, setDl] = useState(false)
  const open = (d: FamilyFull['documents'][number]) => act(async () => {
    const url = await repo.documentUrl(d)
    if (!url) throw new Error('الملف ده كبير على النسخة التجريبية فمتحفظش، جرّب صورة أصغر')
    setBroken(false)
    setPreview({ name: DOC_KINDS[d.kind] ?? d.file_name, url })
  })
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Panel pad={false} className="lg:col-span-2" title="المستندات"
        actions={f.documents.length > 0 && <Button kind="ghost" size="sm" onClick={() => setDl(true)}><Download className="h-4 w-4" /> نزّل الكل</Button>}>
        {f.documents.length === 0 ? <Empty title="مفيش مستندات">ارفع البطاقة والتقارير الطبية وأي إثبات.</Empty> : (
          <ul className="divide-y divide-line">
            {f.documents.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-medium">{d.is_sensitive && <Lock className="h-3.5 w-3.5 text-bad" />}{DOC_KINDS[d.kind] ?? d.kind}</div>
                  <div className="truncate text-xs text-ink-faint">{d.file_name} · {userName(d.created_by)} · {date(d.created_at)}</div>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button kind="ghost" onClick={() => open(d)}>فتح</Button>
                  {canEdit && <Button kind="ghost" aria-label="إزالة المستند" onClick={() => setRemoving(d)}><Trash2 className="h-4 w-4" /></Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <DocsDownload open={dl} onClose={() => setDl(false)} flat
        title="تنزيل مستندات الحالة" label={`مستندات ${f.code} - ${f.head_name}`} scope={`family:${f.code}`}
        load={() => repo.familyDocuments({ ids: [f.id] })} />
      <Modal open={!!removing} onClose={() => setRemoving(null)} title="إزالة مستند" sub={removing?.file_name}
        footer={<><Button kind="danger" busy={busy} onClick={remove}>إزالة</Button><Button kind="ghost" onClick={() => setRemoving(null)}>رجوع</Button></>}>
        <div className="space-y-3 text-sm">
          <p>الملف مش هيبقى مفتوح من المنصة تاني، والإزالة بتتسجّل في سجل الحالة باسمك.</p>
          <Field label="سبب الإزالة" hint="مثلًا: صورة مش واضحة أو اترفعت في الملف الغلط">
            <input className="field" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} />
          </Field>
        </div>
      </Modal>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview?.name ?? ''} wide
        footer={preview && (
          <a href={preview.url} target="_blank" rel="noopener noreferrer"
            className="inline-flex h-10 items-center gap-2 rounded border border-line bg-white px-4 text-sm font-medium text-ink hover:bg-mist">
            فتح في صفحة جديدة
          </a>
        )}>
        {preview && (
          broken
            ? <p className="text-sm text-ink-soft">
                الملف ده مش صورة أو المتصفح مش عارف يعرضه هنا — افتحه في صفحة جديدة من الزرار تحت.
              </p>
            : <img src={preview.url} alt={preview.name} onError={() => setBroken(true)}
                className="mx-auto max-h-[60vh] w-auto max-w-full rounded" />
        )}
      </Modal>
      <Panel title="رفع مستند">
        <div className="space-y-3">
          <Field label="نوع المستند">
            <select className="field" value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(DOC_KINDS).filter(([k]) => k !== 'other').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              {custom.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              <option value="other">{DOC_KINDS.other}</option>
              <option value={NEW_KIND}>＋ نوع جديد…</option>
            </select>
          </Field>
          {kind === NEW_KIND && (
            <div className="space-y-2.5 rounded-lg bg-paper p-3">
              <Field label="اسم النوع" hint={isAdmin ? 'هيتحفظ ويظهر في القايمة للكل' : 'هيتسجّل للمستند ده — المدير يقدر يضيفه للقايمة من الإعدادات'}>
                <input className="field" autoFocus placeholder="مثلًا: شهادة قيد مدرسي" value={newName} onChange={(e) => setNewName(e.target.value)} />
              </Field>
              <Check checked={newSensitive} onChange={setNewSensitive}>مستند حساس</Check>
            </div>
          )}
          <FilePicker file={file} onFile={setFile} accept="image/*,application/pdf" label="صوّر أو اختار ملف" />
          {sensitive && <p className="flex items-center gap-1 text-xs text-bad"><Lock className="h-3 w-3" /> هيتحفظ كمستند حساس — يشوفه المدير واللجنة والباحث بس</p>}
          <Button kind="primary" className="w-full" busy={busy} disabled={!file} onClick={upload}>رفع</Button>
        </div>
      </Panel>
    </div>
  )
}

// ---------- المهام ----------
function FamilyTasks({ familyId, familyName }: { familyId: string; familyName: string }) {
  const { data, loading, reload } = useAsync(() => repo.listTasks({ family_id: familyId }), [familyId])
  const user = useApp((s) => s.user)
  const [open, setOpen] = useState(false)
  if (loading && !data) return <Loading />
  return (
    <Panel pad={false} title="مهام الحالة" actions={can.manageTasks(user) && <Button kind="ghost" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> إسناد مهمة</Button>}>
      {!data?.length ? <Empty title="مفيش مهام على الحالة دي" /> : (
        <ul className="divide-y divide-line">
          {data.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <div>
                <div className="font-medium">{t.title}</div>
                <div className="text-xs text-ink-faint">{userName(t.assignee_id)} · {t.due_at ? `قبل ${date(t.due_at)}` : 'من غير ميعاد'} · أولوية {PRIORITY_LABEL[t.priority]}</div>
              </div>
              <Chip tone={t.status === 'done' ? 'ok' : t.status === 'cancelled' ? 'neutral' : 'brand'}>{TASK_STATUS_LABEL[t.status]}</Chip>
            </li>
          ))}
        </ul>
      )}
      {open && <TaskModal open onClose={() => setOpen(false)} onSaved={reload} familyId={familyId} familyName={familyName} />}
    </Panel>
  )
}

// ---------- السجل ----------
function HistoryTab({ f }: { f: FamilyFull }) {
  if (!f.history.length) return <Panel><Empty title="السجل فاضي">السجل الكامل يظهر للمدير والمراجع.</Empty></Panel>
  return (
    <Panel>
      <ol className="relative space-y-4 border-r border-line pr-5">
        {f.history.map((h, i) => (
          <li key={i} className="relative text-sm">
            <span className="absolute -right-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-brand" />
            <div className="font-medium">{h.detail}</div>
            <div className="text-xs text-ink-faint">{h.user_id ? userName(h.user_id) : 'النظام'} · {dateTime(h.at)}</div>
          </li>
        ))}
      </ol>
    </Panel>
  )
}

// ---------- مودالات ----------
function SubmitModal({ f, onClose, onDone }: { f: FamilyFull; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [summary, setSummary] = useState(f.assessments[0]?.recommendation ?? '')
  const [urgent, setUrgent] = useState(false)
  const settings = useApp((s) => s.settings)
  const q = settings?.quorum
  const save = () => act(async () => { await repo.submitForApproval(f.id, summary.trim(), urgent); onClose(); onDone() }, 'اترفعت للجنة')
  return (
    <Modal open onClose={onClose} title="رفع الحالة للجنة"
      footer={<><Button kind="primary" busy={busy} onClick={save}>ارفعها للجنة</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-4">
        {!f.assessments.length && <p className="rounded bg-gold-tint px-3 py-2 text-sm text-gold-ink">الحالة دي لسه متعملهاش بحث ميداني. اللجنة غالبًا هتطلب استيضاح.</p>}
        <Field label="ملخص للجنة" hint="الوضع والمساعدة المقترحة في سطرين">
          <textarea className="field min-h-24" value={summary} onChange={(e) => setSummary(e.target.value)} />
        </Field>
        <Check checked={urgent} onChange={setUrgent}>حالة عاجلة</Check>
        {q && <p className="text-xs text-ink-faint">محتاجة {q.mode === 'count' ? `${(urgent ? q.urgent : q.normal).toLocaleString('ar-EG')} موافقات` : `موافقة ${(urgent ? q.urgent : q.normal).toLocaleString('ar-EG')}٪ من أعضاء اللجنة`} عشان تتعتمد.</p>}
      </div>
    </Modal>
  )
}

function DeleteModal({ f, onClose }: { f: FamilyFull; onClose: () => void }) {
  const { busy, act } = useAction()
  const nav = useNavigate()
  const [note, setNote] = useState('')
  const del = () => act(async () => {
    if (!note.trim()) throw new Error('اكتب سبب الحذف')
    await repo.deleteRecord('family', f.id, note.trim())
    nav('/families', { replace: true })
  }, 'اتحذفت الحالة')
  return (
    <Modal open onClose={onClose} title="حذف الحالة" sub={f.head_name}
      footer={<><Button kind="danger" busy={busy} onClick={del}>حذف الحالة</Button><Button kind="ghost" onClick={onClose}>رجوع</Button></>}>
      <div className="space-y-3 text-sm">
        <p>
          الحالة هتختفي من كل الشاشات والكشوف، والرقم القومي بتاعها هيترجع متاح لو
          احتجت تسجّلها من جديد صح. البيانات والسجل بيفضلوا محفوظين في قاعدة البيانات.
        </p>
        <p className="rounded-lg bg-gold-tint px-3 py-2 text-gold-ink">
          لو الأسرة بس ما بقتش مستحقة، الأنسب «إنهاء الحالة» مش الحذف — الحذف للّي اتسجّل بالغلط.
        </p>
        <Field label="سبب الحذف"><input className="field" autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

/** قرار مباشر من المدير — اعتماد أو رفض من غير تصويت لجنة */
function DecideModal({ f, approve, onClose, onDone }:
  { f: FamilyFull; approve: boolean; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [note, setNote] = useState('')
  const go = () => act(async () => {
    if (!note.trim()) throw new Error('اكتب سبب القرار')
    await repo.decideFamily(f.id, approve, note.trim())
    onClose(); onDone()
  }, approve ? 'اتعتمدت الحالة' : 'اترفضت الحالة')

  return (
    <Modal open onClose={onClose} title={approve ? 'اعتماد الحالة' : 'رفض الحالة'} sub={f.head_name}
      footer={<>
        <Button kind={approve ? 'primary' : 'danger'} busy={busy} onClick={go}>
          {approve ? 'اعتماد' : 'رفض'}
        </Button>
        <Button kind="ghost" onClick={onClose}>رجوع</Button>
      </>}>
      <div className="space-y-3 text-sm">
        <p>
          {approve
            ? `الحالة هتبقى معتمدة وتدخل كشوف المساعدات، وهيتحدّد ليها ميعاد إعادة تقييم.`
            : 'الحالة هتتسجّل مرفوضة وهتفضل في الملفات بسبب الرفض.'}
        </p>
        {!f.assessments.length && approve && (
          <p className="rounded-lg bg-gold-tint px-3 py-2 text-gold-ink">
            الحالة دي لسه متعملهاش بحث ميداني. تقدر تعتمدها، بس الأفضل تتزار الأول.
          </p>
        )}
        <Field label="سبب القرار" hint="بيتسجّل باسمك في سجل الحالة">
          <input className="field" autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

function StatusModal({ f, onClose, onDone }: { f: FamilyFull; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const options: { s: FamilyStatus; label: string; hint: string }[] = f.status === 'approved'
    ? [{ s: 'suspended', label: 'إيقاف مؤقت', hint: 'المساعدة تقف لحد ما يرجع يتعرض' }, { s: 'closed', label: 'إنهاء الحالة', hint: 'تحسنت الظروف، وفاة، أو انتقال' }]
    : f.status === 'suspended' || f.status === 'closed' || f.status === 'rejected'
      ? [{ s: 'researching', label: 'إعادة فتح الحالة', hint: 'ترجع قيد البحث، وبعدها تترفع للجنة من جديد' }]
      : [{ s: 'closed', label: 'إنهاء الحالة', hint: 'مثلًا: مش مستحقة أو اتسجلت بالغلط' }]
  const [s, setS] = useState(options[0].s)
  const [note, setNote] = useState('')
  const save = () => act(async () => {
    if (!note.trim()) throw new Error('اكتب السبب')
    await repo.setFamilyStatus(f.id, s, note.trim()); onClose(); onDone()
  }, 'اتغيرت حالة الملف')
  return (
    <Modal open onClose={onClose} title="تغيير حالة الملف"
      footer={<><Button kind="primary" busy={busy} onClick={save}>تأكيد</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-3">
        {options.map((o) => (
          <label key={o.s} className="flex cursor-pointer gap-3 rounded-lg border border-line p-4 has-[:checked]:border-brand">
            <input type="radio" name="st" className="mt-1 accent-brand" checked={s === o.s} onChange={() => setS(o.s)} />
            <span><span className="font-medium">{o.label}</span><span className="block text-sm text-ink-soft">{o.hint}</span></span>
          </label>
        ))}
        <Field label="السبب"><input className="field" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

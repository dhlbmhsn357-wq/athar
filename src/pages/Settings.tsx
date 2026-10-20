import { Download, Lock, Plus } from 'lucide-react'
import { useState } from 'react'
import { Button, Check, ErrorBox, Field, Loading, Modal, PageHeader, Panel } from '../components/ui'
import { DOC_KINDS, SENSITIVE_DOC_KINDS } from '../lib/labels'
import { repo } from '../lib/db'
import { useApp } from '../lib/store'
import { areaSubtree } from '../lib/permissions'
import type { Area, Category, Settings } from '../lib/types'
import { DeleteButton, DeleteRecord } from '../components/DeleteRecord'
import DocsDownload from '../components/DocsDownload'
import { useAction, useAsync } from '../lib/useAsync'
import { fileSize } from '../lib/image'

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader tour="page-settings" title="الإعدادات" />
      <QuorumPanel />
      <StoragePanel />
      <CategoriesPanel />
      <DocKindsPanel />
      <AreasPanel />
      {repo.mode === 'demo' && <DemoPanel />}
    </div>
  )
}

function QuorumPanel() {
  const { settings, refreshRefs } = useApp()
  const size = useAsync(() => repo.committeeSize(), [])
  // المسودة بتتولد وقت التعديل بس، فمفيش effect بيزامن حالتين
  const [draft, setDraft] = useState<Settings | null>(null)
  const { busy, act } = useAction()
  const s = draft ?? settings
  const setS = setDraft
  if (!s) return null
  const n = size.data ?? 0
  const need = (v: number) => (s.quorum.mode === 'count' ? Math.max(1, v) : Math.max(1, Math.ceil((n * v) / 100)))
  const q = s.quorum
  const setQ = (p: Partial<Settings['quorum']>) => setS({ ...s, quorum: { ...q, ...p } })
  const direct = s.approval_mode === 'direct'
  const save = () => act(async () => {
    if (!direct && q.mode === 'count' && (q.normal > n || q.urgent > n)) throw new Error(`عدد الأصوات أكبر من أعضاء اللجنة (${n})`)
    await repo.saveSettings(s); await refreshRefs(); setDraft(null)
  }, 'اتحفظت الإعدادات')

  return (
    <Panel title="اعتماد الحالات" actions={<span className="text-sm text-ink-soft">{n.toLocaleString('ar-EG')} عضو لجنة</span>}>
      <div className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2">
          {([
            { v: 'committee' as const, t: 'بتصويت اللجنة', d: 'الحالة بتترفع للجنة وتتعتمد لما الأصوات توصل النصاب.' },
            { v: 'direct' as const, t: 'بقرار المدير مباشرة', d: 'المدير بيعتمد أو يرفض بنفسه بسبب مكتوب، من غير تصويت.' },
          ]).map((o) => (
            <label key={o.v} className={`cursor-pointer rounded-lg border p-3 transition-colors ${
              s.approval_mode === o.v ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong'}`}>
              <span className="flex items-center gap-2 text-sm font-medium">
                <input type="radio" className="accent-brand" checked={s.approval_mode === o.v}
                  onChange={() => setS({ ...s, approval_mode: o.v })} />
                {o.t}
              </span>
              <span className="mt-1 block pr-6 text-[13px] text-ink-soft">{o.d}</span>
            </label>
          ))}
        </div>

        {direct && (
          <p className="rounded-lg bg-gold-tint px-3 py-2 text-[13px] text-gold-ink">
            القرار المباشر للمدير بس، والسبب إلزامي وبيتسجّل في سجل الحالة — فالاعتماد يفضل عليه أثر
            حتى من غير لجنة.
          </p>
        )}

        {!direct && <>
        <div className="flex flex-wrap gap-4">
          {(['count', 'percent'] as const).map((m) => (
            <label key={m} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="radio" className="accent-brand" checked={q.mode === m} onChange={() => setQ(m === 'count' ? { mode: m, normal: 3, urgent: 2 } : { mode: m, normal: 50, urgent: 30 })} />
              {m === 'count' ? 'عدد أصوات ثابت' : 'نسبة من الأعضاء'}
            </label>
          ))}
        </div>
        <p className="text-sm text-ink-soft">{q.mode === 'percent' ? 'النسبة أنسب لو اللجنة هتكبر: لو زاد الأعضاء النصاب بيتظبط لوحده.' : 'العدد الثابت أبسط لو اللجنة صغيرة ومستقرة.'}</p>
        <div className="grid gap-4 md:grid-cols-2">
          {(['normal', 'urgent'] as const).map((k) => (
            <Field key={k} label={k === 'normal' ? 'الحالة العادية' : 'الحالة العاجلة'} hint={`يعني ${need(q[k]).toLocaleString('ar-EG')} موافقة مع العدد الحالي`}>
              <div className="flex items-center gap-2">
                <input type="number" min={1} max={q.mode === 'percent' ? 100 : 500} className="field num w-28" value={q[k]} onChange={(e) => setQ({ [k]: Number(e.target.value) || 1 })} />
                <span className="text-sm text-ink-soft">{q.mode === 'percent' ? '٪' : 'صوت'}</span>
              </div>
            </Field>
          ))}
        </div>
        </>}
        <Field label="اسم الجمعية" hint="بيظهر في الإيصالات ورسايل التذكير والتقارير">
          <input className="field" value={s.org_name} onChange={(e) => setS({ ...s, org_name: e.target.value })} />
        </Field>
        <Field label="إعادة تقييم الحالة المعتمدة كل" hint="بعدها تظهر في لوحة التحكم إنها محتاجة زيارة متابعة">
          <div className="flex items-center gap-2">
            <input type="number" min={1} max={24} className="field num w-28" value={s.review_months} onChange={(e) => setS({ ...s, review_months: Number(e.target.value) || 6 })} />
            <span className="text-sm text-ink-soft">شهور</span>
          </div>
        </Field>
        <Button kind="primary" busy={busy} onClick={save}>حفظ</Button>
      </div>
    </Panel>
  )
}

/**
 * المساحة: الخطة المجانية فيها ١ جيجا للملفات. الصور بتتصغّر قبل الرفع
 * فالرقم ده بيكفي آلاف الصور، بس الأحسن إنه يبقى قدام عين المدير.
 */
const FREE_LIMIT = 1024 * 1024 * 1024

function StoragePanel() {
  const { data, loading, error, reload } = useAsync(() => repo.storageUsage(), [])
  const [dl, setDl] = useState(false)
  if (loading && !data) return <Panel title="مساحة الملفات"><Loading rows={2} /></Panel>
  if (error) return <Panel title="مساحة الملفات"><ErrorBox text={error} retry={reload} /></Panel>
  const u = data!
  const pct = Math.min(100, Math.round((u.bytes / FREE_LIMIT) * 100))

  return (
    <Panel title="مساحة الملفات" actions={<span className="text-sm text-ink-soft">{u.files.toLocaleString('ar-EG')} ملف</span>}>
      <div className="mb-2 flex items-baseline justify-between">
        <span className="num text-xl font-semibold">{fileSize(u.bytes)}</span>
        <span className="text-sm text-ink-soft">من ١ جيجا في الخطة المجانية</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-mist">
        <div className={`h-full rounded-full ${pct > 85 ? 'bg-bad' : pct > 60 ? 'bg-gold' : 'bg-ok'}`}
          style={{ width: `${Math.max(2, pct)}%` }} />
      </div>
      <p className="mt-3 text-[13px] text-ink-soft">
        الصور بتتصغّر لوحدها قبل الرفع (الضلع الأطول ١٦٠٠ بكسل) — صورة البطاقة بتبقى
        حوالي ٥٠ كيلو بدل ٤ ميجا، والبطاقة لسه مقروءة. يعني المساحة دي بتكفي آلاف الصور.
      </p>
      {u.removed_bytes > 0 && (
        <p className="mt-1 text-[13px] text-ink-faint">
          وفيه {fileSize(u.removed_bytes)} لملفات اتشالت من الشاشات لكن لسه في التخزين.
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-[13px] text-ink-soft">نسخة من كل مستندات الحالات على جهازك، مترتبة بالتصنيف والحالة.</p>
        <Button onClick={() => setDl(true)} disabled={!u.files}><Download className="h-4 w-4" /> نزّل كل المستندات</Button>
      </div>
      <DocsDownload open={dl} onClose={() => setDl(false)}
        title="تنزيل كل المستندات" label="مستندات أثر - كل الحالات" scope="all"
        load={() => repo.familyDocuments({ filter: { sort: 'name' } })} />
    </Panel>
  )
}

/** تصنيفات الجمعية — إضافة وتعديل وحذف، والتصنيف بيتبحث بيه في الحالات */
function CategoriesPanel() {
  const { categories, refreshRefs } = useApp()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [edit, setEdit] = useState<Category | null>(null)
  const [del, setDel] = useState<Category | null>(null)
  const { busy, act } = useAction()

  const save = () => act(async () => {
    await repo.saveCategory(name, edit?.id)
    await refreshRefs()
    setAdding(false); setEdit(null); setName('')
  }, edit ? 'اتعدّل التصنيف' : 'اتضاف التصنيف')

  return (
    <Panel title="التصنيفات" actions={
      <Button kind="ghost" onClick={() => { setEdit(null); setName(''); setAdding(true) }}>
        <Plus className="h-4 w-4" /> تصنيف جديد
      </Button>}>
      <p className="mb-3 text-sm text-ink-soft">
        التصنيف بيتحط على الحالة وبتفلتر بيه في شاشة الحالات وفي التقارير. ضيف اللي يوصف شغلكم.
      </p>
      <ul className="divide-y divide-line text-sm">
        {categories.map((c) => (
          <li key={c.id} className="flex items-center justify-between py-1.5">
            <span>{c.name}</span>
            <span className="flex gap-1">
              <Button kind="ghost" onClick={() => { setEdit(c); setName(c.name); setAdding(true) }}>تعديل</Button>
              <DeleteButton onClick={() => setDel(c)} label="" />
            </span>
          </li>
        ))}
      </ul>

      <Modal open={adding} onClose={() => setAdding(false)} title={edit ? 'تعديل تصنيف' : 'تصنيف جديد'}
        footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ</Button><Button kind="ghost" onClick={() => setAdding(false)}>إلغاء</Button></>}>
        <Field label="اسم التصنيف" hint="زي: مريض كلوي · أسرة شهيد · طالب جامعي">
          <input className="field" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </Modal>
      {del && <DeleteRecord entity="category" id={del.id} name={del.name}
        onClose={() => setDel(null)} onDone={refreshRefs} />}
    </Panel>
  )
}

/** أنواع المستندات: الجاهزة ثابتة، والجمعية تضيف اللي محتاجاه */
function DocKindsPanel() {
  const { settings, refreshRefs } = useApp()
  const custom = settings?.doc_kinds ?? []
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [sensitive, setSensitive] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const { busy, act } = useAction()

  const write = (doc_kinds: NonNullable<typeof settings>['doc_kinds']) => act(async () => {
    await repo.saveSettings({ ...settings!, doc_kinds })
    await refreshRefs()
    setAdding(false); setRemoving(null); setName(''); setSensitive(false)
  }, 'اتحفظت أنواع المستندات')

  const add = () => {
    const n = name.trim()
    if (n.length < 2) return act(async () => { throw new Error('اكتب اسم النوع') })
    if (Object.values(DOC_KINDS).includes(n) || custom.some((c) => c.name === n)) {
      return act(async () => { throw new Error('النوع ده موجود بالفعل') })
    }
    return write([...custom, { name: n, sensitive }])
  }

  return (
    <Panel title="أنواع المستندات" actions={
      <Button kind="ghost" onClick={() => { setName(''); setSensitive(false); setAdding(true) }}>
        <Plus className="h-4 w-4" /> نوع جديد
      </Button>}>
      <p className="mb-3 text-sm text-ink-soft">
        بتظهر في «رفع مستند» في صفحة الحالة. المستند الحساس يشوفه المدير واللجنة والباحث بس.
      </p>
      <ul className="divide-y divide-line text-sm">
        {Object.entries(DOC_KINDS).map(([k, v]) => (
          <li key={k} className="flex items-center justify-between py-2">
            <span className="flex items-center gap-1.5">{SENSITIVE_DOC_KINDS.has(k) && <Lock className="h-3.5 w-3.5 text-bad" />}{v}</span>
            <span className="text-xs text-ink-faint">جاهز</span>
          </li>
        ))}
        {custom.map((c) => (
          <li key={c.name} className="flex items-center justify-between py-1.5">
            <span className="flex items-center gap-1.5">{c.sensitive && <Lock className="h-3.5 w-3.5 text-bad" />}{c.name}</span>
            <span className="flex gap-1">
              <Button kind="ghost" onClick={() => write(custom.map((x) => x.name === c.name ? { ...x, sensitive: !x.sensitive } : x))}>
                {c.sensitive ? 'خليه عادي' : 'خليه حساس'}
              </Button>
              <DeleteButton onClick={() => setRemoving(c.name)} label="" />
            </span>
          </li>
        ))}
      </ul>

      <Modal open={adding} onClose={() => setAdding(false)} title="نوع مستند جديد"
        footer={<><Button kind="primary" busy={busy} onClick={add}>حفظ</Button><Button kind="ghost" onClick={() => setAdding(false)}>إلغاء</Button></>}>
        <div className="space-y-3">
          <Field label="اسم النوع" hint="زي: شهادة قيد مدرسي · روشتة علاج · بحث اجتماعي من الشؤون">
            <input className="field" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Check checked={sensitive} onChange={setSensitive}>مستند حساس (يشوفه المدير واللجنة والباحث بس)</Check>
        </div>
      </Modal>
      <Modal open={!!removing} onClose={() => setRemoving(null)} title="حذف نوع مستند" sub={removing ?? ''}
        footer={<><Button kind="danger" busy={busy} onClick={() => write(custom.filter((c) => c.name !== removing))}>حذف</Button>
          <Button kind="ghost" onClick={() => setRemoving(null)}>رجوع</Button></>}>
        <p className="text-sm text-ink-soft">
          النوع هيختفي من القايمة بس. المستندات اللي اترفعت بيه قبل كده بتفضل زي ما هي وباسمه.
        </p>
      </Modal>
    </Panel>
  )
}

function AreasPanel() {
  const { areas, refreshRefs } = useApp()
  const [edit, setEdit] = useState<Partial<Area> | null>(null)
  const [del, setDel] = useState<Area | null>(null)
  const { busy, act } = useAction()
  const roots = areas.filter((a) => !a.parent_id)
  const kids = (id: string) => areas.filter((a) => a.parent_id === id)
  const save = () => act(async () => {
    if (!edit?.name?.trim()) throw new Error('اكتب الاسم')
    await repo.saveArea({ ...edit, name: edit.name.trim() }); await refreshRefs(); setEdit(null)
  }, 'اتحفظت المنطقة')

  const node = (a: Area, depth: number): React.ReactNode => (
    <li key={a.id}>
      <div className="flex items-center justify-between py-1.5" style={{ paddingRight: depth * 20 }}>
        <span className={depth === 0 ? 'font-semibold' : ''}>{a.name}</span>
        <span className="flex gap-1">
          <Button kind="ghost" onClick={() => setEdit({ parent_id: a.id })}><Plus className="h-3.5 w-3.5" /> فرع</Button>
          <Button kind="ghost" onClick={() => setEdit(a)}>تعديل</Button>
          <DeleteButton onClick={() => setDel(a)} label="" />
        </span>
      </div>
      {kids(a.id).length > 0 && <ul>{kids(a.id).map((k) => node(k, depth + 1))}</ul>}
    </li>
  )

  return (
    <Panel title="المناطق" actions={<Button kind="ghost" onClick={() => setEdit({ parent_id: null })}><Plus className="h-4 w-4" /> بلد جديدة</Button>}>
      <p className="mb-2 text-sm text-ink-soft">البلد ← الحي أو العزبة ← الشارع. لو توسعتوا لبلد تانية ضيفوها هنا.</p>
      <ul className="divide-y divide-line text-sm">{roots.map((r) => node(r, 0))}</ul>
      {del && <DeleteRecord entity="area" id={del.id} name={del.name}
        onClose={() => setDel(null)} onDone={refreshRefs} />}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'تعديل منطقة' : 'منطقة جديدة'}
        footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ</Button><Button kind="ghost" onClick={() => setEdit(null)}>إلغاء</Button></>}>
        {edit && (
          <div className="space-y-4">
            <Field label="الاسم"><input className="field" autoFocus value={edit.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="تابعة لـ">
              <select className="field" value={edit.parent_id ?? ''} onChange={(e) => setEdit({ ...edit, parent_id: e.target.value || null })}>
                <option value="">— مستوى أول —</option>
                {/* [S3] فروع المنطقة نفسها ممنوعة: حلقة في الشجرة كانت بتعلّق المنصة كلها */}
                {areas.filter((a) => !edit.id || !areaSubtree(areas, edit.id).has(a.id))
                  .map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
          </div>
        )}
      </Modal>
    </Panel>
  )
}

function DemoPanel() {
  const { setUser, notify } = useApp()
  const [sure, setSure] = useState(false)
  return (
    <Panel title="النسخة التجريبية">
      <p className="mb-4 text-sm text-ink-soft">بيمسح كل حاجة على الجهاز ده ويرجّعك لشاشة إنشاء حساب المدير من الأول.</p>
      <div className="flex flex-wrap gap-2">
        <Button kind="danger" onClick={async () => {
          if (!sure) { setSure(true); return }
          await repo.resetDemo?.(); setSure(false); notify('اتمسحت البيانات'); await setUser(null)
        }}>{sure ? 'متأكد؟ اضغط تاني للمسح' : 'مسح كل البيانات والبدء من جديد'}</Button>
        {sure && <Button kind="ghost" onClick={() => setSure(false)}>رجوع</Button>}
      </div>
    </Panel>
  )
}

import clsx from 'clsx'
import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button, Check, ErrorBox, Field, Loading, NeedGauge, PageHeader, Panel } from '../components/ui'
import { repo } from '../lib/db'
import { EDU_SUGGESTIONS } from '../lib/education'
import { toLatinDigits } from '../lib/arabic'
import { GENDERS, genderFromRelation, HOUSING_LABEL, RELATIONS, SPOUSE_STATUS } from '../lib/labels'
import { needScore } from '../lib/needScore'
import { useApp } from '../lib/store'
import { hasRole } from '../lib/permissions'
import type { Duplicate, FamilyInput, Housing } from '../lib/types'
import { useAction } from '../lib/useAsync'

type MemberDraft = FamilyInput['members'][number]
const emptyMember = (): MemberDraft => ({ name: '', relation: 'ابن', birth_date: null, national_id: null, gender: 'male', birth_order: null, is_orphan: false, health_note: null, education: null })


export default function FamilyForm() {
  const { id } = useParams()
  const editing = !!id
  const nav = useNavigate()
  const { areas, categories, refreshRefs, user } = useApp()
  const { busy, act } = useAction()
  const { busy: catBusy, act: actCat } = useAction()
  const isAdmin = hasRole(user, 'admin')
  const [newCat, setNewCat] = useState(false)
  const [catName, setCatName] = useState('')
  const [step, setStep] = useState(0)
  const [loaded, setLoaded] = useState(!editing)
  const [loadErr, setLoadErr] = useState('')
  const [dups, setDups] = useState<Duplicate[]>([])
  const [f, setF] = useState<FamilyInput>({
    head_name: '', national_id: '', spouse_name: '', spouse_national_id: '', spouse_status: null, phones: [''], address: '', landmark: '', area_id: null,
    members_count: 1, monthly_income: 0, income_source: '', housing: null, rent: 0, has_provider: false,
    notes: '', category_ids: [], members: [{ ...emptyMember(), relation: 'الأم' }],
  })
  const up = (p: Partial<FamilyInput>) => setF((x) => ({ ...x, ...p }))

  useEffect(() => {
    if (!id) return
    repo.getFamily(id).then((x) => {
      if (!x) { setLoadErr('الحالة مش موجودة أو مش من صلاحيتك'); return }
      setF({
        id: x.id, head_name: x.head_name, national_id: x.national_id, spouse_name: x.spouse_name, spouse_national_id: x.spouse_national_id, spouse_status: x.spouse_status, phones: x.phones.length ? x.phones : [''],
        address: x.address, landmark: x.landmark, area_id: x.area_id, members_count: x.members_count,
        monthly_income: x.monthly_income, income_source: x.income_source, housing: x.housing, rent: x.rent,
        has_provider: x.has_provider, notes: x.notes, category_ids: x.category_ids,
        // الأفراد بيتعدلوا من صفحة الحالة؛ هنا بنحتاجهم بس لحساب عدد الأيتام
        members: x.members.map((m) => ({ name: m.name, relation: m.relation, birth_date: m.birth_date, national_id: m.national_id, gender: m.gender, birth_order: m.birth_order, is_orphan: m.is_orphan, health_note: m.health_note, education: m.education })),
      })
      setLoaded(true)
    }).catch((e) => setLoadErr(e.message))
  }, [id])

  // كشف التكرار وأنت بتكتب
  const nid = f.national_id?.trim() || null
  const phones = f.phones.map((p) => p.trim()).filter(Boolean)
  const badPhone = phones.find((p) => p.replace(/\D/g, '').length < 9)
  const searchable = phones.filter((p) => p.length >= 10)
  useEffect(() => {
    if (!nid && !searchable.length) { setDups([]); return }
    const t = setTimeout(() => repo.findDuplicates(nid, searchable, id).then(setDups).catch(() => {}), 400)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nid, searchable.join(','), id])

  const orphans = f.members.filter((m) => m.is_orphan).length
  const score = useMemo(() => needScore({
    ...f, members_count: editing ? f.members_count : Math.max(1, f.members.filter((m) => m.name).length), orphans,
  }, categories), [f, categories, editing, orphans])

  if (loadErr) return <ErrorBox text={loadErr} />
  if (!loaded) return <Loading />

  const steps = editing ? ['البيانات الأساسية', 'الدخل والتصنيف'] : ['البيانات الأساسية', 'أفراد الأسرة', 'الدخل والتصنيف']
  const stepKey = editing ? (['basic', 'money'] as const)[step] : (['basic', 'members', 'money'] as const)[step]
  const nidDup = dups.find((d) => d.match === 'national_id')
  const nidBad = !!nid && !/^\d{14}$/.test(nid)
  const spouseNid = f.spouse_national_id?.trim() || null
  const spouseNidBad = !!spouseNid && !/^\d{14}$/.test(spouseNid)
  const badMemberNid = f.members.find((m) => !!m.national_id && !/^\d{14}$/.test(m.national_id))
  const canNext = stepKey === 'basic' ? f.head_name.trim().length > 2 && !nidDup && !nidBad && !spouseNidBad && !badPhone : stepKey === 'members' ? !badMemberNid : true
  const last = step === steps.length - 1

  // تصنيف من عند الجمعية: بيتسجّل وبيتحدد على الحالة على طول
  const addCat = () => actCat(async () => {
    const id = await repo.saveCategory(catName)
    await refreshRefs()
    up({ category_ids: [...f.category_ids, id] })
    setNewCat(false); setCatName('')
  }, 'اتضاف التصنيف')

  const submit = () => act(async () => {
    if (nidBad) throw new Error('الرقم القومي لازم يكون ١٤ رقم — صلّحه أو سيبه فاضي')
    if (spouseNidBad) throw new Error('الرقم القومي للزوج لازم يكون ١٤ رقم — صلّحه أو سيبه فاضي')
    if (badMemberNid) throw new Error(`الرقم القومي لـ ${badMemberNid.name || 'أحد الأفراد'} لازم يكون ١٤ رقم`)
    if (badPhone) throw new Error(`الرقم "${badPhone}" ناقص — اكتبه كامل أو امسحه`)
    const clean: FamilyInput = {
      ...f,
      head_name: f.head_name.trim(),
      national_id: nid,
      spouse_name: f.spouse_name?.trim() || null,
      spouse_national_id: spouseNid,
      spouse_status: (f.spouse_name?.trim() || spouseNid) ? f.spouse_status : null,
      phones,
      members: f.members.filter((m) => m.name.trim()),
      members_count: editing ? f.members_count : Math.max(1, f.members.filter((m) => m.name.trim()).length),
    }
    const newId = await repo.saveFamily(clean)
    nav(`/families/${newId}`, { replace: true })
  }, editing ? 'اتحفظت التعديلات' : 'اتسجلت الحالة')

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={editing ? `تعديل: ${f.head_name}` : 'تسجيل حالة جديدة'} />

      {/* الخطوات — فعلًا مسلسلة، فالترقيم هنا له معنى */}
      <ol className="mb-5 flex gap-2 text-sm">
        {steps.map((s, i) => (
          <li key={s} className="flex-1">
            <button
              onClick={() => (i < step || canNext) && setStep(i)}
              className={clsx('w-full border-t-2 pt-2 text-right', i === step ? 'border-brand font-semibold text-brand' : i < step ? 'border-brand/40 text-ink-soft' : 'border-line text-ink-faint')}
            >
              <span className="num">{(i + 1).toLocaleString('ar-EG')}.</span> {s}
            </button>
          </li>
        ))}
      </ol>

      {dups.length > 0 && (
        <div className={clsx('mb-4 flex gap-3 rounded-lg border px-4 py-3 text-sm', nidDup ? 'border-bad/30 bg-bad-tint text-bad' : 'border-gold/40 bg-gold-tint text-gold-ink')}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-semibold">{nidDup ? 'الرقم القومي ده متسجّل قبل كده — مش هينفع تكمل' : 'فيه حالة بنفس رقم التليفون — اتأكد إنها مش نفس الأسرة'}</p>
            <ul className="mt-1">
              {dups.map((d) => (
                <li key={d.id}><Link to={`/families/${d.id}`} target="_blank" className="underline">{d.code} — {d.head_name}</Link> ({d.match === 'national_id' ? 'نفس الرقم القومي' : 'نفس التليفون'})</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {stepKey === 'basic' && (
        <Panel>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="اسم رب/ربة الأسرة (رباعي)" className="md:col-span-2">
              <input className="field" autoFocus value={f.head_name} onChange={(e) => up({ head_name: e.target.value })} />
            </Field>
            <Field label="الرقم القومي" hint={nidBad ? <span className="text-bad">الرقم القومي ١٤ رقم</span> : '١٤ رقم — بيمنع تسجيل نفس الأسرة مرتين'}>
              <input className="field num" inputMode="numeric" dir="ltr" maxLength={14} value={f.national_id ?? ''} onChange={(e) => up({ national_id: toLatinDigits(e.target.value).replace(/\D/g, '') })} />
            </Field>
            <Field label="اسم الزوج / الزوجة" hint="اختياري">
              <input className="field" value={f.spouse_name ?? ''} onChange={(e) => up({ spouse_name: e.target.value })} />
            </Field>
            <Field label="الرقم القومي للزوج / الزوجة" hint={spouseNidBad ? <span className="text-bad">الرقم القومي ١٤ رقم</span> : '١٤ رقم — اختياري'}>
              <input className="field num" inputMode="numeric" dir="ltr" maxLength={14} value={f.spouse_national_id ?? ''} onChange={(e) => up({ spouse_national_id: toLatinDigits(e.target.value).replace(/\D/g, '') })} />
            </Field>
            <Field label="حالة الزوج / الزوجة" hint="مثلًا: أرملة لها أيتام ← الزوج «متوفى»">
              <select className="field" value={f.spouse_status ?? ''} onChange={(e) => up({ spouse_status: (e.target.value || null) as FamilyInput['spouse_status'] })}>
                <option value="">غير محدد</option>
                {Object.entries(SPOUSE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="المنطقة">
              <select className="field" value={f.area_id ?? ''} onChange={(e) => up({ area_id: e.target.value || null })}>
                <option value="">اختار المنطقة</option>
                {areas.map((a) => <option key={a.id} value={a.id}>{a.parent_id ? `— ${a.name}` : a.name}</option>)}
              </select>
            </Field>
            <div className="md:col-span-2">
              <span className="label">أرقام التليفون</span>
              {badPhone && <p className="mb-1 text-xs text-bad">الرقم «{badPhone}» ناقص — اكتبه كامل أو امسحه، عشان ما يضيعش.</p>}
              <div className="space-y-2">
                {f.phones.map((p, i) => (
                  <div key={i} className="flex gap-2">
                    <input className="field num" inputMode="tel" dir="ltr" placeholder="01xxxxxxxxx" value={p}
                      onChange={(e) => up({ phones: f.phones.map((x, k) => (k === i ? toLatinDigits(e.target.value).replace(/[^\d+]/g, '') : x)) })} />
                    {f.phones.length > 1 && <Button kind="ghost" aria-label="حذف الرقم" onClick={() => up({ phones: f.phones.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                ))}
                {f.phones.length < 3 && <Button kind="ghost" onClick={() => up({ phones: [...f.phones, ''] })}><Plus className="h-4 w-4" /> رقم تاني</Button>}
              </div>
            </div>
            <Field label="العنوان بالتفصيل" className="md:col-span-2">
              <input className="field" value={f.address ?? ''} onChange={(e) => up({ address: e.target.value })} />
            </Field>
            <Field label="علامة مميزة" hint="بتسهّل على الموزّع يوصل" className="md:col-span-2">
              <input className="field" placeholder="مثلًا: جنب المسجد الكبير، الدور التاني" value={f.landmark ?? ''} onChange={(e) => up({ landmark: e.target.value })} />
            </Field>
          </div>
        </Panel>
      )}

      {stepKey === 'members' && (
        <Panel title="أفراد الأسرة" actions={<span className="text-sm text-ink-soft">{f.members.filter((m) => m.name).length.toLocaleString('ar-EG')} أفراد</span>}>
          <div className="space-y-3">
            {f.members.map((m, i) => (
              <div key={i} className="rounded-lg border border-line p-4">
                <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
                  <Field label="الاسم"><input className="field" value={m.name} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} /></Field>
                  <Field label="صلة القرابة">
                    <select className="field" value={m.relation} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, relation: e.target.value, gender: genderFromRelation(e.target.value) ?? x.gender } : x)) })}>
                      {RELATIONS.map((r) => <option key={r}>{r}</option>)}
                    </select>
                  </Field>
                  <Field label="تاريخ الميلاد"><input type="date" className="field" value={m.birth_date ?? ''} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, birth_date: e.target.value || null } : x)) })} /></Field>
                  <Field label="الحالة الصحية" hint="بيانات حساسة — تظهر للمدير واللجنة والباحث بس" className="md:col-span-2">
                    <input className="field" value={m.health_note ?? ''} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, health_note: e.target.value || null } : x)) })} />
                  </Field>
                  <Field label="الرقم القومي" hint={m.national_id && !/^\d{14}$/.test(m.national_id) ? <span className="text-bad">١٤ رقم</span> : undefined}>
                    <input className="field num" inputMode="numeric" dir="ltr" maxLength={14} value={m.national_id ?? ''} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, national_id: toLatinDigits(e.target.value).replace(/\D/g, '') || null } : x)) })} />
                  </Field>
                  <Field label="النوع">
                    <select className="field" value={m.gender ?? ''} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, gender: (e.target.value || null) as MemberDraft['gender'] } : x)) })}>
                      <option value="">غير محدد</option>
                      {Object.entries(GENDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </Field>
                  <Field label="ترتيب الميلاد" hint="١ = المولود الأول">
                    <input className="field num" type="number" min={1} max={30} inputMode="numeric" value={m.birth_order ?? ''} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, birth_order: e.target.value ? Math.min(30, Math.max(1, Math.floor(Number(e.target.value)))) : null } : x)) })} />
                  </Field>
                  <Field label="السنة الدراسية"><input className="field" list="edu-stages" placeholder="مثلًا: الصف الرابع الابتدائي" value={m.education ?? ''} onChange={(e) => up({ members: f.members.map((x, k) => (k === i ? { ...x, education: e.target.value || null } : x)) })} /><datalist id="edu-stages">{EDU_SUGGESTIONS.map((x) => <option key={x} value={x} />)}</datalist></Field>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <Check checked={m.is_orphan} onChange={(v) => up({ members: f.members.map((x, k) => (k === i ? { ...x, is_orphan: v } : x)) })}>يتيم</Check>
                  {f.members.length > 1 && <Button kind="ghost" onClick={() => up({ members: f.members.filter((_, k) => k !== i) })}><Trash2 className="h-4 w-4" /> حذف</Button>}
                </div>
              </div>
            ))}
            <Button onClick={() => up({ members: [...f.members, emptyMember()] })}><Plus className="h-4 w-4" /> إضافة فرد</Button>
          </div>
        </Panel>
      )}

      {stepKey === 'money' && (
        <div className="space-y-4">
          <Panel>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="الدخل الشهري للأسرة (ج.م)">
                <input className="field num" inputMode="numeric" value={f.monthly_income || ''} onChange={(e) => up({ monthly_income: Number(toLatinDigits(e.target.value).replace(/\D/g, '')) || 0 })} />
              </Field>
              <Field label="مصدر الدخل"><input className="field" placeholder="معاش، تكافل وكرامة، يومية…" value={f.income_source ?? ''} onChange={(e) => up({ income_source: e.target.value })} /></Field>
              <Field label="السكن">
                <select className="field" value={f.housing ?? ''} onChange={(e) => up({ housing: (e.target.value || null) as Housing | null })}>
                  <option value="">—</option>
                  {Object.entries(HOUSING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              {f.housing === 'rented' && (
                <Field label="قيمة الإيجار الشهري (ج.م)">
                  <input className="field num" inputMode="numeric" value={f.rent || ''} onChange={(e) => up({ rent: Number(toLatinDigits(e.target.value).replace(/\D/g, '')) || 0 })} />
                </Field>
              )}
              <div className="md:col-span-2"><Check checked={f.has_provider} onChange={(v) => up({ has_provider: v })}>فيه عائل قادر على العمل في الأسرة</Check></div>
            </div>
          </Panel>

          <Panel title="التصنيف" actions={<span className="text-xs text-ink-faint">ممكن أكتر من تصنيف</span>}>
            <div className="flex flex-wrap gap-2">
              {newCat ? (
                <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); addCat() }}>
                  <input className="field h-9 w-44" autoFocus placeholder="اسم التصنيف" maxLength={40}
                    value={catName} onChange={(e) => setCatName(e.target.value)} />
                  <Button type="submit" kind="primary" size="sm" busy={catBusy}>إضافة</Button>
                  <Button type="button" kind="ghost" size="sm" onClick={() => { setNewCat(false); setCatName('') }}>إلغاء</Button>
                </form>
              ) : isAdmin && (
                <button type="button" onClick={() => setNewCat(true)}
                  className="rounded-full border border-dashed border-line-strong px-3 py-1.5 text-sm text-ink-soft hover:border-brand hover:text-brand">
                  + تصنيف جديد
                </button>
              )}
              {categories.map((c) => {
                const on = f.category_ids.includes(c.id)
                return (
                  <button key={c.id} type="button" aria-pressed={on}
                    onClick={() => up({ category_ids: on ? f.category_ids.filter((x) => x !== c.id) : [...f.category_ids, c.id] })}
                    className={clsx('rounded-full border px-3 py-1.5 text-sm', on ? 'border-brand bg-brand text-white' : 'border-line bg-white text-ink-soft hover:border-ink-faint')}>
                    {c.name}
                  </button>
                )
              })}
            </div>
          </Panel>

          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-sm text-ink-soft">درجة الاحتياج المحسوبة</div>
                <div className="mt-1"><NeedGauge score={score.total} size="lg" /></div>
              </div>
              <dl className="grid grid-cols-5 gap-3 text-center text-xs text-ink-soft">
                {([['الدخل', score.income, 35], ['المرض', score.illness, 25], ['السكن', score.housing, 15], ['العائل', score.provider, 15], ['الأيتام', score.orphans, 10]] as const).map(([l, v, m]) => (
                  <div key={l}><dt>{l}</dt><dd className="num mt-0.5 font-semibold text-ink">{v.toLocaleString('ar-EG')}<span className="font-normal text-ink-faint">/{m.toLocaleString('ar-EG')}</span></dd></div>
                ))}
              </dl>
            </div>
          </Panel>

          <Field label="ملاحظات"><textarea className="field min-h-20" value={f.notes ?? ''} onChange={(e) => up({ notes: e.target.value })} /></Field>
        </div>
      )}

      <div className="mt-5 flex justify-between gap-2">
        <Button kind="ghost" onClick={() => (step === 0 ? nav(-1) : setStep(step - 1))}>{step === 0 ? 'إلغاء' : 'رجوع'}</Button>
        {last
          ? <Button kind="primary" busy={busy} disabled={!canNext || !!nidDup || nidBad || spouseNidBad || !!badMemberNid || !!badPhone || f.head_name.trim().length < 3} onClick={submit}>{editing ? 'حفظ التعديلات' : 'تسجيل الحالة'}</Button>
          : <Button kind="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>التالي</Button>}
      </div>
    </div>
  )
}

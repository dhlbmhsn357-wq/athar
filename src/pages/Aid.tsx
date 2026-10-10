import { CheckCircle2, HandHeart, RefreshCw, Search, XCircle } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Button, Chip, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Panel,
} from '../components/ui'
import { repo } from '../lib/db'
import { AID_TYPE_LABEL, date, money } from '../lib/labels'
import { hasRole } from '../lib/permissions'
import { areaName, useApp, userName } from '../lib/store'
import { useAction, useAsync } from '../lib/useAsync'
import { monthOptions, thisMonth } from '../lib/period'
import { periodLabel } from '../lib/whatsapp'
import type { AidRow } from '../lib/types'

/** حالة الاستحقاق بشكل مفهوم: متأخر = فات ميعاده ولسه ماتسلّمش */
function dueState(r: AidRow, today: string) {
  if (r.due.status === 'delivered') return { label: 'اتسلّمت', tone: 'ok' as const }
  if (r.due.status === 'failed') return { label: 'ماتسلّمتش', tone: 'bad' as const }
  if (r.due.due_date < today) return { label: 'متأخرة', tone: 'bad' as const }
  return { label: `موعدها ${date(r.due.due_date)}`, tone: 'neutral' as const }
}

export default function Aid() {
  const user = useApp((s) => s.user)!
  const [period, setPeriod] = useState(thisMonth())
  const [q, setQ] = useState('')
  const [delivering, setDelivering] = useState<AidRow | null>(null)
  const [failing, setFailing] = useState<AidRow | null>(null)
  const { busy, act } = useAction()
  const [today] = useState(() => new Date().toISOString().slice(0, 10))

  const rows = useAsync(() => repo.listAid(period, q), [period, q])
  const sum = useAsync(() => repo.aidSummary(period), [period])
  const reload = () => { rows.reload(); sum.reload() }

  const canPlan = hasRole(user, 'admin', 'treasurer')
  const canDeliver = hasRole(user, 'admin', 'treasurer', 'distributor')

  const generate = () => act(async () => {
    const n = await repo.generateAidDues(period)
    reload()
    if (!n) throw new Error('استحقاقات الشهر ده متولّدة بالفعل')
  }, 'اتولّدت استحقاقات الشهر')

  const s = sum.data

  return (
    <div>
      <PageHeader
        title="المساعدات"
        sub={`مساعدات شهر ${periodLabel(period)}`}
        actions={canPlan && (
          <Button kind="primary" busy={busy} onClick={generate}>
            <RefreshCw className="h-4 w-4" /> توليد استحقاقات الشهر
          </Button>
        )}
      />

      {s && (
        <div className="card mb-5 overflow-hidden">
          <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x lg:divide-x-reverse">
            {[
              { label: 'المستحق', value: money(s.due_total), tone: 'text-ink' },
              { label: 'اللي اتسلّم', value: money(s.delivered_total), tone: 'text-ok' },
              { label: 'لسه ماتسلّمش', value: `${s.pending.toLocaleString('ar-EG')} أسرة`, tone: 'text-gold-ink' },
              { label: 'متأخرة عن ميعادها', value: `${s.late.toLocaleString('ar-EG')} أسرة`, tone: s.late ? 'text-bad' : 'text-ink-faint' },
            ].map((t) => (
              <div key={t.label} className="px-5 py-4">
                <div className={`num text-xl font-semibold ${t.tone}`}>{t.value}</div>
                <div className="mt-1 text-[13px] text-ink-soft">{t.label}</div>
              </div>
            ))}
          </div>
          {s.families > 0 && (
            <div className="border-t border-line px-5 py-3">
              <div className="mb-1.5 flex justify-between text-[13px]">
                <span className="text-ink-soft">نسبة التسليم</span>
                <span className="num font-medium">{Math.round((s.delivered / s.families) * 100).toLocaleString('ar-EG')}٪</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-mist">
                <div className="h-full rounded-full bg-ok transition-all"
                  style={{ width: `${Math.round((s.delivered / s.families) * 100)}%` }} />
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mb-5 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input className="field pr-10" placeholder="ابحث باسم الأسرة أو كودها أو رقمها"
            value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="field w-auto min-w-[9rem]" value={period} aria-label="الشهر"
          onChange={(e) => setPeriod(e.target.value)}>
          {monthOptions(period).map((m) => <option key={m} value={m}>{periodLabel(m)}</option>)}
        </select>
      </div>

      {rows.error && <ErrorBox text={rows.error} retry={rows.reload} />}
      {rows.loading && !rows.data && <Loading />}

      {rows.data?.length === 0 && (
        <div className="card">
          <Empty title="مفيش مساعدات في الشهر ده" icon={<HandHeart className="h-5 w-5" />}>
            خصّص مساعدة شهرية لأي حالة معتمدة من ملفها، وبعدين اضغط «توليد استحقاقات الشهر».
          </Empty>
        </div>
      )}

      {!!rows.data?.length && (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.data.map((r) => {
            const st = dueState(r, today)
            return (
              <li key={r.due.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
                <div className="min-w-0 flex-1 basis-48">
                  <Link to={`/families/${r.family.id}`} className="font-semibold hover:text-brand">
                    {r.family.head_name}
                  </Link>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-ink-faint">
                    <bdi dir="ltr" className="num">{r.family.code}</bdi>
                    <span>{areaName(r.family.area_id)}</span>
                    <span>{AID_TYPE_LABEL[r.plan.aid_type]}</span>
                  </div>
                </div>

                <div className="num min-w-[6rem] text-sm font-semibold">{money(r.due.amount)}</div>
                <div className="min-w-[9rem]"><Chip tone={st.tone}>{st.label}</Chip></div>

                <div className="min-w-0 flex-1 basis-40 text-[13px] text-ink-soft">
                  {r.due.status === 'delivered'
                    ? <>سلّمها {userName(r.due.delivered_by)} · {date(r.due.delivered_at)}{r.due.note ? ` — ${r.due.note}` : ''}</>
                    : r.due.note || ''}
                </div>

                {canDeliver && r.due.status !== 'delivered' && (
                  <div className="flex flex-wrap gap-1">
                    <Button kind="primary" size="sm" onClick={() => setDelivering(r)}>
                      <CheckCircle2 className="h-4 w-4" /> سجّل تسليم
                    </Button>
                    {r.due.status === 'pending' && (
                      <Button kind="ghost" size="sm" onClick={() => setFailing(r)}>
                        <XCircle className="h-4 w-4" /> ماتسلّمتش
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {delivering && <DeliverModal row={delivering} onClose={() => setDelivering(null)} onDone={reload} />}
      {failing && <FailModal row={failing} onClose={() => setFailing(null)} onDone={reload} />}
    </div>
  )
}

// ---------- تسجيل التسليم ----------
function DeliverModal({ row, onClose, onDone }: { row: AidRow; onClose: () => void; onDone: () => void }) {
  const me = useApp((s) => s.user)!
  const users = useApp((s) => s.users)
  const { busy, act } = useAction()
  const [by, setBy] = useState(me.id)
  const [note, setNote] = useState('')
  const canPickOther = hasRole(me, 'admin', 'treasurer')
  // الموزّعين والمشرفين هم اللي بيسلّموا عادة
  const team = users.filter((u) => u.is_active && hasRole(u, 'admin', 'treasurer', 'distributor', 'supervisor'))

  const save = () => act(async () => {
    await repo.deliverAid(row.due.id, by, note.trim())
    onClose(); onDone()
  }, 'اتسجّل التسليم')

  return (
    <Modal open onClose={onClose} title="تسجيل تسليم" sub={row.family.head_name}
      footer={<><Button kind="primary" busy={busy} onClick={save}>تأكيد التسليم</Button>
        <Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-4 text-sm">
        <div className="rounded-lg border border-line bg-paper px-4 py-3">
          <div className="flex justify-between"><span className="text-ink-soft">نوع المساعدة</span><span>{AID_TYPE_LABEL[row.plan.aid_type]}</span></div>
          <div className="mt-1 flex justify-between"><span className="text-ink-soft">المبلغ</span><span className="num font-semibold">{money(row.due.amount)}</span></div>
          <div className="mt-1 flex justify-between"><span className="text-ink-soft">موعد الاستحقاق</span><span>{date(row.due.due_date)}</span></div>
        </div>

        <Field label="مين سلّم؟" hint={canPickOther ? 'اختار اللي سلّم فعلًا' : 'بتتسجّل باسمك'}>
          <select className="field" value={by} disabled={!canPickOther} onChange={(e) => setBy(e.target.value)}>
            {team.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </Field>

        <Field label="ملاحظة" hint="مين استلم، أو أي حاجة تستحق تتسجّل">
          <input className="field" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

// ---------- ماتسلّمتش ----------
function FailModal({ row, onClose, onDone }: { row: AidRow; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [note, setNote] = useState('')
  const save = () => act(async () => {
    if (!note.trim()) throw new Error('اكتب السبب')
    await repo.failAid(row.due.id, note.trim())
    onClose(); onDone()
  }, 'اتسجّلت')
  return (
    <Modal open onClose={onClose} title="المساعدة ماتسلّمتش" sub={row.family.head_name}
      footer={<><Button kind="danger" busy={busy} onClick={save}>تسجيل</Button>
        <Button kind="ghost" onClick={onClose}>رجوع</Button></>}>
      <div className="space-y-3 text-sm">
        <p>الاستحقاق هيفضل في كشف الشهر بالسبب، عشان حد يتابعه بعدين.</p>
        <Field label="السبب" hint="مثلًا: البيت مقفول، الأسرة سافرت، الرقم مش شغال">
          <input className="field" autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

/** تبويب المساعدات جوه ملف الحالة */
export function FamilyAid({ familyId, status }: { familyId: string; status: string }) {
  const user = useApp((s) => s.user)!
  const { data, loading, error, reload } = useAsync(() => repo.familyAid(familyId), [familyId])
  const [editing, setEditing] = useState(false)
  const [stopping, setStopping] = useState(false)
  const canPlan = hasRole(user, 'admin', 'treasurer')

  if (loading && !data) return <Loading rows={3} />
  if (error) return <ErrorBox text={error} retry={reload} />

  const plan = data?.plan
  const active = plan?.status === 'active'

  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Panel className="lg:col-span-2" pad={false} title="سجل التسليم">
        {!data?.dues.length ? (
          <Empty title="لسه مفيش تسليمات">
            المساعدة بتظهر هنا شهر بشهر بعد ما تتولّد استحقاقات الشهر من شاشة المساعدات.
          </Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.dues.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                <div className="min-w-0">
                  <div className="font-medium">{periodLabel(d.period)}</div>
                  <div className="text-xs text-ink-faint">
                    موعدها {date(d.due_date)}
                    {d.status === 'delivered' && <> · سلّمها {userName(d.delivered_by)} في {date(d.delivered_at)}</>}
                    {d.note ? ` — ${d.note}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className="num font-semibold">{money(d.amount)}</span>
                  <Chip tone={d.status === 'delivered' ? 'ok' : d.status === 'failed' ? 'bad' : 'neutral'}>
                    {d.status === 'delivered' ? 'اتسلّمت' : d.status === 'failed' ? 'ماتسلّمتش' : 'لسه'}
                  </Chip>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="المساعدة الشهرية" actions={canPlan && active && (
        <Button kind="ghost" size="sm" onClick={() => setStopping(true)}>إيقاف</Button>
      )}>
        {plan ? (
          <div className="space-y-3 text-sm">
            <div className="flex items-baseline justify-between">
              <span className="text-ink-soft">المبلغ الشهري</span>
              <span className="num text-lg font-semibold">{money(plan.amount)}</span>
            </div>
            <div className="flex justify-between"><span className="text-ink-soft">النوع</span><span>{AID_TYPE_LABEL[plan.aid_type]}</span></div>
            <div className="flex justify-between">
              <span className="text-ink-soft">يوم الاستحقاق</span>
              <span className="num">{plan.due_day.toLocaleString('ar-EG')} من الشهر</span>
            </div>
            <div className="flex justify-between">
              <span className="text-ink-soft">الحالة</span>
              <Chip tone={active ? 'ok' : 'neutral'}>{active ? 'شغالة' : 'متوقفة'}</Chip>
            </div>
            {plan.note && <p className="rounded bg-paper px-3 py-2 text-[13px] text-ink-soft">{plan.note}</p>}
            {canPlan && active && (
              <Button className="w-full" onClick={() => setEditing(true)}>تعديل المساعدة</Button>
            )}
            {canPlan && !active && (
              <Button kind="primary" className="w-full" onClick={() => setEditing(true)}>تخصيص مساعدة جديدة</Button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-ink-soft">
              الأسرة دي مخصصّلهاش مساعدة شهرية لسه.
              {status !== 'approved' && ' لازم الحالة تتعتمد الأول.'}
            </p>
            {canPlan && status === 'approved' && (
              <Button kind="primary" className="w-full" onClick={() => setEditing(true)}>
                <HandHeart className="h-4 w-4" /> تخصيص مساعدة
              </Button>
            )}
          </div>
        )}
      </Panel>

      {editing && (
        <PlanModal familyId={familyId} plan={active ? plan ?? null : null}
          onClose={() => setEditing(false)} onDone={reload} />
      )}
      {stopping && plan && (
        <StopModal planId={plan.id} onClose={() => setStopping(false)} onDone={reload} />
      )}
    </div>
  )
}

function PlanModal({ familyId, plan, onClose, onDone }: {
  familyId: string
  plan: { id: string; aid_type: string; amount: number; due_day: number; note: string | null; start_date?: string } | null
  onClose: () => void
  onDone: () => void
}) {
  const { busy, act } = useAction()
  const [f, setF] = useState({
    aid_type: (plan?.aid_type ?? 'cash') as keyof typeof AID_TYPE_LABEL,
    amount: plan?.amount ?? 0,
    due_day: plan?.due_day ?? 1,
    // المساعدة مش لازم تبدأ من الشهر ده — ممكن تتفق على الشهر الجاي
    start_period: plan?.start_date?.slice(0, 7) ?? thisMonth(),
    note: plan?.note ?? '',
  })
  const up = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))

  const save = () => act(async () => {
    await repo.saveAidPlan({
      id: plan?.id, family_id: familyId, aid_type: f.aid_type,
      amount: f.amount, due_day: f.due_day, note: f.note.trim() || null,
      start_period: f.start_period,
    })
    onClose(); onDone()
  }, plan ? 'اتعدّلت المساعدة' : 'اتخصّصت المساعدة')

  return (
    <Modal open onClose={onClose} title={plan ? 'تعديل المساعدة' : 'تخصيص مساعدة شهرية'}
      footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ</Button>
        <Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="نوع المساعدة">
          <select className="field" value={f.aid_type}
            onChange={(e) => up({ aid_type: e.target.value as typeof f.aid_type })}>
            {Object.entries(AID_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="المبلغ الشهري (ج.م)" hint="سيبه صفر لو المساعدة عينية">
          <input className="field num" inputMode="numeric" value={f.amount || ''}
            onChange={(e) => up({ amount: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
        </Field>
        <Field label="يوم الاستحقاق" hint="من ١ لـ ٣١ — والشهر القصير بياخد آخر يوم فيه">
          <input type="number" min={1} max={31} className="field num" value={f.due_day}
            onChange={(e) => up({ due_day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} />
        </Field>
        <div className="md:col-span-3">
          <Field label="تبدأ من شهر" hint="مش لازم الشهر ده — ممكن تبدأ من الشهر الجاي">
            <select className="field" value={f.start_period} onChange={(e) => up({ start_period: e.target.value })}>
              {monthOptions(f.start_period, 12, 12).map((m) => <option key={m} value={m}>{periodLabel(m)}</option>)}
            </select>
          </Field>
        </div>
        <div className="md:col-span-3">
          <Field label="ملاحظات" hint="تفاصيل المساعدة: كرتونة، دواء معيّن، مصاريف مدرسة…">
            <input className="field" value={f.note} onChange={(e) => up({ note: e.target.value })} />
          </Field>
        </div>
      </div>
      <p className="mt-3 text-xs text-ink-faint">
        هيتولّد استحقاق كل شهر يوم {f.due_day.toLocaleString('ar-EG')} ابتداءً من {periodLabel(f.start_period)}،
        وبيظهر في شاشة المساعدات عشان يتسلّم ويتسجّل مين سلّمه.
      </p>
    </Modal>
  )
}

function StopModal({ planId, onClose, onDone }: { planId: string; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [note, setNote] = useState('')
  const save = () => act(async () => {
    if (!note.trim()) throw new Error('اكتب سبب الإيقاف')
    await repo.stopAidPlan(planId, note.trim())
    onClose(); onDone()
  }, 'اتوقفت المساعدة')
  return (
    <Modal open onClose={onClose} title="إيقاف المساعدة"
      footer={<><Button kind="danger" busy={busy} onClick={save}>إيقاف</Button>
        <Button kind="ghost" onClick={onClose}>رجوع</Button></>}>
      <div className="space-y-3 text-sm">
        <p>المساعدة هتقف من الشهر الجاي، واللي اتسلّم قبل كده بيفضل مسجّل زي ما هو.</p>
        <Field label="سبب الإيقاف" hint="مثلًا: الأسرة اتحسّنت، أو انتقلت لجهة تانية">
          <input className="field" autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

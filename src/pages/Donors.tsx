import clsx from 'clsx'
import { CheckCircle2, MessageCircle, Pencil, Plus, Receipt as ReceiptIcon, Search, Undo2, UserPlus } from 'lucide-react'
import { useMemo, useState } from 'react'
import ReceiptModal from '../components/ReceiptModal'
import { Button, Check, Chip, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Panel } from '../components/ui'
import { repo } from '../lib/db'
import { money } from '../lib/labels'
import { hasRole } from '../lib/permissions'
import { useApp } from '../lib/store'
import type { DonorRow, MoneyType, PayMethod, PledgeDue } from '../lib/types'
import { useAction, useAsync } from '../lib/useAsync'
import { periodLabel, reminderText, waLink } from '../lib/whatsapp'
import { DeleteButton, DeleteRecord } from '../components/DeleteRecord'
import { monthOptions, thisMonth } from '../lib/period'

const MONEY_TYPE: Record<MoneyType, string> = {
  zakat: 'زكاة', sadaqa: 'صدقة', orphan: 'كفالة يتيم', restricted: 'مخصص لحالة',
}
const METHOD: Record<PayMethod, string> = {
  cash: 'نقدي', instapay: 'إنستاباي', wallet: 'محفظة إلكترونية', bank: 'تحويل بنكي',
}

/** حالة الاستحقاق بشكل مفهوم: متأخر = مستحق فات ميعاده ولسه ما اتحصّلش */
function dueState(due: PledgeDue | null, today: string, hasPledge = false) {
  // مفيش استحقاق للشهر ده: يا إما مفيش تعهد أصلًا، يا إما التعهد
  // اتسجّل بعد ما الشهر اتولّد — والتاني مش «من غير تعهد»
  if (!due) {
    return hasPledge
      ? { label: 'مستحق الشهر ده لسه ما اتولّدش', tone: 'gold' as const, remaining: 0 }
      : { label: 'من غير تعهد', tone: 'neutral' as const, remaining: 0 }
  }
  if (due.status === 'waived') return { label: 'معفى الشهر ده', tone: 'neutral' as const, remaining: 0 }
  const remaining = Math.max(0, due.expected_amount - due.paid_amount)
  if (due.status === 'paid') return { label: 'اتحصّل', tone: 'ok' as const, remaining: 0 }
  const late = due.due_date < today
  if (due.status === 'partial') {
    return { label: late ? `متأخر — باقي ${money(remaining)}` : `جزئي — باقي ${money(remaining)}`, tone: late ? 'bad' as const : 'gold' as const, remaining }
  }
  return { label: late ? 'متأخر' : 'مستحق', tone: late ? 'bad' as const : 'brand' as const, remaining }
}

export default function Donors() {
  const user = useApp((s) => s.user)!
  const settings = useApp((s) => s.settings)
  const [period, setPeriod] = useState(thisMonth())
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<DonorRow | null>(null)
  const [collecting, setCollecting] = useState<DonorRow | null>(null)
  const [waiving, setWaiving] = useState<DonorRow | null>(null)
  const [receipt, setReceipt] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<DonorRow | null>(null)
  const { busy, act } = useAction()

  const rows = useAsync(() => repo.listDonors(period, q), [period, q])
  const sum = useAsync(() => repo.monthSummary(period), [period])
  const reload = () => { rows.reload(); sum.reload() }

  const canEdit = hasRole(user, 'admin', 'donor_officer')
  const isAdmin = hasRole(user, 'admin')
  const canCollect = hasRole(user, 'admin', 'treasurer')
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  const orgName = settings?.org_name ?? 'الجمعية'

  const generate = () => act(async () => {
    const n = await repo.generateMonthDues(period)
    reload()
    if (!n) throw new Error('استحقاقات الشهر ده متولّدة بالفعل')
  }, 'اتولّدت استحقاقات الشهر')

  const s = sum.data
  const outstanding = s ? Math.max(0, s.expected - s.collected) : 0
  const pct = s && s.expected > 0 ? Math.round((s.collected / s.expected) * 100) : 0

  const needReminder = useMemo(
    () => (rows.data ?? []).filter((r) => r.due && (r.due.status === 'pending' || r.due.status === 'partial')).length,
    [rows.data],
  )

  return (
    <div>
      <PageHeader
        tour="page-donors"
        title="المتبرعين والتحصيل"
        sub={`تحصيل شهر ${periodLabel(period)}`}
        actions={canEdit && <Button kind="primary" onClick={() => setAdding(true)}><UserPlus className="h-4 w-4" /> إضافة متبرع</Button>}
      />

      {/* ملخص الشهر */}
      <section className="card mb-5 overflow-hidden">
        <div className="grid grid-cols-2 md:grid-cols-4">
          {[
            { label: 'المستحق', value: s ? money(s.expected) : '—' },
            { label: 'المحصّل', value: s ? money(s.collected) : '—', tone: 'ok' },
            { label: 'المتبقي', value: s ? money(outstanding) : '—', tone: outstanding > 0 ? 'gold' : '' },
            { label: 'متأخر عن ميعاده', value: s ? `${s.late.toLocaleString('ar-EG')} متبرع` : '—', tone: s?.late ? 'bad' : '' },
          ].map((t, i) => (
            <div key={t.label} className={clsx('px-5 py-4', i < 2 && 'border-b border-line md:border-b-0', i % 2 === 0 && 'border-l border-line', i === 1 && 'md:border-l')}>
              <div className={clsx('num text-[24px] font-semibold leading-none',
                t.tone === 'ok' ? 'text-ok' : t.tone === 'gold' ? 'text-gold-ink' : t.tone === 'bad' ? 'text-bad' : 'text-ink')}>{t.value}</div>
              <div className="mt-2 text-[13px] text-ink-soft">{t.label}</div>
            </div>
          ))}
        </div>
        {!!s && s.expected > 0 && (
          <div className="border-t border-line px-5 py-3">
            <div className="flex items-center justify-between text-xs text-ink-soft">
              <span>نسبة التحصيل</span>
              <span className="num font-semibold text-ink">{pct.toLocaleString('ar-EG')}٪</span>
            </div>
            <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-line">
              <div className="h-2 rounded-full bg-ok transition-all" style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            {s.one_off > 0 && <p className="mt-2 text-xs text-ink-faint">وكمان {money(s.one_off)} تبرعات لمرة واحدة من غير تعهد.</p>}
          </div>
        )}
      </section>

      {/* أدوات */}
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input className="field pr-10" placeholder="ابحث باسم المتبرع أو رقمه" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="field w-auto min-w-[9rem]" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="الشهر">
          {monthOptions(period).map((m) => <option key={m} value={m}>{periodLabel(m)}</option>)}
        </select>
        {canEdit && s?.dues_total === 0 && (
          <Button busy={busy} onClick={generate}><Plus className="h-4 w-4" /> ابدأ تحصيل الشهر</Button>
        )}
      </div>

      {needReminder > 0 && (
        <p className="mb-3 text-sm text-ink-soft">
          <span className="num font-semibold text-ink">{needReminder.toLocaleString('ar-EG')}</span> متبرع لسه ما حصّلوش —
          زرار الواتساب جنب كل واحد بيفتح رسالة تذكير جاهزة.
        </p>
      )}

      {rows.error && <ErrorBox text={rows.error} retry={rows.reload} />}
      {rows.loading && !rows.data && <Loading />}
      {rows.data?.length === 0 && (
        <div className="card"><Empty title={q ? 'مفيش متبرعين مطابقين' : 'لسه مفيش متبرعين'} icon={<UserPlus className="h-5 w-5" />}
          action={!q && canEdit && <Button kind="primary" onClick={() => setAdding(true)}>ضيف أول متبرع</Button>}>
          {!q && 'سجّل المتبرعين وحدد تعهد كل واحد الشهري، والمنصة هتتابع التحصيل معاك.'}
        </Empty></div>
      )}

      {!!rows.data?.length && (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.data.map((row) => {
            const st = dueState(row.due, today, !!row.pledge)
            const wa = row.donor.phone && row.due && st.remaining > 0
              ? waLink(row.donor.phone, reminderText({
                donorName: row.donor.name, orgName, period,
                amount: row.due.expected_amount, remaining: st.remaining,
                partial: row.due.paid_amount > 0,
              }))
              : null
            return (
              <li key={row.donor.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="font-semibold">{row.donor.name}</div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-ink-faint">
                    {row.donor.phone && <bdi dir="ltr" className="num">{row.donor.phone}</bdi>}
                    {row.pledge && <span>{MONEY_TYPE[row.pledge.money_type]} · يوم {row.pledge.due_day.toLocaleString('ar-EG')} من الشهر</span>}
                  </div>
                </div>

                <div className="min-w-[7rem] text-sm">
                  {row.pledge
                    ? <span className="num font-semibold text-ink">{money(row.pledge.amount)}<span className="text-xs font-normal text-ink-faint"> / شهر</span></span>
                    : <span className="text-ink-faint">—</span>}
                </div>

                <div className="min-w-[8rem]"><Chip tone={st.tone}>{st.label}</Chip></div>

                <div className="flex flex-wrap gap-1">
                  {wa && (
                    <a href={wa} target="_blank" rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded border border-ok/30 bg-ok-tint px-3 text-[13px] font-medium text-ok transition-colors hover:bg-ok hover:text-white"
                      title="يفتح واتساب المتبرع برسالة تذكير جاهزة">
                      <MessageCircle className="h-4 w-4" /> تذكير
                    </a>
                  )}
                  {canCollect && (!row.due || st.remaining > 0) && (
                    <Button kind="primary" size="sm" onClick={() => setCollecting(row)}>
                      <CheckCircle2 className="h-4 w-4" /> {row.due ? 'سجّل تحصيل' : 'سجّل تبرع'}
                    </Button>
                  )}
                  {canEdit && row.due && row.due.status === 'pending' && (
                    <Button kind="ghost" size="sm" onClick={() => setWaiving(row)}>إعفاء</Button>
                  )}
                  {canEdit && <Button kind="ghost" size="sm" onClick={() => setEditing(row)}><Pencil className="h-3.5 w-3.5" /></Button>}
                  {isAdmin && <DeleteButton onClick={() => setDeleting(row)} label="" />}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <DonationsLog period={period} onReceipt={setReceipt} onChanged={reload} />

      {(adding || editing) && (
        <DonorModal row={editing} onClose={() => { setAdding(false); setEditing(null) }} onDone={reload} />
      )}
      {collecting && (
        <CollectModal row={collecting} onClose={() => setCollecting(null)}
          onDone={(id) => { reload(); setReceipt(id) }} />
      )}
      {waiving && <WaiveModal row={waiving} onClose={() => setWaiving(null)} onDone={reload} />}
      {receipt && <ReceiptModal donationId={receipt} onClose={() => setReceipt(null)} />}
      {deleting && <DeleteRecord entity="donor" id={deleting.donor.id} name={deleting.donor.name}
        onClose={() => setDeleting(null)} onDone={reload} />}
    </div>
  )
}

// ---------- سجل التحصيل ----------
function DonationsLog({ period, onReceipt, onChanged }: { period: string; onReceipt: (id: string) => void; onChanged: () => void }) {
  const { data, loading, reload } = useAsync(() => repo.listDonations(period), [period])
  const user = useApp((s) => s.user)
  const { busy, act } = useAction()
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const canCollect = hasRole(user, 'admin', 'treasurer')

  const cancel = () => act(async () => {
    await repo.cancelDonation(cancelling!, reason.trim())
    setCancelling(null); setReason(''); reload(); onChanged()
  }, 'اتلغى التحصيل')

  if (loading && !data) return null
  if (!data?.length) return null
  return (
    <Panel pad={false} className="mt-6" title={`التحصيل المسجّل في ${periodLabel(period)}`}>
      <ul className="divide-y divide-line text-sm">
        {data.map((d) => (
          <li key={d.id} className={clsx('flex flex-wrap items-center justify-between gap-2 px-4 py-3', d.cancelled_reason && 'bg-paper/70')}>
            <div className="min-w-0">
              <div className={clsx('font-medium', d.cancelled_reason && 'text-ink-faint line-through')}>{d.donor_name}</div>
              <div className="text-xs text-ink-faint">
                إيصال <bdi dir="ltr" className="num">#{d.receipt_no}</bdi> · {METHOD[d.method]} · {new Date(d.received_at).toLocaleDateString('ar-EG')}
                {d.cancelled_reason && <span className="text-bad"> · ملغي: {d.cancelled_reason}</span>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className={clsx('num font-semibold', d.cancelled_reason ? 'text-ink-faint line-through' : 'text-ink')}>{money(d.amount)}</span>
              {!d.cancelled_reason && (
                <>
                  <Button kind="ghost" size="sm" onClick={() => onReceipt(d.id)}><ReceiptIcon className="h-4 w-4" /> إيصال</Button>
                  {canCollect && <Button kind="ghost" size="sm" aria-label="إلغاء التحصيل" onClick={() => setCancelling(d.id)}><Undo2 className="h-4 w-4" /></Button>}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title="إلغاء تحصيل"
        footer={<><Button kind="danger" busy={busy} onClick={cancel}>إلغاء التحصيل</Button><Button kind="ghost" onClick={() => setCancelling(null)}>رجوع</Button></>}>
        <div className="space-y-3 text-sm">
          <p>التحصيل مش بيتحذف — بيتعلّم ملغي بالسبب، والمبلغ بيرجع على استحقاق الشهر.</p>
          <Field label="سبب الإلغاء"><input className="field" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
      </Modal>
    </Panel>
  )
}

// ---------- إضافة / تعديل متبرع ----------
function DonorModal({ row, onClose, onDone }: { row: DonorRow | null; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [f, setF] = useState({
    name: row?.donor.name ?? '',
    phone: row?.donor.phone ?? '',
    monthly: row?.pledge?.amount ?? 0,
    due_day: row?.pledge?.due_day ?? 1,
    regular: !!row?.pledge,
    money_type: (row?.pledge?.money_type ?? 'sadaqa') as MoneyType,
    notes: row?.donor.notes ?? '',
  })
  const up = (p: Partial<typeof f>) => setF({ ...f, ...p })
  const save = () => act(async () => {
    if (f.name.trim().length < 3) throw new Error('اكتب اسم المتبرع')
    if (f.regular && f.monthly <= 0) throw new Error('اكتب المبلغ الشهري، أو خليه متبرع لمرة واحدة')
    await repo.saveDonor({
      id: row?.donor.id, name: f.name, phone: f.phone.trim() || null, notes: f.notes.trim() || null,
      monthly: f.regular ? f.monthly : 0, due_day: f.due_day, money_type: f.money_type,
    })
    onDone(); onClose()
  }, row ? 'اتحفظت بيانات المتبرع' : 'اتضاف المتبرع')

  return (
    <Modal open onClose={onClose} title={row ? 'تعديل متبرع' : 'إضافة متبرع'} wide
      footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-5">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="الاسم"><input className="field" autoFocus value={f.name} onChange={(e) => up({ name: e.target.value })} /></Field>
          <Field label="رقم الواتساب" hint="منه بيتبعت التذكير الشهري">
            <input className="field num" dir="ltr" inputMode="tel" placeholder="01xxxxxxxxx" value={f.phone} onChange={(e) => up({ phone: e.target.value })} />
          </Field>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {([
            { v: true, t: 'متبرع منتظم', d: 'بيتبرع كل شهر بمبلغ ثابت — بيتولّدله استحقاق شهري وبيوصله تذكير.' },
            { v: false, t: 'تبرع لمرة واحدة', d: 'بيتبرع لما يقدر — تسجّل التبرع وقت ما يجي من غير استحقاق.' },
          ]).map((o) => (
            <label key={String(o.v)} className={`cursor-pointer rounded-lg border p-3 transition-colors ${
              f.regular === o.v ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong'}`}>
              <span className="flex items-center gap-2 text-sm font-medium">
                <input type="radio" className="accent-brand" checked={f.regular === o.v}
                  onChange={() => up({ regular: o.v })} />
                {o.t}
              </span>
              <span className="mt-1 block pr-6 text-[13px] text-ink-soft">{o.d}</span>
            </label>
          ))}
        </div>

        {f.regular && (
        <div className="rounded-lg border border-line p-4">
          <div className="mb-3 text-sm font-semibold">التعهد الشهري</div>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="المبلغ الشهري (ج.م)">
              <input className="field num" inputMode="numeric" value={f.monthly || ''}
                onChange={(e) => up({ monthly: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
            </Field>
            <Field label="يوم الاستحقاق" hint="من ١ لـ ٣١ — والشهر القصير بياخد آخر يوم فيه">
              <input type="number" min={1} max={31} className="field num" value={f.due_day}
                onChange={(e) => up({ due_day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} />
            </Field>
            <Field label="نوع المال">
              <select className="field" value={f.money_type} onChange={(e) => up({ money_type: e.target.value as MoneyType })}>
                {Object.entries(MONEY_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
          </div>
          {f.monthly > 0 && (
            <p className="mt-3 text-xs text-ink-faint">
              هيتولّد استحقاق بـ {money(f.monthly)} كل شهر يوم {f.due_day.toLocaleString('ar-EG')} —
              وهيتعمل استحقاق الشهر ده على طول بعد الحفظ.
            </p>
          )}
        </div>
        )}

        {!f.regular && (
          <div className="rounded-lg border border-line bg-paper px-4 py-3 text-[13px] text-ink-soft">
            هيظهر في الكشف من غير استحقاق، وتسجّل تبرعه من زرار «سجّل تبرع» وقت ما يجي
            — بأي مبلغ وبأي تاريخ.
          </div>
        )}

        <Field label="ملاحظات"><input className="field" value={f.notes} onChange={(e) => up({ notes: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

// ---------- تسجيل تحصيل ----------
function CollectModal({ row, onClose, onDone }: { row: DonorRow; onClose: () => void; onDone: (donationId: string) => void }) {
  const { busy, act } = useAction()
  const remaining = row.due ? Math.max(0, row.due.expected_amount - row.due.paid_amount) : 0
  const [amount, setAmount] = useState(remaining || row.pledge?.amount || 0)
  const [method, setMethod] = useState<PayMethod>('cash')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [full, setFull] = useState(true)

  const save = () => act(async () => {
    const value = full && remaining > 0 ? remaining : amount
    if (!(value > 0)) throw new Error('اكتب المبلغ')
    const id = await repo.recordDonation({
      donor_id: row.donor.id, amount: value, method,
      due_id: row.due?.id ?? null, received_at: new Date(`${date}T12:00:00`).toISOString(),
    })
    onClose(); onDone(id)
  }, 'اتسجّل التحصيل')

  return (
    <Modal open onClose={onClose} title="تسجيل تحصيل" sub={row.donor.name}
      footer={<><Button kind="primary" busy={busy} onClick={save}>تسجيل وإصدار إيصال</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-4">
        {remaining > 0 && (
          <div className="rounded-lg bg-brand-tint/60 px-4 py-3 text-sm">
            المستحق عليه الشهر ده <b className="num">{money(row.due!.expected_amount)}</b>
            {row.due!.paid_amount > 0 && <> · اتحصّل منه <b className="num">{money(row.due!.paid_amount)}</b></>}
            {' '}· الباقي <b className="num text-brand">{money(remaining)}</b>
          </div>
        )}
        {remaining > 0 && (
          <Check checked={full} onChange={setFull}>دفع المبلغ كامل ({money(remaining)})</Check>
        )}
        {(!full || remaining === 0) && (
          <Field label="المبلغ المدفوع (ج.م)">
            <input className="field num" autoFocus inputMode="numeric" value={amount || ''}
              onChange={(e) => setAmount(Number(e.target.value.replace(/\D/g, '')) || 0)} />
          </Field>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="طريقة الدفع">
            <select className="field" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
              {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="تاريخ التحصيل">
            <input type="date" className="field" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  )
}

// ---------- إعفاء ----------
function WaiveModal({ row, onClose, onDone }: { row: DonorRow; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [note, setNote] = useState('')
  const save = () => act(async () => {
    await repo.waiveDue(row.due!.id, note.trim())
    onClose(); onDone()
  }, 'اتعفى الشهر ده')
  return (
    <Modal open onClose={onClose} title="إعفاء الشهر" sub={row.donor.name}
      footer={<><Button kind="primary" busy={busy} onClick={save}>إعفاء</Button><Button kind="ghost" onClick={onClose}>رجوع</Button></>}>
      <div className="space-y-3 text-sm">
        <p>الاستحقاق ده مش هيتحسب في المستحق ولا في المتأخر، والتعهد هيفضل شغال الشهور الجاية.</p>
        <Field label="السبب"><input className="field" autoFocus placeholder="مثلًا: ظرف طارئ" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

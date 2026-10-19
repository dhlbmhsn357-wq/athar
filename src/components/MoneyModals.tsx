import clsx from 'clsx'
import { AlertTriangle, Receipt as ReceiptIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import { repo } from '../lib/db'
import { decimalOnly } from '../lib/arabic'
import { money } from '../lib/labels'
import { addMonths, thisMonth, today } from '../lib/period'
import { allocText, METHOD, MONEY_TYPE } from '../lib/money'
import type { DonorRow, PayMethod, PledgeDue } from '../lib/types'
import { useAction, useAsync } from '../lib/useAsync'
import { periodLabel } from '../lib/whatsapp'
import { Button, Chip, Empty, Field, Loading, Modal } from './ui'

/** التاريخ اللي اتكتب في الخانة → لحظة: النهارده = دلوقتي، غير كده الضهر */
const atOf = (date: string) => (date === today() ? new Date().toISOString() : new Date(`${date}T12:00:00`).toISOString())

type Target = { period: string; remaining: number; tag: string; tone: 'bad' | 'brand' | 'neutral' | 'gold' }

// ---------- تسجيل تحصيل / تبرع ----------
/**
 * row موجود = متبرع معيّن. فاضي = «استلام تبرع» عام: متبرع مسجّل من القايمة
 * أو حد مش متسجّل بالاسم. المتبرع المنتظم بيختار الدفعة دي عن أنهي شهر:
 * متأخر، الحالي، مقدّم لشهر جاي، أو تبرع زيادة مش عن شهر.
 */
export function CollectModal({ row, donors, period, onClose, onDone }: {
  row: DonorRow | null
  donors?: DonorRow[]
  period?: string
  onClose: () => void
  onDone: (donationId: string) => void
}) {
  const { busy, act } = useAction()
  const [who, setWho] = useState<'registered' | 'outside'>(row || donors?.length ? 'registered' : 'outside')
  const [donorId, setDonorId] = useState(row?.donor.id ?? '')
  const [source, setSource] = useState('')
  const current = row ?? donors?.find((d) => d.donor.id === donorId) ?? null
  const pledge = who === 'registered' ? current?.pledge ?? null : null

  const statement = useAsync(
    () => (pledge && current ? repo.donorStatement(current.donor.id) : Promise.resolve(null)),
    [pledge?.id ?? '', current?.donor.id ?? ''])
  const funds = useAsync(() => repo.listFunds(), [])

  // الشهور اللي ينفع الدفعة تتحسب عنها
  const targets = useMemo<Target[]>(() => {
    if (!pledge || !statement.data) return []
    const day = today()
    const cur = thisMonth()
    const mine = statement.data.dues.filter((d) => d.pledge_active)
    const open = mine.filter((d) => d.status === 'pending' || d.status === 'partial')
      .sort((a, b) => a.period.localeCompare(b.period))
    const list: Target[] = open.map((d: PledgeDue) => ({
      period: d.period,
      remaining: Math.max(0, d.expected_amount - d.paid_amount),
      tag: d.due_date < day ? 'متأخر' : d.period === cur ? 'الشهر ده' : 'مقدّم',
      tone: d.due_date < day ? 'bad' : d.period === cur ? 'brand' : 'neutral',
    }))
    // مقدّم: الشهور الجاية اللي لسه مالهاش استحقاق
    let m = cur
    for (let i = 0; i < 12 && list.filter((t) => t.period > cur).length < 3; i++) {
      m = addMonths(m, 1)
      if (m < pledge.start_period || mine.some((d) => d.period === m)) continue
      list.push({ period: m, remaining: pledge.amount, tag: 'مقدّم', tone: 'neutral' })
    }
    return list
  }, [pledge, statement.data])

  // لحد ما المستخدم يختار: الشهر المعروض لو عليه فلوس، وإلا أقدم شهر مفتوح
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const auto = pledge
    ? (targets.find((t) => t.period === period && t.remaining > 0) ?? targets.find((t) => t.remaining > 0))?.period ?? null
    : null
  const target = pledge ? (picked === undefined ? auto : picked) : null
  const chosen = targets.find((t) => t.period === target) ?? null
  // المبلغ: الباقي على الشهر المختار، لحد ما يتكتب غيره
  const [typed, setTyped] = useState<number | null>(null)
  const amount = typed ?? chosen?.remaining ?? 0
  const setAmount = (n: number) => setTyped(n)

  const choose = (p: string | null) => {
    setPicked(p)
    setTyped(null)
  }

  const defaultFund = useMemo(() => {
    const kind = pledge?.money_type ?? 'sadaqa'
    return funds.data?.find((f) => f.kind === kind)?.id ?? funds.data?.find((f) => f.kind === 'sadaqa')?.id ?? ''
  }, [funds.data, pledge])
  const [fundId, setFundId] = useState('')
  const fund = fundId || defaultFund

  const [method, setMethod] = useState<PayMethod>('cash')
  const [date, setDate] = useState(today())
  const [note, setNote] = useState('')

  const extra = chosen && amount > chosen.remaining ? amount - chosen.remaining : 0

  const save = () => act(async () => {
    if (who === 'registered' && !current) throw new Error('اختار المتبرع')
    if (who === 'outside' && !source.trim()) throw new Error('اكتب اسم اللي اتبرع')
    if (!(amount > 0)) throw new Error('اكتب المبلغ')
    if (date > today()) throw new Error('التاريخ مايصحّش يكون بعد النهارده')
    const id = await repo.recordDonation({
      donor_id: who === 'registered' ? current!.donor.id : null,
      amount, method, received_at: atOf(date),
      period: who === 'registered' ? target ?? null : null,
      fund_id: target ? null : fund || null,
      source: who === 'outside' ? source.trim() : null,
      note: note.trim() || null,
    })
    onClose(); onDone(id)
  }, 'اتسجّل التحصيل')

  const loadingMonths = !!pledge && statement.loading && !statement.data

  return (
    <Modal open onClose={onClose} wide
      title={pledge ? 'تسجيل تحصيل' : 'تسجيل تبرع'}
      sub={row?.donor.name ?? 'من متبرع مسجّل أو من أي حد'}
      footer={<><Button kind="primary" busy={busy} onClick={save}>تسجيل وإصدار إيصال</Button>
        <Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-5">
        {!row && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {([['registered', 'متبرع مسجّل'], ['outside', 'حد مش متسجّل']] as const).map(([v, t]) => (
                <button key={v} type="button" onClick={() => setWho(v)}
                  className={clsx('rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors',
                    who === v ? 'border-brand bg-brand-tint text-brand' : 'border-line hover:border-line-strong')}>
                  {t}
                </button>
              ))}
            </div>
            {who === 'registered' ? (
              <Field label="المتبرع">
                <select className="field" value={donorId} onChange={(e) => { setDonorId(e.target.value); setFundId(''); setPicked(undefined); setTyped(null) }}>
                  <option value="">— اختار —</option>
                  {(donors ?? []).map((d) => <option key={d.donor.id} value={d.donor.id}>{d.donor.name}</option>)}
                </select>
              </Field>
            ) : (
              <Field label="اسم اللي اتبرع" hint="فاعل خير، جهة، أو اسم يعرّفه — بيظهر في الإيصال والسجل">
                <input className="field" autoFocus value={source} onChange={(e) => setSource(e.target.value)} />
              </Field>
            )}
          </div>
        )}

        {pledge && (
          <div>
            <div className="label">الدفعة دي عن</div>
            {loadingMonths ? <Loading rows={2} /> : (
              <div className="grid gap-2 sm:grid-cols-2">
                {targets.map((t) => (
                  <label key={t.period} className={clsx('flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                    target === t.period ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong')}>
                    <input type="radio" className="accent-brand" checked={target === t.period} onChange={() => choose(t.period)} />
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{periodLabel(t.period)}</span>
                      <span className="block text-xs text-ink-soft">باقي <span className="num">{money(t.remaining)}</span></span>
                    </span>
                    <Chip tone={t.tone}>{t.tag}</Chip>
                  </label>
                ))}
                <label className={clsx('flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors',
                  target === null ? 'border-brand bg-brand-tint' : 'border-line hover:border-line-strong')}>
                  <input type="radio" className="accent-brand" checked={target === null} onChange={() => choose(null)} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">تبرع زيادة</span>
                    <span className="block text-xs text-ink-soft">مش عن شهر — فوق التعهد</span>
                  </span>
                </label>
              </div>
            )}
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Field label="المبلغ (ج.م)" hint={chosen ? `الباقي على ${periodLabel(chosen.period)} ${money(chosen.remaining)}` : undefined}>
            <input className="field num" inputMode="decimal" value={amount || ''}
              onChange={(e) => setAmount(Number(decimalOnly(e.target.value)) || 0)} />
          </Field>
          {!target && (
            <Field label="الصندوق" hint="الفلوس هتدخل الصندوق ده">
              <select className="field" value={fund} onChange={(e) => setFundId(e.target.value)}>
                {(funds.data ?? []).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="طريقة الدفع">
            <select className="field" value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
              {Object.entries(METHOD).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="اتقبض يوم" hint="قبل ميعاده أو بعده — اكتب اليوم الفعلي">
            <input type="date" className="field" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>

        {chosen && amount > 0 && amount < chosen.remaining && (
          <p className="rounded-lg bg-gold-tint px-3.5 py-2.5 text-[13px] text-gold-ink">
            دفعة جزئية — هيفضل على {periodLabel(chosen.period)} <b className="num">{money(chosen.remaining - amount)}</b>.
          </p>
        )}
        {extra > 0 && (
          <p className="rounded-lg bg-brand-tint/70 px-3.5 py-2.5 text-[13px] text-ink">
            هيتقفل {periodLabel(chosen!.period)} بـ <b className="num">{money(chosen!.remaining)}</b>،
            والباقي <b className="num">{money(extra)}</b> هيتسجّل تبرع زيادة في نفس الإيصال.
          </p>
        )}

        <Field label="ملاحظة"><input className="field" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

// ---------- مصروف عام ----------
export function ExpenseModal({ funds, onClose, onDone }: {
  funds: { id: string; name: string; balance: number }[]
  onClose: () => void
  onDone: () => void
}) {
  const { busy, act } = useAction()
  const [fundId, setFundId] = useState(funds.find((f) => f.balance > 0)?.id ?? funds[0]?.id ?? '')
  const [amount, setAmount] = useState(0)
  const [purpose, setPurpose] = useState('')
  const [payee, setPayee] = useState('')
  const [date, setDate] = useState(today())
  const [note, setNote] = useState('')
  const fund = funds.find((f) => f.id === fundId)

  const save = () => act(async () => {
    await repo.recordExpense({
      fund_id: fundId, amount, purpose: purpose.trim(), payee: payee.trim() || null,
      paid_at: atOf(date), note: note.trim() || null,
    })
    onClose(); onDone()
  }, 'اتسجّل المصروف')

  return (
    <Modal open onClose={onClose} title="تسجيل مصروف" sub="فلوس خرجت لحاجة غير مساعدة أسرة — شراء، نقل، إيجار…"
      footer={<><Button kind="primary" busy={busy} onClick={save}>تسجيل</Button>
        <Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-4">
        <Field label="اتصرفت في إيه" hint="مثلًا: شراء ٢٠ بطانية · نقل كراتين رمضان">
          <input className="field" autoFocus value={purpose} onChange={(e) => setPurpose(e.target.value)} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="المبلغ (ج.م)">
            <input className="field num" inputMode="decimal" value={amount || ''}
              onChange={(e) => setAmount(Number(decimalOnly(e.target.value)) || 0)} />
          </Field>
          <Field label="من صندوق">
            <select className="field" value={fundId} onChange={(e) => setFundId(e.target.value)}>
              {funds.map((f) => <option key={f.id} value={f.id}>{f.name} — {money(f.balance)}</option>)}
            </select>
          </Field>
          <Field label="اتدفعت لمين" hint="المحل أو الشخص — اختياري">
            <input className="field" value={payee} onChange={(e) => setPayee(e.target.value)} />
          </Field>
          <Field label="يوم الصرف">
            <input type="date" className="field" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        {fund && amount > fund.balance && (
          <p className="flex items-start gap-2 rounded-lg bg-bad-tint px-3.5 py-2.5 text-[13px] text-bad">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            المبلغ أكبر من رصيد {fund.name} ({money(fund.balance)}) — الرصيد هيبقى بالسالب.
          </p>
        )}
        <Field label="ملاحظة"><input className="field" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

// ---------- كشف حساب متبرع ----------
const DUE_LABEL: Record<string, { t: string; tone: 'ok' | 'gold' | 'bad' | 'neutral' | 'brand' }> = {
  paid: { t: 'اتحصّل', tone: 'ok' },
  partial: { t: 'جزئي', tone: 'gold' },
  pending: { t: 'مستحق', tone: 'brand' },
  late: { t: 'متأخر', tone: 'bad' },
  waived: { t: 'معفى', tone: 'neutral' },
}

export function DonorStatementModal({ row, onClose, onReceipt }: {
  row: DonorRow
  onClose: () => void
  onReceipt: (id: string) => void
}) {
  const { data, loading } = useAsync(() => repo.donorStatement(row.donor.id), [row.donor.id])
  const day = today()
  const live = (data?.donations ?? []).filter((d) => !d.cancelled_reason)
  const total = live.reduce((t, d) => t + d.amount, 0)
  const owed = (data?.dues ?? []).filter((d) => d.status === 'pending' || d.status === 'partial')
    .reduce((t, d) => t + d.expected_amount - d.paid_amount, 0)

  return (
    <Modal open onClose={onClose} wide title={`كشف حساب ${row.donor.name}`}
      sub={row.pledge
        ? `${money(row.pledge.amount)} شهريًا · ${MONEY_TYPE[row.pledge.money_type]} · من ${periodLabel(row.pledge.start_period)}`
        : 'تبرعات لمرة واحدة'}>
      {loading && !data ? <Loading rows={4} /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-ok-tint px-4 py-3">
              <div className="num text-lg font-semibold text-ok">{money(total)}</div>
              <div className="text-xs text-ink-soft">إجمالي اللي دفعه ({live.length.toLocaleString('ar-EG')} دفعة)</div>
            </div>
            <div className={clsx('rounded-lg px-4 py-3', owed > 0 ? 'bg-gold-tint' : 'bg-paper')}>
              <div className={clsx('num text-lg font-semibold', owed > 0 ? 'text-gold-ink' : 'text-ink-faint')}>{money(owed)}</div>
              <div className="text-xs text-ink-soft">لسه عليه من التعهد</div>
            </div>
          </div>

          {!!data?.dues.length && (
            <section>
              <h3 className="mb-2 text-sm font-semibold">الشهور</h3>
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {data.dues.map((d) => {
                  const late = (d.status === 'pending' || d.status === 'partial') && d.due_date < day
                  const l = late ? DUE_LABEL.late : DUE_LABEL[d.status] ?? DUE_LABEL.pending
                  return (
                    <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                      <span className="font-medium">{periodLabel(d.period)}{!d.pledge_active && <span className="text-xs font-normal text-ink-faint"> · تعهد قديم</span>}</span>
                      <span className="flex items-center gap-2">
                        <span className="num text-[13px] text-ink-soft">{money(d.paid_amount)} من {money(d.expected_amount)}</span>
                        <Chip tone={l.tone}>{l.t}</Chip>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          <section>
            <h3 className="mb-2 text-sm font-semibold">الدفعات</h3>
            {!data?.donations.length ? <Empty title="لسه مادفعش حاجة" /> : (
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {data.donations.map((d) => (
                  <li key={d.id} className={clsx('flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5', d.cancelled_reason && 'bg-paper/70')}>
                    <div className="min-w-0">
                      <div className={clsx('font-medium', d.cancelled_reason && 'text-ink-faint line-through')}>
                        <span className="num">{money(d.amount)}</span> · {allocText(d.amount, d.allocations)}
                      </div>
                      <div className="text-xs text-ink-faint">
                        {new Date(d.received_at).toLocaleDateString('ar-EG')} · {METHOD[d.method]} · إيصال <bdi dir="ltr" className="num">#{d.receipt_no}</bdi>
                        {d.cancelled_reason && <span className="text-bad"> · ملغي: {d.cancelled_reason}</span>}
                      </div>
                    </div>
                    {!d.cancelled_reason && (
                      <Button kind="ghost" size="sm" onClick={() => onReceipt(d.id)}><ReceiptIcon className="h-4 w-4" /> إيصال</Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  )
}

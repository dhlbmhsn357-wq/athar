import clsx from 'clsx'
import { ArrowDownToLine, ArrowUpFromLine, HandCoins, Package, Pencil, Plus, Receipt as ReceiptIcon, Search, Undo2, Wallet, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { DeleteButton, DeleteRecord } from '../components/DeleteRecord'
import { CollectModal, ExpenseModal } from '../components/MoneyModals'
import ReceiptModal from '../components/ReceiptModal'
import {
  Button, Chip, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Panel, Tabs,
} from '../components/ui'
import { repo } from '../lib/db'
import { date, money } from '../lib/labels'
import { arNorm, digitsOnly, decimalOnly } from '../lib/arabic'
import { monthOptions, thisMonth, today } from '../lib/period'
import { hasRole } from '../lib/permissions'
import { useApp } from '../lib/store'
import { useAction, useAsync } from '../lib/useAsync'
import { periodLabel } from '../lib/whatsapp'
import type { Family, ItemInput, StockMove, StoreItem } from '../lib/types'

/** تصنيفات جاهزة تسهّل الكتابة — وتقدر تكتب أي تصنيف تاني */
const SUGGESTED = [
  'أجهزة كهربائية', 'أدوات منزلية', 'أثاث', 'مواد غذائية',
  'ملابس', 'أدوية ومستلزمات طبية', 'مستلزمات مدرسية', 'أخرى',
]

type Tab = 'stock' | 'moves' | 'money'
const qtyText = (n: number) => n.toLocaleString('ar-EG', { maximumFractionDigits: 2 })

export default function Store() {
  const user = useApp((s) => s.user)!
  const [tab, setTab] = useState<Tab>('stock')
  const canEdit = hasRole(user, 'admin', 'treasurer', 'distributor')
  const canSeeMoney = hasRole(user, 'admin', 'treasurer', 'auditor')

  return (
    <div>
      <PageHeader tour="page-store" title="المخزن والموارد" sub="الحاجات العينية في المخزن، والفلوس في الصناديق" />
      <Tabs<Tab> value={tab} onChange={setTab}
        tabs={[
          { id: 'stock', label: 'المخزن' },
          { id: 'moves', label: 'سجل الحركة' },
          ...(canSeeMoney ? [{ id: 'money' as Tab, label: 'الفلوس' }] : []),
        ]} />
      {tab === 'stock' && <StockTab canEdit={canEdit} />}
      {tab === 'moves' && <MovesTab />}
      {tab === 'money' && <MoneyTab />}
    </div>
  )
}

// ---------- المخزن ----------
function StockTab({ canEdit }: { canEdit: boolean }) {
  const user = useApp((s) => s.user)!
  const { data, loading, error, reload } = useAsync(() => repo.listStock(), [])
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [editing, setEditing] = useState<StoreItem | 'new' | null>(null)
  const [moving, setMoving] = useState<{ item: StoreItem; dir: 'in' | 'out' } | null>(null)
  const [log, setLog] = useState<StoreItem | null>(null)
  const [deleting, setDeleting] = useState<StoreItem | null>(null)
  const isAdmin = hasRole(user, 'admin')

  const cats = useMemo(
    () => [...new Set((data ?? []).map((i) => i.category).filter(Boolean) as string[])].sort(),
    [data])

  const rows = useMemo(() => {
    const needle = arNorm(q)
    return (data ?? [])
      .filter((i) => !cat || i.category === cat)
      .filter((i) => !needle || arNorm(i.name).includes(needle) || arNorm(i.category ?? '').includes(needle))
  }, [data, q, cat])

  const totalValue = rows.reduce((t, i) => t + Math.max(0, i.qty) * i.est_value, 0)

  return (
    <div>
      <div className="mb-5 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input className="field pr-10" placeholder="ابحث باسم الصنف أو تصنيفه"
            value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="field w-auto min-w-[9rem]" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="التصنيف">
          <option value="">كل التصنيفات</option>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        {canEdit && (
          <Button kind="primary" onClick={() => setEditing('new')}><Plus className="h-4 w-4" /> صنف جديد</Button>
        )}
      </div>

      <p className="mb-4 rounded-lg border border-line bg-white px-4 py-3 text-[13px] text-ink-soft">
        المخزن للحاجات <b className="text-ink">العينية</b> بس (أجهزة، كراتين، ملابس…). الفلوس مش صنف هنا —
        بتتسجّل من «المتبرعين» أو من تبويب «الفلوس» وبتدخل الصندوق على طول.
      </p>

      {error && <ErrorBox text={error} retry={reload} />}
      {loading && !data && <Loading />}

      {data?.length === 0 && (
        <div className="card">
          <Empty title="المخزن فاضي" icon={<Package className="h-5 w-5" />}>
            ضيف الأصناف اللي بتوصلكم — ثلاجة، غسالة، كراتين، ملابس — وبعدين سجّل كل استلام وصرف.
          </Empty>
        </div>
      )}

      {!!rows.length && (
        <>
          <ul className="card divide-y divide-line overflow-hidden">
            {rows.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
                <div className="min-w-0 flex-1 basis-44">
                  <button className="text-right font-semibold hover:text-brand" onClick={() => setLog(i)}>{i.name}</button>
                  <div className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-ink-faint">
                    {i.category && <span>{i.category}</span>}
                    {i.est_value > 0 && <span>القيمة التقديرية {money(i.est_value)}</span>}
                    {i.last_move && <span>آخر حركة {date(i.last_move)}</span>}
                  </div>
                </div>

                <div className="min-w-[7rem]">
                  <Chip tone={i.qty > 0 ? 'ok' : 'neutral'}>{qtyText(i.qty)} {i.unit}</Chip>
                </div>

                <button className="num min-w-[6rem] text-right text-[13px] text-ink-soft hover:text-brand" onClick={() => setLog(i)}>
                  دخل {qtyText(i.in_qty)} · خرج {qtyText(i.out_qty)}
                </button>

                <div className="flex flex-wrap gap-1">
                  {canEdit && (
                    <>
                      <Button kind="primary" size="sm" onClick={() => setMoving({ item: i, dir: 'in' })}>
                        <ArrowDownToLine className="h-4 w-4" /> استلام
                      </Button>
                      <Button size="sm" disabled={i.qty <= 0} onClick={() => setMoving({ item: i, dir: 'out' })}>
                        <ArrowUpFromLine className="h-4 w-4" /> صرف
                      </Button>
                      <Button kind="ghost" size="sm" aria-label="تعديل" onClick={() => setEditing(i)}><Pencil className="h-3.5 w-3.5" /></Button>
                    </>
                  )}
                  {isAdmin && <DeleteButton onClick={() => setDeleting(i)} label="" />}
                </div>
              </li>
            ))}
          </ul>
          {totalValue > 0 && (
            <p className="mt-3 text-[13px] text-ink-soft">
              القيمة التقديرية للمعروض: <span className="num font-semibold text-ink">{money(totalValue)}</span>
            </p>
          )}
        </>
      )}

      {editing && (
        <ItemModal item={editing === 'new' ? null : editing} cats={cats}
          onClose={() => setEditing(null)} onDone={reload} />
      )}
      {moving && (
        <MoveModal item={moving.item} dir={moving.dir}
          onClose={() => setMoving(null)} onDone={reload} />
      )}
      {log && <ItemLogModal item={log} onClose={() => setLog(null)} onDone={reload} />}
      {deleting && (
        <DeleteRecord entity="item" id={deleting.id} name={deleting.name}
          onClose={() => setDeleting(null)} onDone={reload} />
      )}
    </div>
  )
}

function ItemModal({ item, cats, onClose, onDone }: {
  item: StoreItem | null
  cats: string[]
  onClose: () => void
  onDone: () => void
}) {
  const { busy, act } = useAction()
  const [f, setF] = useState<ItemInput>({
    id: item?.id, name: item?.name ?? '', unit: item?.unit ?? 'قطعة',
    category: item?.category ?? '', est_value: item?.est_value ?? 0,
  })
  const up = (p: Partial<ItemInput>) => setF((x) => ({ ...x, ...p }))
  const options = [...new Set([...cats, ...SUGGESTED])]

  const save = () => act(async () => {
    await repo.saveItem(f)
    onClose(); onDone()
  }, item ? 'اتعدّل الصنف' : 'اتضاف الصنف')

  return (
    <Modal open onClose={onClose} title={item ? 'تعديل صنف' : 'صنف جديد'}
      footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ</Button>
        <Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="اسم الصنف" hint="زي: ثلاجة · غسالة · كرتونة مواد غذائية">
          <input className="field" autoFocus value={f.name} onChange={(e) => up({ name: e.target.value })} />
        </Field>
        <Field label="الوحدة" hint="قطعة · كرتونة · كيلو · شنطة">
          <input className="field" value={f.unit} onChange={(e) => up({ unit: e.target.value })} />
        </Field>
        <Field label="التصنيف" hint="اختار من القايمة أو اكتب تصنيف جديد">
          <input className="field" list="store-cats" value={f.category ?? ''}
            onChange={(e) => up({ category: e.target.value })} />
          <datalist id="store-cats">{options.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="القيمة التقديرية للوحدة (ج.م)" hint="بتستخدم في تقدير قيمة المخزن">
          <input className="field num" inputMode="numeric" value={f.est_value || ''}
            onChange={(e) => up({ est_value: Number(digitsOnly(e.target.value)) || 0 })} />
        </Field>
      </div>
    </Modal>
  )
}

/** اختيار أسرة بالبحث — بالاسم أو الكود أو الرقم */
function FamilyPicker({ value, onChange }: { value: Family | null; onChange: (f: Family | null) => void }) {
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(t) }, [q])
  const res = useAsync(() => repo.listFamilies({ q: debounced, pageSize: 8, sort: 'name' }).then((r) => r.rows), [debounced])

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-brand bg-brand-tint px-3.5 py-2.5 text-sm">
        <span className="min-w-0 truncate font-medium">{value.head_name} <bdi dir="ltr" className="num text-xs text-ink-soft">{value.code}</bdi></span>
        <button type="button" className="rounded-full p-1 text-ink-soft hover:bg-white" aria-label="تغيير" onClick={() => onChange(null)}><X className="h-4 w-4" /></button>
      </div>
    )
  }
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
        <input className="field pr-10" placeholder="اسم رب الأسرة أو الكود أو الرقم القومي" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <ul className="mt-1.5 max-h-48 divide-y divide-line overflow-y-auto rounded-lg border border-line text-sm">
        {res.loading && !res.data ? <li className="px-3.5 py-2.5 text-ink-faint">بيدوّر…</li>
          : !res.data?.length ? <li className="px-3.5 py-2.5 text-ink-faint">مفيش أسر مطابقة</li>
          : res.data.map((f) => (
            <li key={f.id}>
              <button type="button" onClick={() => onChange(f)} className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-right hover:bg-mist">
                <span className="min-w-0 truncate">{f.head_name}</span>
                <bdi dir="ltr" className="num shrink-0 text-xs text-ink-faint">{f.code}</bdi>
              </button>
            </li>
          ))}
      </ul>
    </div>
  )
}

function MoveModal({ item, dir, onClose, onDone }: {
  item: StoreItem
  dir: 'in' | 'out'
  onClose: () => void
  onDone: () => void
}) {
  const { busy, act } = useAction()
  const donors = useAsync(() => (dir === 'in' ? repo.listDonors(thisMonth()) : Promise.resolve([])), [dir])

  const [qty, setQty] = useState(1)
  const [donorId, setDonorId] = useState('')
  const [source, setSource] = useState('')
  const [to, setTo] = useState<'family' | 'other'>('family')
  const [family, setFamily] = useState<Family | null>(null)
  const [recipient, setRecipient] = useState('')
  const [value, setValue] = useState<number | null>(null)
  const [on, setOn] = useState(today())
  const [note, setNote] = useState('')
  const est = Math.round(item.est_value * qty * 100) / 100

  const save = () => act(async () => {
    if (!(qty > 0)) throw new Error('الكمية لازم تكون أكبر من صفر')
    if (dir === 'in') {
      if (!donorId && !source.trim()) throw new Error('اكتب مين تبرع بيها — متبرع مسجّل أو اسم')
      await repo.stockIn({ item_id: item.id, qty, donor_id: donorId || null, source: source.trim() || null, note, value: value ?? null, on })
    } else {
      if (to === 'family' && !family) throw new Error('اختار الأسرة اللي استلمت')
      if (to === 'other' && !recipient.trim()) throw new Error('اكتب الصرف راح لمين')
      await repo.stockOut({
        item_id: item.id, qty, note, on,
        family_id: to === 'family' ? family!.id : null,
        recipient: to === 'other' ? recipient.trim() : null,
      })
    }
    onClose(); onDone()
  }, dir === 'in' ? 'اتسجّل الاستلام' : 'اتسجّل الصرف')

  return (
    <Modal open onClose={onClose}
      title={dir === 'in' ? 'استلام تبرع عيني' : 'صرف من المخزن'} sub={item.name}
      footer={<><Button kind="primary" busy={busy} onClick={save}>تسجيل</Button>
        <Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={`الكمية (${item.unit})`}
            hint={dir === 'out' ? `المتاح دلوقتي ${qtyText(item.qty)} ${item.unit}` : undefined}>
            <input type="number" min={0} step="any" className="field num" value={qty || ''}
              onChange={(e) => setQty(Math.max(0, Number(e.target.value) || 0))} />
          </Field>
          <Field label={dir === 'in' ? 'اتستلمت يوم' : 'اتصرفت يوم'}>
            <input type="date" className="field" max={today()} value={on} onChange={(e) => setOn(e.target.value)} />
          </Field>
        </div>

        {dir === 'in' ? (
          <>
            <Field label="متبرع مسجّل" hint="سيبه فاضي لو اللي تبرع مش متسجّل عندنا">
              <select className="field" value={donorId} onChange={(e) => { setDonorId(e.target.value); if (e.target.value) setSource('') }}>
                <option value="">— مش متبرع مسجّل —</option>
                {(donors.data ?? []).map((d) => <option key={d.donor.id} value={d.donor.id}>{d.donor.name}</option>)}
              </select>
            </Field>
            {!donorId && (
              <Field label="اسم اللي تبرع" hint="اسم أو وصف يعرّفه، مثلًا: أبو أحمد من الحي الشرقي">
                <input className="field" value={source} onChange={(e) => setSource(e.target.value)} />
              </Field>
            )}
            <Field label="القيمة التقديرية للكمية دي (ج.م)" hint={item.est_value > 0 ? `من سعر الصنف: ${money(est)}` : 'اختياري'}>
              <input className="field num" inputMode="numeric" placeholder={est ? String(est) : ''} value={value ?? ''}
                onChange={(e) => setValue(e.target.value.trim() ? Number(decimalOnly(e.target.value)) || 0 : null)} />
            </Field>
          </>
        ) : (
          <>
            <div>
              <div className="label">راحت لمين؟</div>
              <div className="grid grid-cols-2 gap-2">
                {([['family', 'أسرة مسجّلة'], ['other', 'جهة أو شخص']] as const).map(([v, t]) => (
                  <button key={v} type="button" onClick={() => setTo(v)}
                    className={clsx('rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors',
                      to === v ? 'border-brand bg-brand-tint text-brand' : 'border-line hover:border-line-strong')}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
            {to === 'family'
              ? <FamilyPicker value={family} onChange={setFamily} />
              : (
                <Field label="اسم الجهة أو الشخص" hint="مثلًا: مسجد النور · مستشفى الحميات · استخدام داخلي للجمعية">
                  <input className="field" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
                </Field>
              )}
          </>
        )}

        <Field label={dir === 'out' ? 'الغرض / ملاحظة' : 'ملاحظة'}>
          <input className="field" placeholder={dir === 'out' ? 'مثلًا: شنطة رمضان · بديل لثلاجة عطلانة' : ''}
            value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

/** سطر حركة: جه منين أو راح لمين، ومين سجّلها وإمتى */
function MoveLine({ m, showItem, onCancel }: { m: StockMove; showItem?: boolean; onCancel?: (m: StockMove) => void }) {
  const party = m.direction === 'in'
    ? <>من {m.donor_name ?? m.source_name ?? '—'}</>
    : m.family_id
      ? <>لـ <Link to={`/families/${m.family_id}`} className="font-medium text-brand hover:underline">{m.family_name ?? 'أسرة'}</Link>
          {m.family_code && <bdi dir="ltr" className="num mr-1 text-[11px] text-ink-faint">{m.family_code}</bdi>}</>
      : <>لـ {m.recipient_name ?? '—'}</>
  return (
    <li className={clsx('flex flex-wrap items-center justify-between gap-2 py-2.5', m.cancelled && 'opacity-60')}>
      <div className="min-w-0">
        <div className={clsx('text-sm', m.cancelled && 'line-through')}>
          <span className={m.direction === 'in' ? 'font-medium text-ok' : 'font-medium text-ink'}>
            {m.direction === 'in' ? 'استلام' : 'صرف'} {qtyText(m.qty)} {m.unit}
          </span>
          {showItem && <span className="font-medium"> {m.item_name}</span>}
          <span className="text-ink-soft"> · {party}</span>
        </div>
        <div className="text-xs text-ink-faint">
          {date(m.moved_on)} · سجّلها {m.created_by_name ?? '—'}
          {m.est_value > 0 && <> · قيمتها {money(m.est_value)}</>}
          {m.note ? ` — ${m.note}` : ''}
          {m.cancelled && <span className="text-bad"> · ملغية</span>}
        </div>
      </div>
      {onCancel && !m.cancelled && <Button kind="ghost" size="sm" onClick={() => onCancel(m)}>إلغاء</Button>}
    </li>
  )
}

function CancelMove({ move, onClose, onDone }: { move: StockMove; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [why, setWhy] = useState('')
  const cancel = () => act(async () => {
    if (!why.trim()) throw new Error('اكتب سبب الإلغاء')
    await repo.cancelStockMove(move.id, why.trim())
    onClose(); onDone()
  }, 'اتلغت الحركة')
  return (
    <Modal open onClose={onClose} title="إلغاء حركة" sub={`${move.direction === 'in' ? 'استلام' : 'صرف'} ${qtyText(move.qty)} ${move.unit} ${move.item_name}`}
      footer={<><Button kind="danger" busy={busy} onClick={cancel}>إلغاء الحركة</Button>
        <Button kind="ghost" onClick={onClose}>رجوع</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-ink-soft">الحركة مش بتتمسح — بتفضل في السجل متعلّمة ملغية بالسبب، والرصيد بيرجع.</p>
        <Field label="سبب الإلغاء" hint="مثلًا: اتسجّلت مرتين، أو الكمية غلط">
          <input className="field" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

function ItemLogModal({ item, onClose, onDone }: { item: StoreItem; onClose: () => void; onDone: () => void }) {
  const user = useApp((s) => s.user)!
  const { data, loading, reload } = useAsync(() => repo.stockMoves({ item_id: item.id }), [item.id])
  const canCancel = hasRole(user, 'admin', 'treasurer')
  const [cancelling, setCancelling] = useState<StockMove | null>(null)

  return (
    <Modal open onClose={onClose} title={`حركة ${item.name}`} wide
      sub={`الرصيد ${qtyText(item.qty)} ${item.unit} · دخل ${qtyText(item.in_qty)} · خرج ${qtyText(item.out_qty)}`}>
      {loading && !data ? <Loading rows={3} />
        : !data?.length ? <Empty title="مفيش حركة لسه" />
        : (
          <ul className="divide-y divide-line">
            {data.map((m) => <MoveLine key={m.id} m={m} onCancel={canCancel ? setCancelling : undefined} />)}
          </ul>
        )}
      {cancelling && <CancelMove move={cancelling} onClose={() => setCancelling(null)} onDone={() => { reload(); onDone() }} />}
    </Modal>
  )
}

// ---------- سجل الحركة لكل الأصناف ----------
function MovesTab() {
  const user = useApp((s) => s.user)!
  const [period, setPeriod] = useState(thisMonth())
  const [dir, setDir] = useState<'' | 'in' | 'out'>('')
  const [q, setQ] = useState('')
  const { data, loading, error, reload } = useAsync(() => repo.stockMoves({ period }), [period])
  const canCancel = hasRole(user, 'admin', 'treasurer')
  const [cancelling, setCancelling] = useState<StockMove | null>(null)

  const rows = useMemo(() => {
    const needle = arNorm(q)
    return (data ?? [])
      .filter((m) => !dir || m.direction === dir)
      .filter((m) => !needle || [m.item_name, m.category, m.family_name, m.recipient_name, m.donor_name, m.source_name, m.note]
        .some((x) => x && arNorm(x).includes(needle)))
  }, [data, dir, q])
  const live = rows.filter((m) => !m.cancelled)

  return (
    <div>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input className="field pr-10" placeholder="صنف، أسرة، جهة، متبرع…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="field w-auto" value={dir} onChange={(e) => setDir(e.target.value as typeof dir)} aria-label="النوع">
          <option value="">استلام وصرف</option>
          <option value="in">الاستلام بس</option>
          <option value="out">الصرف بس</option>
        </select>
        <select className="field w-auto min-w-[9rem]" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="الشهر">
          {monthOptions(period, 36, 0).map((m) => <option key={m} value={m}>{periodLabel(m)}</option>)}
        </select>
      </div>

      {error && <ErrorBox text={error} retry={reload} />}
      {loading && !data && <Loading />}
      {data && !rows.length && (
        <div className="card"><Empty title="مفيش حركة" icon={<Package className="h-5 w-5" />}>
          مفيش استلام ولا صرف متسجّل {q || dir ? 'مطابق للبحث ' : ''}في {periodLabel(period)}.
        </Empty></div>
      )}
      {!!rows.length && (
        <Panel pad={false}
          title={`${periodLabel(period)}`}
          actions={<span className="num text-[13px] text-ink-soft">
            {live.filter((m) => m.direction === 'in').length.toLocaleString('ar-EG')} استلام ·
            {' '}{live.filter((m) => m.direction === 'out').length.toLocaleString('ar-EG')} صرف
          </span>}>
          <ul className="divide-y divide-line px-5">
            {rows.map((m) => <MoveLine key={m.id} m={m} showItem onCancel={canCancel ? setCancelling : undefined} />)}
          </ul>
        </Panel>
      )}
      {cancelling && <CancelMove move={cancelling} onClose={() => setCancelling(null)} onDone={reload} />}
    </div>
  )
}

// ---------- الفلوس ----------
function MoneyTab() {
  const user = useApp((s) => s.user)!
  const canWrite = hasRole(user, 'admin', 'treasurer')
  const [period, setPeriod] = useState(thisMonth())
  const [version, setVersion] = useState(0)
  const reload = () => setVersion((v) => v + 1)
  const res = useAsync(() => repo.resources(), [version])
  const moves = useAsync(() => repo.moneyMoves(period), [period, version])
  const donors = useAsync(() => (canWrite ? repo.listDonors(thisMonth()) : Promise.resolve([])), [canWrite])
  const [collecting, setCollecting] = useState(false)
  const [spending, setSpending] = useState(false)
  const [receipt, setReceipt] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<string | null>(null)

  if (res.loading && !res.data) return <Loading rows={4} />
  if (res.error) return <ErrorBox text={res.error} retry={res.reload} />
  const r = res.data!

  return (
    <div className="space-y-6">
      {canWrite && (
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" onClick={() => setCollecting(true)}><HandCoins className="h-4 w-4" /> استلام فلوس</Button>
          <Button onClick={() => setSpending(true)}><Wallet className="h-4 w-4" /> تسجيل مصروف</Button>
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'الرصيد في الصناديق', value: money(r.cash_total), tone: r.cash_total < 0 ? 'text-bad' : 'text-ok' },
            { label: 'إجمالي اللي دخل', value: money(r.donated_total), tone: 'text-ink' },
            { label: 'إجمالي اللي خرج', value: money(r.spent_total), tone: 'text-ink' },
            { label: 'قيمة المخزن التقديرية', value: money(r.stock_value), tone: 'text-gold-ink' },
          ].map((t, i) => (
            <div key={t.label} className={clsx('px-5 py-4', i < 2 && 'border-b border-line lg:border-b-0', i % 2 === 0 && 'border-l border-line', i === 1 && 'lg:border-l')}>
              <div className={`num text-xl font-semibold ${t.tone}`}>{t.value}</div>
              <div className="mt-1 text-[13px] text-ink-soft">{t.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid items-start gap-6 md:grid-cols-2">
        <Panel title="الفلوس جت منين" pad={false}>
          <ul className="divide-y divide-line text-sm">
            {[
              { t: 'تبرعات منتظمة', d: 'اللي اتحسب عن شهور تعهدات', v: r.regular_total },
              { t: 'تبرعات لمرة واحدة وزيادة', d: 'من غير تعهد، أو فوق المطلوب', v: r.one_off_total - r.outside_total },
              { t: 'من ناس مش متسجّلين', d: 'فاعل خير أو جهة بالاسم', v: r.outside_total },
            ].map((x) => (
              <li key={x.t} className="flex items-center justify-between gap-3 px-5 py-3">
                <span><span className="font-medium">{x.t}</span><span className="block text-xs text-ink-faint">{x.d}</span></span>
                <span className="num font-semibold">{money(x.v)}</span>
              </li>
            ))}
            <li className="flex items-center justify-between px-5 py-3 text-ink-soft">
              <span>المتبرعين</span>
              <span className="num">{r.donors_total.toLocaleString('ar-EG')} — منهم {r.regular_donors.toLocaleString('ar-EG')} منتظم</span>
            </li>
          </ul>
        </Panel>

        <Panel title="راحت فين" pad={false}>
          <ul className="divide-y divide-line text-sm">
            <li className="flex items-center justify-between gap-3 px-5 py-3">
              <span><span className="font-medium">مساعدات للأسر</span><span className="block text-xs text-ink-faint">من شاشة المساعدات</span></span>
              <span className="num font-semibold">{money(r.aid_total)}</span>
            </li>
            <li className="flex items-center justify-between gap-3 px-5 py-3">
              <span><span className="font-medium">مصروفات عامة</span><span className="block text-xs text-ink-faint">شراء، نقل، إيجار…</span></span>
              <span className="num font-semibold">{money(r.expenses_total)}</span>
            </li>
          </ul>
          <div className="border-t border-line px-5 pb-1 pt-3 text-xs font-medium text-ink-soft">الصناديق</div>
          {!r.funds.length ? <Empty title="مفيش صناديق" /> : (
            <ul className="divide-y divide-line text-sm">
              {r.funds.map((f) => (
                <li key={f.id} className="flex items-center justify-between px-5 py-2.5">
                  <span>{f.name}</span>
                  <span className={clsx('num font-semibold', f.balance < 0 && 'text-bad')}>{money(f.balance)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel pad={false}
        title={<span className="flex items-center gap-2">حركة الفلوس
          <select className="field h-8 w-auto py-0 text-[13px]" value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="الشهر">
            {monthOptions(period, 36, 0).map((m) => <option key={m} value={m}>{periodLabel(m)}</option>)}
          </select></span>}
        actions={moves.data && (
          <span className="num text-[13px]">
            <span className="text-ok">+{money(moves.data.in_total)}</span>
            <span className="mx-1.5 text-ink-faint">·</span>
            <span className="text-bad">−{money(moves.data.out_total)}</span>
          </span>
        )}>
        {moves.loading && !moves.data ? <div className="p-5"><Loading rows={3} /></div>
          : !moves.data?.rows.length ? <Empty title="مفيش حركة فلوس في الشهر ده" />
          : (
            <ul className="divide-y divide-line text-sm">
              {moves.data.rows.map((m) => (
                <li key={`${m.dir}-${m.id}`} className={clsx('flex flex-wrap items-center justify-between gap-2 px-5 py-3', m.cancelled_reason && 'opacity-60')}>
                  <div className="min-w-0">
                    <div className={clsx(m.cancelled_reason && 'line-through')}>
                      <span className="font-medium">{m.dir === 'in' ? 'من ' : 'لـ '}
                        {m.family_id ? <Link to={`/families/${m.family_id}`} className="text-brand hover:underline">{m.party}</Link> : m.party}
                      </span>
                      <span className="text-ink-soft"> · {m.detail.replace(/\d{4}-\d{2}/, (p) => periodLabel(p))}</span>
                    </div>
                    <div className="text-xs text-ink-faint">
                      {new Date(m.at_ts).toLocaleDateString('ar-EG')}
                      {m.fund_name && <> · {m.fund_name}</>}
                      {m.receipt_no && <> · إيصال <bdi dir="ltr" className="num">#{m.receipt_no}</bdi></>}
                      {m.note && <> · {m.note}</>}
                      {m.cancelled_reason && <span className="text-bad"> · ملغي: {m.cancelled_reason}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className={clsx('num font-semibold', m.dir === 'in' ? 'text-ok' : 'text-bad')}>
                      {m.dir === 'in' ? '+' : '−'}{money(m.amount)}
                    </span>
                    {m.dir === 'in' && !m.cancelled_reason && (
                      <Button kind="ghost" size="sm" aria-label="الإيصال" onClick={() => setReceipt(m.id)}><ReceiptIcon className="h-4 w-4" /></Button>
                    )}
                    {canWrite && m.kind === 'expense' && !m.cancelled_reason && (
                      <Button kind="ghost" size="sm" aria-label="إلغاء المصروف" onClick={() => setCancelling(m.id)}><Undo2 className="h-4 w-4" /></Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
      </Panel>

      <p className="text-[13px] text-ink-faint">
        الأرقام دي بتتحسب لوحدها من الإيصالات والصرف: التبرعات بتدخل من «المتبرعين» أو «استلام فلوس»،
        والمساعدات بتخرج من «المساعدات»، والمصروفات من هنا. مفيش رقم بيتكتب باليد، وأي حاجة اتلغت بتفضل
        ظاهرة متعلّمة.
      </p>

      {collecting && (
        <CollectModal row={null} donors={donors.data ?? []}
          onClose={() => setCollecting(false)} onDone={(id) => { reload(); setReceipt(id) }} />
      )}
      {spending && <ExpenseModal funds={r.funds} onClose={() => setSpending(false)} onDone={reload} />}
      {receipt && <ReceiptModal donationId={receipt} onClose={() => setReceipt(null)} />}
      {cancelling && <CancelExpense id={cancelling} onClose={() => setCancelling(null)} onDone={reload} />}
    </div>
  )
}

function CancelExpense({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const { busy, act } = useAction()
  const [why, setWhy] = useState('')
  const cancel = () => act(async () => {
    await repo.cancelExpense(id, why.trim())
    onClose(); onDone()
  }, 'اتلغى المصروف')
  return (
    <Modal open onClose={onClose} title="إلغاء مصروف"
      footer={<><Button kind="danger" busy={busy} onClick={cancel}>إلغاء المصروف</Button>
        <Button kind="ghost" onClick={onClose}>رجوع</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-ink-soft">المصروف بيفضل في السجل متعلّم ملغي، والفلوس بترجع للصندوق.</p>
        <Field label="سبب الإلغاء"><input className="field" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

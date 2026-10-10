import { ArrowDownToLine, ArrowUpFromLine, Package, Pencil, Plus, Search, Wallet } from 'lucide-react'
import { useMemo, useState } from 'react'
import { DeleteButton, DeleteRecord } from '../components/DeleteRecord'
import {
  Button, Chip, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Panel, Tabs,
} from '../components/ui'
import { repo } from '../lib/db'
import { date, money } from '../lib/labels'
import { arNorm } from '../lib/arabic'
import { hasRole } from '../lib/permissions'
import { useApp, userName } from '../lib/store'
import { useAction, useAsync } from '../lib/useAsync'
import type { ItemInput, StoreItem } from '../lib/types'

/** تصنيفات جاهزة تسهّل الكتابة — وتقدر تكتب أي تصنيف تاني */
const SUGGESTED = [
  'أجهزة كهربائية', 'أدوات منزلية', 'أثاث', 'مواد غذائية',
  'ملابس', 'أدوية ومستلزمات طبية', 'مستلزمات مدرسية', 'أخرى',
]

type Tab = 'stock' | 'money'

export default function Store() {
  const user = useApp((s) => s.user)!
  const [tab, setTab] = useState<Tab>('stock')
  const canEdit = hasRole(user, 'admin', 'treasurer', 'distributor')
  const canSeeMoney = hasRole(user, 'admin', 'treasurer', 'auditor')

  return (
    <div>
      <PageHeader tour="page-store" title="المخزن والموارد" sub="اللي عندنا دلوقتي: عيني وفلوس" />
      <Tabs<Tab> value={tab} onChange={setTab}
        tabs={[{ id: 'stock', label: 'المخزن' }, ...(canSeeMoney ? [{ id: 'money' as Tab, label: 'الموارد' }] : [])]} />
      {tab === 'stock' ? <StockTab canEdit={canEdit} /> : <MoneyTab />}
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
                    {i.est_value > 0 && <span>قيمة التقديرية {money(i.est_value)}</span>}
                    {i.last_move && <span>آخر حركة {date(i.last_move)}</span>}
                  </div>
                </div>

                <div className="min-w-[7rem]">
                  <Chip tone={i.qty > 0 ? 'ok' : 'neutral'}>
                    {i.qty.toLocaleString('ar-EG')} {i.unit}
                  </Chip>
                </div>

                <div className="num min-w-[6rem] text-[13px] text-ink-soft">
                  دخل {i.in_qty.toLocaleString('ar-EG')} · خرج {i.out_qty.toLocaleString('ar-EG')}
                </div>

                {canEdit && (
                  <div className="flex flex-wrap gap-1">
                    <Button kind="primary" size="sm" onClick={() => setMoving({ item: i, dir: 'in' })}>
                      <ArrowDownToLine className="h-4 w-4" /> استلام
                    </Button>
                    <Button size="sm" disabled={i.qty <= 0} onClick={() => setMoving({ item: i, dir: 'out' })}>
                      <ArrowUpFromLine className="h-4 w-4" /> صرف
                    </Button>
                    <Button kind="ghost" size="sm" onClick={() => setEditing(i)}><Pencil className="h-3.5 w-3.5" /></Button>
                    {isAdmin && <DeleteButton onClick={() => setDeleting(i)} label="" />}
                  </div>
                )}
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
      {log && <MovesModal item={log} onClose={() => setLog(null)} onDone={reload} />}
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
            onChange={(e) => up({ est_value: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
        </Field>
      </div>
    </Modal>
  )
}

function MoveModal({ item, dir, onClose, onDone }: {
  item: StoreItem
  dir: 'in' | 'out'
  onClose: () => void
  onDone: () => void
}) {
  const { busy, act } = useAction()
  const donors = useAsync(() => (dir === 'in' ? repo.listDonors(new Date().toISOString().slice(0, 7)) : Promise.resolve([])), [dir])
  const fams = useAsync(() => (dir === 'out'
    ? repo.listFamilies({ status: 'approved', pageSize: 200 }).then((r) => r.rows)
    : Promise.resolve([])), [dir])

  const [qty, setQty] = useState(1)
  const [donorId, setDonorId] = useState('')
  const [source, setSource] = useState('')
  const [familyId, setFamilyId] = useState('')
  const [note, setNote] = useState('')

  const save = () => act(async () => {
    if (qty <= 0) throw new Error('الكمية لازم تكون أكبر من صفر')
    if (dir === 'in') {
      if (!donorId && !source.trim()) throw new Error('اكتب مين تبرع بيها — متبرع مسجّل أو اسم')
      await repo.stockIn({ item_id: item.id, qty, donor_id: donorId || null, source: source.trim() || null, note })
    } else {
      await repo.stockOut({ item_id: item.id, qty, family_id: familyId || null, note })
    }
    onClose(); onDone()
  }, dir === 'in' ? 'اتسجّل الاستلام' : 'اتسجّل الصرف')

  return (
    <Modal open onClose={onClose}
      title={dir === 'in' ? 'استلام تبرع عيني' : 'صرف من المخزن'} sub={item.name}
      footer={<><Button kind="primary" busy={busy} onClick={save}>تسجيل</Button>
        <Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-4">
        <Field label={`الكمية (${item.unit})`}
          hint={dir === 'out' ? `المتاح دلوقتي ${item.qty.toLocaleString('ar-EG')} ${item.unit}` : undefined}>
          <input type="number" min={1} className="field num" value={qty}
            onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))} />
        </Field>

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
          </>
        ) : (
          <Field label="راحت لمين؟" hint="سيبها فاضية لو صرف داخلي">
            <select className="field" value={familyId} onChange={(e) => setFamilyId(e.target.value)}>
              <option value="">— صرف داخلي —</option>
              {(fams.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.head_name} — {x.code}</option>)}
            </select>
          </Field>
        )}

        <Field label="ملاحظة"><input className="field" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

function MovesModal({ item, onClose, onDone }: { item: StoreItem; onClose: () => void; onDone: () => void }) {
  const user = useApp((s) => s.user)!
  const { data, loading, reload } = useAsync(() => repo.itemMoves(item.id), [item.id])
  const { busy, act } = useAction()
  const canCancel = hasRole(user, 'admin', 'treasurer')
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [why, setWhy] = useState('')

  const cancel = () => act(async () => {
    if (!why.trim()) throw new Error('اكتب سبب الإلغاء')
    await repo.cancelStockMove(cancelling!, why.trim())
    setCancelling(null); setWhy(''); reload(); onDone()
  }, 'اتلغت الحركة')

  return (
    <Modal open onClose={onClose} title={`حركة ${item.name}`} sub={`الرصيد ${item.qty.toLocaleString('ar-EG')} ${item.unit}`} wide>
      {loading && !data ? <Loading rows={3} />
        : !data?.length ? <Empty title="مفيش حركة لسه" />
        : (
          <ul className="divide-y divide-line text-sm">
            {data.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <span className={m.direction === 'in' ? 'font-medium text-ok' : 'font-medium text-ink'}>
                    {m.direction === 'in' ? 'استلام' : 'صرف'} {m.qty.toLocaleString('ar-EG')} {item.unit}
                  </span>
                  <div className="text-xs text-ink-faint">
                    {date(m.created_at)} · {userName(m.created_by)}
                    {m.source_name ? ` · من ${m.source_name}` : ''}
                    {m.note ? ` — ${m.note}` : ''}
                  </div>
                </div>
                {canCancel && <Button kind="ghost" size="sm" onClick={() => setCancelling(m.id)}>إلغاء</Button>}
              </li>
            ))}
          </ul>
        )}

      <Modal open={!!cancelling} onClose={() => setCancelling(null)} title="إلغاء حركة"
        footer={<><Button kind="danger" busy={busy} onClick={cancel}>إلغاء الحركة</Button>
          <Button kind="ghost" onClick={() => setCancelling(null)}>رجوع</Button></>}>
        <Field label="سبب الإلغاء" hint="مثلًا: اتسجّلت مرتين، أو الكمية غلط">
          <input className="field" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} />
        </Field>
      </Modal>
    </Modal>
  )
}

// ---------- الموارد ----------
function MoneyTab() {
  const { data, loading, error, reload } = useAsync(() => repo.resources(), [])
  if (loading && !data) return <Loading rows={4} />
  if (error) return <ErrorBox text={error} retry={reload} />
  const r = data!

  return (
    <div className="space-y-6">
      <div className="card overflow-hidden">
        <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
          {[
            { label: 'الرصيد النقدي', value: money(r.cash_total), tone: 'text-ok' },
            { label: 'إجمالي اللي اتبرعوا بيه', value: money(r.donated_total), tone: 'text-ink' },
            { label: 'اللي اتصرف على الحالات', value: money(r.spent_total), tone: 'text-ink' },
            { label: 'قيمة المخزن التقديرية', value: money(r.stock_value), tone: 'text-gold-ink' },
          ].map((t) => (
            <div key={t.label} className="px-5 py-4">
              <div className={`num text-xl font-semibold ${t.tone}`}>{t.value}</div>
              <div className="mt-1 text-[13px] text-ink-soft">{t.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid items-start gap-6 md:grid-cols-2">
        <Panel title="الفلوس جاية منين" pad={false}>
          <ul className="divide-y divide-line text-sm">
            <li className="flex items-center justify-between px-5 py-3">
              <span>
                <span className="font-medium">تبرعات منتظمة</span>
                <span className="block text-xs text-ink-faint">من متبرعين عندهم تعهد شهري</span>
              </span>
              <span className="num font-semibold">{money(r.regular_total)}</span>
            </li>
            <li className="flex items-center justify-between px-5 py-3">
              <span>
                <span className="font-medium">تبرعات لمرة واحدة</span>
                <span className="block text-xs text-ink-faint">مش مربوطة بتعهد</span>
              </span>
              <span className="num font-semibold">{money(r.one_off_total)}</span>
            </li>
            <li className="flex items-center justify-between px-5 py-3 text-ink-soft">
              <span>المتبرعين</span>
              <span className="num">
                {r.donors_total.toLocaleString('ar-EG')} — منهم {r.regular_donors.toLocaleString('ar-EG')} منتظم
              </span>
            </li>
          </ul>
        </Panel>

        <Panel title="الصناديق" pad={false}>
          {!r.funds.length ? (
            <Empty title="مفيش صناديق" icon={<Wallet className="h-5 w-5" />} />
          ) : (
            <ul className="divide-y divide-line text-sm">
              {r.funds.map((f) => (
                <li key={f.name} className="flex items-center justify-between px-5 py-3">
                  <span>{f.name}</span>
                  <span className={`num font-semibold ${Number(f.balance) < 0 ? 'text-bad' : ''}`}>
                    {money(Number(f.balance))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <p className="text-[13px] text-ink-faint">
        الأرقام دي بتتحسب لوحدها: التبرعات بتدخل من شاشة المتبرعين، والمساعدات بتخرج من
        شاشة المساعدات، والمخزن من التبويب اللي جنبه. مفيش رقم بيتكتب هنا باليد.
      </p>
    </div>
  )
}

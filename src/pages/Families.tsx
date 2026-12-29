import clsx from 'clsx'
import { ChevronDown, ChevronLeft, ChevronRight, Download, Plus, Search, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import DocsDownload from '../components/DocsDownload'
import { Avatar, Button, Check, Chip, Empty, ErrorBox, Loading, NeedGauge, PageHeader, StatusBadge } from '../components/ui'
import { isAidSort } from '../lib/aidSort'
import { repo } from '../lib/db'
import { EDU_KEYS, EDU_STAGES, type EduStage } from '../lib/education'
import { money, people, STATUS_LABEL, STATUS_ORDER } from '../lib/labels'
import { can } from '../lib/permissions'
import { areaName, useApp } from '../lib/store'
import type { Category, FamilyFilter, FamilyStatus } from '../lib/types'
import { useAsync } from '../lib/useAsync'

const PAGE = 25

export default function Families() {
  const { user, areas, categories } = useApp()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const filter: FamilyFilter = {
    q: sp.get('q') ?? '',
    area_id: sp.get('area') ?? '',
    // أكتر من تصنيف: cat=a,b
    category_ids: (sp.get('cat') ?? '').split(',').filter(Boolean),
    status: (sp.get('status') ?? '') as FamilyStatus | '',
    children: (['boys', 'girls'].includes(sp.get('kids') ?? '') ? sp.get('kids') : '') as FamilyFilter['children'],
    education: (EDU_KEYS.includes(sp.get('edu') as EduStage) ? sp.get('edu') : '') as FamilyFilter['education'],
    sort: (sp.get('sort') as FamilyFilter['sort']) ?? 'need',
    page: Number(sp.get('page') ?? 0),
    pageSize: PAGE,
  }
  const [q, setQ] = useState(filter.q ?? '')
  const set = (k: string, v: string) => {
    const n = new URLSearchParams(sp)
    if (v) n.set(k, v); else n.delete(k)
    if (k !== 'page') n.delete('page')
    setSp(n, { replace: true })
  }
  // البحث بعد ما يبطل كتابة
  useEffect(() => {
    const t = setTimeout(() => { if (q !== (sp.get('q') ?? '')) set('q', q) }, 300)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const { data, loading, error, reload } = useAsync(() => repo.listFamilies(filter), [sp.toString()])
  const aidSort = isAidSort(filter.sort)
  const aidText = (n?: number | null) => (n == null ? '—' : money(n))
  const catName = (id: string) => categories.find((c) => c.id === id)?.name
  const pages = data ? Math.ceil(data.total / PAGE) : 0
  const filtered = !!(filter.q || filter.area_id || filter.category_ids?.length || filter.status || filter.children || filter.education)

  // تحديد حالات لتنزيل مستنداتها — بيفضل محفوظ وانت بتقلّب الصفحات وتغيّر الفلتر
  const bulk = can.bulkDocuments(user)
  const [picked, setPicked] = useState<Map<string, string>>(new Map())
  const toggle = (id: string, name: string, on: boolean) => setPicked((m) => {
    const n = new Map(m)
    if (on) n.set(id, name); else n.delete(id)
    return n
  })
  const pageAll = !!data?.rows.length && data.rows.every((r) => picked.has(r.id))
  const togglePage = (on: boolean) => setPicked((m) => {
    const n = new Map(m)
    for (const r of data?.rows ?? []) { if (on) n.set(r.id, r.head_name); else n.delete(r.id) }
    return n
  })
  const [dl, setDl] = useState<null | 'picked' | 'filter'>(null)
  const filterText = [
    filter.q && `بحث «${filter.q}»`,
    filter.category_ids?.length && filter.category_ids.map(catName).filter(Boolean).join(' أو '),
    filter.status && STATUS_LABEL[filter.status],
    filter.children && (filter.children === 'boys' ? 'فيها أولاد' : 'فيها بنات'),
    filter.education && EDU_STAGES[filter.education],
    filter.area_id && areaName(filter.area_id),
  ].filter(Boolean).join(' · ')
  const dlLabel = dl === 'picked' ? `مستندات الحالات المحددة (${picked.size})`
    : filtered ? `مستندات ${filterText}` : 'مستندات كل الحالات'

  return (
    <div>
      <PageHeader
        tour="page-families"
        title="الحالات"
        sub={data ? `${data.total.toLocaleString('ar-EG')} حالة${filtered ? ' مطابقة للبحث' : ''}` : ' '}
        actions={<>
          {bulk && !!data?.total && (
            <Button onClick={() => setDl(picked.size ? 'picked' : 'filter')}>
              <Download className="h-4 w-4" />
              {picked.size ? `مستندات المحددين (${picked.size.toLocaleString('ar-EG')})`
                : filtered ? `مستندات النتائج (${data.total.toLocaleString('ar-EG')})` : 'مستندات الكل'}
            </Button>
          )}
          {can.createFamily(user) && (
            <Button kind="primary" onClick={() => nav('/families/new')}><Plus className="h-4 w-4" /> تسجيل حالة</Button>
          )}
        </>}
      />

      <div className="mb-4 grid gap-2 md:grid-cols-3 xl:grid-cols-[1fr_auto_auto_auto_auto_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input className="field pr-9" placeholder="اسم الأسرة أو الزوج أو أي ابن، كود، رقم قومي أو تليفون" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="field md:w-36" value={filter.status} onChange={(e) => set('status', e.target.value)} aria-label="الحالة">
          <option value="">كل الحالات</option>
          {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select className="field md:w-36" value={filter.children} onChange={(e) => set('kids', e.target.value)} aria-label="الأبناء">
          <option value="">كل الأسر</option>
          <option value="boys">فيها أولاد</option>
          <option value="girls">فيها بنات</option>
        </select>
        <select className="field md:w-36" value={filter.education} onChange={(e) => set('edu', e.target.value)} aria-label="المرحلة التعليمية">
          <option value="">كل المراحل</option>
          {EDU_KEYS.map((k) => <option key={k} value={k}>{EDU_STAGES[k]}</option>)}
        </select>
        <CategoryFilter categories={categories} value={filter.category_ids ?? []} onChange={(v) => set('cat', v.join(','))} />
        <select className="field md:w-36" value={filter.area_id} onChange={(e) => set('area', e.target.value)} aria-label="المنطقة">
          <option value="">كل المناطق</option>
          {areas.map((a) => <option key={a.id} value={a.id}>{a.parent_id ? `— ${a.name}` : a.name}</option>)}
        </select>
        <select className="field md:w-40" value={filter.sort} onChange={(e) => set('sort', e.target.value)} aria-label="الترتيب">
          <option value="need">الأشد احتياجًا أولًا</option>
          <option value="newest">الأحدث تسجيلًا</option>
          <option value="name">بالاسم</option>
          <option value="aid_high">المساعدة: من الأعلى للأدنى</option>
          <option value="aid_low">المساعدة: من الأدنى للأعلى</option>
        </select>
      </div>

      {bulk && picked.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand/25 bg-brand-tint px-4 py-2.5 text-sm">
          <span className="font-medium text-brand">محدد {picked.size.toLocaleString('ar-EG')} حالة</span>
          <div className="flex gap-1">
            <Button size="sm" kind="primary" onClick={() => setDl('picked')}><Download className="h-4 w-4" /> نزّل مستنداتهم</Button>
            <Button size="sm" kind="ghost" onClick={() => setPicked(new Map())}><X className="h-4 w-4" /> إلغاء التحديد</Button>
          </div>
        </div>
      )}

      {error && <ErrorBox text={error} retry={reload} />}
      {loading && !data && <Loading />}
      {data && data.rows.length === 0 && (
        <div className="card">
          <Empty
            title={filtered ? 'مفيش حالات مطابقة' : 'لسه مفيش حالات'}
            action={filtered
              ? <Button onClick={() => { setQ(''); setSp(new URLSearchParams(), { replace: true }) }}>امسح البحث</Button>
              : can.createFamily(user) && <Button kind="primary" onClick={() => nav('/families/new')}>سجّل أول حالة</Button>}
          >
            {filtered ? 'جرّب تشيل فلتر أو تكتب جزء من الاسم.' : 'سجّل حالة جديدة أو استورد ملف Excel.'}
          </Empty>
        </div>
      )}

      {data && data.rows.length > 0 && (
        <div className={loading ? 'opacity-60' : ''}>
          {/* ديسكتوب: جدول */}
          <div className="hidden overflow-hidden card md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-line bg-paper/60 text-right text-[13px] text-ink-faint">
                <tr>
                  {bulk && (
                    <th className="w-10 pr-4">
                      <input type="checkbox" className="h-4 w-4 cursor-pointer accent-brand" aria-label="تحديد كل حالات الصفحة"
                        checked={pageAll} onChange={(e) => togglePage(e.target.checked)} />
                    </th>
                  )}
                  <th className="px-4 py-3 font-medium">رب/ربة الأسرة</th>
                  <th className="px-3 py-3 font-medium">التصنيف</th>
                  <th className="px-3 py-3 font-medium">المنطقة</th>
                  <th className="px-3 py-3 font-medium">الأفراد</th>
                  {aidSort && <th className="px-3 py-3 font-medium">المساعدة الشهرية</th>}
                  <th className="px-3 py-3 font-medium">الاحتياج</th>
                  <th className="px-4 py-3 font-medium">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.rows.map((f) => (
                  <tr key={f.id} className={clsx('cursor-pointer transition-colors hover:bg-mist', picked.has(f.id) && 'bg-brand-tint/50')} onClick={() => nav(`/families/${f.id}`)}>
                    {bulk && (
                      <td className="pr-4" onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" className="h-4 w-4 cursor-pointer accent-brand" aria-label={`تحديد ${f.head_name}`}
                          checked={picked.has(f.id)} onChange={(e) => toggle(f.id, f.head_name, e.target.checked)} />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={f.head_name} size={34} />
                        <div className="min-w-0">
                          <Link to={`/families/${f.id}`} className="font-medium text-ink hover:text-brand" onClick={(e) => e.stopPropagation()}>{f.head_name}</Link>
                          <bdi dir="ltr" className="num block text-right text-xs text-ink-faint">{f.code}</bdi>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1">{f.category_ids.slice(0, 2).map((c) => <Chip key={c}>{catName(c)}</Chip>)}{f.category_ids.length > 2 && <Chip>+{f.category_ids.length - 2}</Chip>}</div>
                    </td>
                    <td className="px-3 py-3 text-ink-soft">{areaName(f.area_id)}</td>
                    <td className="num px-3 py-3">{f.members_count.toLocaleString('ar-EG')}</td>
                    {aidSort && <td className="num px-3 py-3 font-semibold">{aidText(f.monthly_aid)}</td>}
                    <td className="px-3 py-3"><NeedGauge score={f.need_score} /></td>
                    <td className="px-4 py-3"><StatusBadge status={f.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* موبايل: قائمة */}
          <ul className="divide-y divide-line card md:hidden">
            {data.rows.map((f) => (
              <li key={f.id} className={clsx('flex', picked.has(f.id) && 'bg-brand-tint/50')}>
                {bulk && (
                  <label className="flex shrink-0 cursor-pointer items-start pr-4 pt-[18px]">
                    <input type="checkbox" className="h-4 w-4 accent-brand" aria-label={`تحديد ${f.head_name}`}
                      checked={picked.has(f.id)} onChange={(e) => toggle(f.id, f.head_name, e.target.checked)} />
                  </label>
                )}
                <Link to={`/families/${f.id}`} className="block min-w-0 flex-1 px-4 py-4 active:bg-mist">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{f.head_name}</div>
                      <div className="flex flex-wrap gap-x-3 text-xs text-ink-faint"><bdi dir="ltr" className="num">{f.code}</bdi><span>{areaName(f.area_id)}</span><span>{people(f.members_count)}</span></div>
                    </div>
                    <StatusBadge status={f.status} />
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1">{f.category_ids.slice(0, 2).map((c) => <Chip key={c}>{catName(c)}</Chip>)}</div>
                    <NeedGauge score={f.need_score} />
                  </div>
                  {aidSort && <div className="mt-2 text-sm text-ink-soft">المساعدة الشهرية: <span className="num font-semibold text-ink">{aidText(f.monthly_aid)}</span></div>}
                </Link>
              </li>
            ))}
          </ul>

          {bulk && (
            <div className="mt-2 md:hidden">
              <Check checked={pageAll} onChange={togglePage}>حدد كل حالات الصفحة</Check>
            </div>
          )}

          {pages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm">
              <Button kind="ghost" disabled={filter.page === 0} onClick={() => set('page', String((filter.page ?? 0) - 1))}><ChevronRight className="h-4 w-4" /> السابق</Button>
              <span className="num text-ink-soft">صفحة {((filter.page ?? 0) + 1).toLocaleString('ar-EG')} من {pages.toLocaleString('ar-EG')}</span>
              <Button kind="ghost" disabled={(filter.page ?? 0) >= pages - 1} onClick={() => set('page', String((filter.page ?? 0) + 1))}>التالي <ChevronLeft className="h-4 w-4" /></Button>
            </div>
          )}
        </div>
      )}

      {bulk && (
        <DocsDownload
          open={!!dl}
          onClose={() => setDl(null)}
          title={dl === 'picked' ? 'تنزيل مستندات الحالات المحددة' : filtered ? 'تنزيل مستندات نتائج البحث' : 'تنزيل مستندات كل الحالات'}
          label={dlLabel}
          scope={dl === 'picked' ? `selected:${picked.size}` : `filter:${filterText || 'all'}`}
          load={() => dl === 'picked'
            ? repo.familyDocuments({ ids: [...picked.keys()] })
            : repo.familyDocuments({ filter: { ...filter, page: undefined, pageSize: undefined } })}
        />
      )}
    </div>
  )
}

/** فلتر بأكتر من تصنيف: أرملة أو مطلقة أو … */
function CategoryFilter({ categories, value, onChange }: { categories: Category[]; value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // الرابط بيتحدّث في transition — ضغطتين ورا بعض كانت التانية بتمسح الأولى.
  // وهي مفتوحة، الاختيار المحلي هو المرجع، وكل ضغطة بتبني على اللي قبلها.
  const cur = useRef(value)
  const [sel, setSel] = useState(value)
  const pick = (next: string[]) => { cur.current = next; setSel(next); onChange(next) }
  const toggleOpen = () => {
    if (!open) { cur.current = value; setSel(value) }
    setOpen(!open)
  }
  useEffect(() => {
    if (!open) return
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', out)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc) }
  }, [open])
  const names = value.map((id) => categories.find((c) => c.id === id)?.name).filter(Boolean)
  const text = !names.length ? 'كل التصنيفات' : names.length === 1 ? names[0] : `${names.length.toLocaleString('ar-EG')} تصنيفات`
  return (
    <div ref={box} className="relative md:w-44">
      <button type="button" className={clsx('field flex items-center justify-between gap-2 text-right', names.length && 'border-brand text-brand')}
        aria-haspopup="true" aria-expanded={open} aria-label="التصنيف" onClick={toggleOpen}>
        <span className="truncate">{text}</span>
        <ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 min-w-[13rem] rounded-lg border border-line bg-white p-2 shadow-lift md:left-auto">
          <div className="max-h-72 space-y-0.5 overflow-y-auto">
            {categories.map((c) => (
              <div key={c.id} className="rounded px-2 py-1.5 hover:bg-mist">
                <Check checked={sel.includes(c.id)}
                  onChange={(on) => pick(on ? [...cur.current.filter((x) => x !== c.id), c.id] : cur.current.filter((x) => x !== c.id))}>{c.name}</Check>
              </div>
            ))}
          </div>
          {sel.length > 0 && (
            <button type="button" className="mt-1 w-full rounded border-t border-line px-2 pt-2 text-right text-xs text-ink-soft hover:text-ink"
              onClick={() => { pick([]); setOpen(false) }}>كل التصنيفات</button>
          )}
        </div>
      )}
    </div>
  )
}

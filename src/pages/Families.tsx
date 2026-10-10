import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Avatar, Button, Chip, Empty, ErrorBox, Loading, NeedGauge, PageHeader, StatusBadge } from '../components/ui'
import { repo } from '../lib/db'
import { people, STATUS_LABEL, STATUS_ORDER } from '../lib/labels'
import { can } from '../lib/permissions'
import { areaName, useApp } from '../lib/store'
import type { FamilyFilter, FamilyStatus } from '../lib/types'
import { useAsync } from '../lib/useAsync'

const PAGE = 25

export default function Families() {
  const { user, areas, categories } = useApp()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const filter: FamilyFilter = {
    q: sp.get('q') ?? '',
    area_id: sp.get('area') ?? '',
    category_id: sp.get('cat') ?? '',
    status: (sp.get('status') ?? '') as FamilyStatus | '',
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
  const catName = (id: string) => categories.find((c) => c.id === id)?.name
  const pages = data ? Math.ceil(data.total / PAGE) : 0
  const filtered = !!(filter.q || filter.area_id || filter.category_id || filter.status)

  return (
    <div>
      <PageHeader
        tour="page-families"
        title="الحالات"
        sub={data ? `${data.total.toLocaleString('ar-EG')} حالة${filtered ? ' مطابقة للبحث' : ''}` : ' '}
        actions={can.createFamily(user) && (
          <Button kind="primary" onClick={() => nav('/families/new')}><Plus className="h-4 w-4" /> تسجيل حالة</Button>
        )}
      />

      <div className="mb-4 grid gap-2 md:grid-cols-[1fr_auto_auto_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input className="field pr-9" placeholder="اسم، كود، رقم قومي أو تليفون" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="field md:w-36" value={filter.status} onChange={(e) => set('status', e.target.value)} aria-label="الحالة">
          <option value="">كل الحالات</option>
          {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
        <select className="field md:w-40" value={filter.category_id} onChange={(e) => set('cat', e.target.value)} aria-label="التصنيف">
          <option value="">كل التصنيفات</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select className="field md:w-36" value={filter.area_id} onChange={(e) => set('area', e.target.value)} aria-label="المنطقة">
          <option value="">كل المناطق</option>
          {areas.map((a) => <option key={a.id} value={a.id}>{a.parent_id ? `— ${a.name}` : a.name}</option>)}
        </select>
        <select className="field md:w-40" value={filter.sort} onChange={(e) => set('sort', e.target.value)} aria-label="الترتيب">
          <option value="need">الأشد احتياجًا أولًا</option>
          <option value="newest">الأحدث تسجيلًا</option>
          <option value="name">بالاسم</option>
        </select>
      </div>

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
                  <th className="px-4 py-3 font-medium">رب/ربة الأسرة</th>
                  <th className="px-3 py-3 font-medium">التصنيف</th>
                  <th className="px-3 py-3 font-medium">المنطقة</th>
                  <th className="px-3 py-3 font-medium">الأفراد</th>
                  <th className="px-3 py-3 font-medium">الاحتياج</th>
                  <th className="px-4 py-3 font-medium">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.rows.map((f) => (
                  <tr key={f.id} className="cursor-pointer transition-colors hover:bg-mist" onClick={() => nav(`/families/${f.id}`)}>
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
              <li key={f.id}>
                <Link to={`/families/${f.id}`} className="block px-4 py-4 active:bg-mist">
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
                </Link>
              </li>
            ))}
          </ul>

          {pages > 1 && (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm">
              <Button kind="ghost" disabled={filter.page === 0} onClick={() => set('page', String((filter.page ?? 0) - 1))}><ChevronRight className="h-4 w-4" /> السابق</Button>
              <span className="num text-ink-soft">صفحة {((filter.page ?? 0) + 1).toLocaleString('ar-EG')} من {pages.toLocaleString('ar-EG')}</span>
              <Button kind="ghost" disabled={(filter.page ?? 0) >= pages - 1} onClick={() => set('page', String((filter.page ?? 0) + 1))}>التالي <ChevronLeft className="h-4 w-4" /></Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

import { FileSpreadsheet, Printer } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import CustomReport from './CustomReport'
import { Pairs, Section, Sheet, Stats, Table } from '../components/ReportSheet'
import { Button, Empty, ErrorBox, Loading, PageHeader } from '../components/ui'
import { repo } from '../lib/db'
import { downloadWorkbook } from '../lib/export/excel'
import { GENDERS, HOUSING_LABEL, SPOUSE_STATUS, STATUS_LABEL, STATUS_ORDER, date, money } from '../lib/labels'
import { areaName, useApp, userName } from '../lib/store'
import { useAction, useAsync } from '../lib/useAsync'
import { periodLabel } from '../lib/whatsapp'
import { monthOptions, thisMonth, today } from '../lib/period'
import { MONEY_TYPE } from '../lib/money'
import { EDU_STAGES, eduStage } from '../lib/education'

/** ترتيب الأفراد في التقرير: بترتيب الميلاد المسجّل، وبعده تاريخ الميلاد */
const membersSorted = <T extends { birth_order: number | null; birth_date: string | null }>(ms: T[]): T[] =>
  [...ms].sort((a, b) => (a.birth_order ?? 99) - (b.birth_order ?? 99) || (a.birth_date ?? '9').localeCompare(b.birth_date ?? '9'))

export default function Reports() {
  const [sp, setSp] = useSearchParams()
  const family = sp.get('family')
  const [period, setPeriod] = useState(sp.get('period') ?? thisMonth())
  const tab = sp.get('tab') === 'custom' ? 'custom' : sp.get('tab') === 'donors' ? 'donors' : 'month'
  const goTab = (t: string) => setSp(t === 'month' ? {} : { tab: t }, { replace: true })

  return (
    <div>
      <PageHeader
        tour="page-reports"
        title="التقارير"
        sub={family ? 'تقرير حالة' : tab === 'custom' ? 'تقرير مخصص' : tab === 'donors' ? 'بيان المتبرعين' : `تقرير شهر ${periodLabel(period)}`}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            {!family && tab === 'month' && (
              <select className="field w-auto" value={period} aria-label="الشهر"
                onChange={(e) => { setPeriod(e.target.value); setSp({ period: e.target.value }, { replace: true }) }}>
                {monthOptions(period).map((m) => <option key={m} value={m}>{periodLabel(m)}</option>)}
              </select>
            )}
            {family && <Button onClick={() => setSp({}, { replace: true })}>التقرير الشهري</Button>}
          </div>
        }
      />
      {!family && (
        <div className="no-print mb-4 flex flex-wrap gap-2">
          <Button kind={tab === 'month' ? 'primary' : 'secondary'} onClick={() => goTab('month')}>التقرير الشهري</Button>
          <Button kind={tab === 'custom' ? 'primary' : 'secondary'} onClick={() => goTab('custom')}>تقرير مخصص</Button>
          <Button kind={tab === 'donors' ? 'primary' : 'secondary'} onClick={() => goTab('donors')}>بيان المتبرعين</Button>
        </div>
      )}
      {family ? <CaseReport id={family} />
        : tab === 'custom' ? <CustomReport />
        : tab === 'donors' ? <DonorsStatement />
        : <MonthReport period={period} />}
    </div>
  )
}

function Toolbar({ onExcel, busy }: { onExcel: () => void; busy: boolean }) {
  return (
    <div className="no-print mb-5 flex flex-wrap gap-2">
      <Button kind="primary" onClick={() => window.print()}>
        <Printer className="h-4 w-4" /> طباعة / حفظ PDF
      </Button>
      <Button busy={busy} onClick={onExcel}>
        <FileSpreadsheet className="h-4 w-4" /> تحميل Excel
      </Button>
      <p className="w-full text-xs text-ink-faint">
        زرار الطباعة بيفتح نافذة المتصفح — اختار «حفظ كـ PDF» عشان تطلع نسخة جاهزة للإرسال.
      </p>
    </div>
  )
}

// ============================================================
// التقرير الشهري
// ============================================================
function MonthReport({ period }: { period: string }) {
  const org = useApp((s) => s.settings?.org_name) ?? 'الجمعية'
  const rep = useAsync(() => repo.monthReport(period), [period])
  const sum = useAsync(() => repo.monthSummary(period), [period])
  const donations = useAsync(() => repo.listDonations(period), [period])
  const { busy, act } = useAction()

  const r = rep.data
  const s = sum.data
  if (rep.error) return <ErrorBox text={rep.error} retry={rep.reload} />
  if (!r || !s) return <Loading />

  const outstanding = Math.max(0, s.expected - s.collected)
  const collected = donations.data?.filter((d) => !d.cancelled_reason) ?? []

  const excel = () => act(async () => {
    await downloadWorkbook(`تقرير-${period}`, [
      {
        name: 'ملخص الشهر',
        title: `التقرير الشهري — ${periodLabel(period)}`,
        subtitle: org,
        summary: [
          ['حالات اتسجلت الشهر ده', r.new_cases],
          ['حالات اعتمدتها اللجنة', r.approved_cases],
          ['حالات اترفضت', r.rejected_cases],
          ['أبحاث ميدانية اتعملت', r.assessments_done],
          ['مهام اتقفلت', r.tasks_done],
          ['إجمالي الحالات المسجلة', r.families_total],
          ['المستحق من المتبرعين', Math.round(s.expected)],
          ['المحصّل', Math.round(s.collected)],
          ['المتبقي', Math.round(outstanding)],
          ['تبرعات لمرة واحدة وزيادة', Math.round(s.one_off)],
          ['اتقبض عن شهور تانية (متأخر أو مقدّم)', Math.round(s.for_other_months)],
          ['إجمالي اللي اتقبض في الشهر', Math.round(s.received)],
          ['متبرعين متأخرين', s.late],
        ],
        sections: [
          {
            heading: 'الحالات حسب الوضع',
            columns: [{ header: 'الوضع', key: 'k', width: 24 }, { header: 'العدد', key: 'v', width: 12 }],
            rows: STATUS_ORDER.map((st) => ({ k: STATUS_LABEL[st], v: r.by_status[st] ?? 0 })),
          },
          {
            heading: 'الحالات المعتمدة حسب التصنيف',
            columns: [{ header: 'التصنيف', key: 'name', width: 26 }, { header: 'العدد', key: 'count', width: 12 }],
            rows: r.by_category,
          },
          {
            heading: 'الحالات المعتمدة حسب المنطقة',
            columns: [{ header: 'المنطقة', key: 'name', width: 26 }, { header: 'العدد', key: 'count', width: 12 }],
            rows: r.by_area,
          },
          {
            heading: 'أشد الحالات احتياجًا',
            columns: [
              { header: 'الكود', key: 'code', width: 14 },
              { header: 'رب/ربة الأسرة', key: 'name', width: 30 },
              { header: 'درجة الاحتياج', key: 'score', width: 16 },
            ],
            rows: r.top_need,
          },
        ],
      },
      {
        name: 'التحصيل',
        title: `تحصيل ${periodLabel(period)}`,
        subtitle: org,
        summary: [['عدد عمليات التحصيل', collected.length], ['الإجمالي', Math.round(collected.reduce((a, d) => a + d.amount, 0))]],
        sections: [{
          heading: 'تفاصيل التحصيل',
          columns: [
            { header: 'رقم الإيصال', key: 'receipt_no', width: 14 },
            { header: 'المتبرع', key: 'donor_name', width: 30 },
            { header: 'المبلغ', key: 'amount', width: 16, money: true },
            { header: 'طريقة الدفع', key: 'method', width: 16 },
            { header: 'التاريخ', key: 'day', width: 16 },
          ],
          rows: collected.map((d) => ({
            receipt_no: d.receipt_no, donor_name: d.donor_name, amount: d.amount,
            method: ({ cash: 'نقدي', instapay: 'إنستاباي', wallet: 'محفظة', bank: 'بنك' })[d.method],
            day: new Date(d.received_at).toLocaleDateString('ar-EG'),
          })),
        }],
      },
    ])
  })

  return (
    <>
      <Toolbar onExcel={excel} busy={busy} />
      <Sheet org={org} title={`التقرير الشهري — ${periodLabel(period)}`} subtitle="تقرير دوري عن الحالات والتحصيل">
        <Section title="حركة الشهر">
          <Stats items={[
            { label: 'حالات اتسجلت', value: r.new_cases },
            { label: 'اعتمدتها اللجنة', value: r.approved_cases, tone: 'ok' },
            { label: 'أبحاث ميدانية', value: r.assessments_done },
            { label: 'مهام اتقفلت', value: r.tasks_done },
          ]} />
        </Section>

        <Section title="التحصيل">
          <Stats items={[
            { label: 'المستحق', value: money(s.expected) },
            { label: 'المحصّل', value: money(s.collected), tone: 'ok' },
            { label: 'المتبقي', value: money(outstanding), tone: outstanding > 0 ? 'gold' : undefined },
            { label: 'متبرعين متأخرين', value: s.late, tone: s.late ? 'bad' : undefined },
          ]} />
          {s.one_off > 0 && (
            <p className="mt-3 text-sm text-ink-soft">
              وكمان <b className="num">{money(s.one_off)}</b> تبرعات لمرة واحدة وزيادة عن التعهد (من ضمنها اللي من ناس مش متسجّلين)، وإجمالي اللي اتقبض فعلًا في الشهر <b className="num">{money(s.received)}</b>.
            </p>
          )}
        </Section>

        <Section title="الحالات حسب الوضع">
          <Table head={['الوضع', 'العدد']} align={['r', 'l']}
            rows={STATUS_ORDER.map((st) => [STATUS_LABEL[st], r.by_status[st] ?? 0])} />
        </Section>

        {r.by_category.length > 0 && (
          <Section title="الحالات المعتمدة حسب التصنيف">
            <Table head={['التصنيف', 'العدد']} align={['r', 'l']} rows={r.by_category.map((c) => [c.name, c.count])} />
          </Section>
        )}

        {r.by_area.length > 0 && (
          <Section title="الحالات المعتمدة حسب المنطقة">
            <Table head={['المنطقة', 'العدد']} align={['r', 'l']} rows={r.by_area.map((c) => [c.name, c.count])} />
          </Section>
        )}

        {r.top_need.length > 0 && (
          <Section title="أشد الحالات احتياجًا">
            <Table head={['الكود', 'رب/ربة الأسرة', 'درجة الاحتياج']} align={['r', 'r', 'l']}
              rows={r.top_need.map((t) => [t.code, t.name, t.score])} />
          </Section>
        )}

        {collected.length > 0 && (
          <Section title="تفاصيل التحصيل">
            <Table head={['الإيصال', 'المتبرع', 'المبلغ', 'التاريخ']} align={['r', 'r', 'l', 'l']}
              rows={collected.map((d) => [`#${d.receipt_no}`, d.donor_name, money(d.amount), new Date(d.received_at).toLocaleDateString('ar-EG')])} />
          </Section>
        )}
      </Sheet>
    </>
  )
}

// ============================================================
// تقرير حالة
// ============================================================
function CaseReport({ id }: { id: string }) {
  const org = useApp((s) => s.settings?.org_name) ?? 'الجمعية'
  const categories = useApp((s) => s.categories)
  const { data: f, loading, error, reload } = useAsync(() => repo.getFamily(id), [id])
  const { busy, act } = useAction()

  if (error) return <ErrorBox text={error} retry={reload} />
  if (loading && !f) return <Loading />
  if (!f) return <Empty title="الحالة مش موجودة" />

  const catNames = f.category_ids.map((c) => categories.find((x) => x.id === c)?.name).filter(Boolean).join('، ')
  const perCapita = f.monthly_income / Math.max(1, f.members_count)

  const excel = () => act(async () => {
    await downloadWorkbook(`حالة-${f.code}`, [{
      name: 'الحالة',
      title: `تقرير حالة — ${f.head_name}`,
      subtitle: `${org} · ${f.code}`,
      summary: [
        ['الكود', f.code], ['رب/ربة الأسرة', f.head_name],
        ['الرقم القومي', f.national_id ?? '—'],
        ['اسم الزوج / الزوجة', f.spouse_name ?? '—'], ['الرقم القومي للزوج / الزوجة', f.spouse_national_id ?? '—'],
        ['حالة الزوج / الزوجة', f.spouse_status ? SPOUSE_STATUS[f.spouse_status] : '—'],
        ['التليفون', f.phones.join(' / ') || '—'],
        ['المنطقة', areaName(f.area_id)], ['العنوان', f.address ?? '—'],
        ['عدد الأفراد', f.members_count], ['الدخل الشهري', Math.round(f.monthly_income)],
        ['الدخل للفرد', Math.round(perCapita)],
        ['السكن', f.housing ? HOUSING_LABEL[f.housing] : '—'],
        ['الإيجار', Math.round(f.rent)],
        ['عائل قادر على العمل', f.has_provider ? 'يوجد' : 'لا يوجد'],
        ['التصنيف', catNames || '—'],
        ['درجة الاحتياج', f.need_score], ['الوضع', STATUS_LABEL[f.status]],
        ['إعادة التقييم', f.next_review_at ? date(f.next_review_at) : '—'],
      ],
      sections: [
        {
          heading: 'أفراد الأسرة',
          columns: [
            { header: 'الترتيب', key: 'order', width: 9 }, { header: 'الاسم', key: 'name', width: 28 }, { header: 'صلة القرابة', key: 'relation', width: 16 },
            { header: 'النوع', key: 'gender', width: 10 }, { header: 'الرقم القومي', key: 'nid', width: 20 },
            { header: 'تاريخ الميلاد', key: 'birth', width: 16 }, { header: 'يتيم', key: 'orphan', width: 10 },
            { header: 'المرحلة', key: 'stage', width: 14 },
            { header: 'السنة الدراسية', key: 'education', width: 24 },
          ],
          rows: membersSorted(f.members).map((m) => ({
            order: m.birth_order ?? '—', name: m.name, relation: m.relation, gender: m.gender ? GENDERS[m.gender] : '—', nid: m.national_id ?? '—', birth: m.birth_date ?? '—',
            orphan: m.is_orphan ? 'نعم' : '—', stage: stageOf(m.education), education: m.education ?? '—',
          })),
        },
        {
          heading: 'البحث الاجتماعي',
          columns: [
            { header: 'تاريخ الزيارة', key: 'visit', width: 18 },
            { header: 'الباحث', key: 'who', width: 26 },
            { header: 'التوصية', key: 'rec', width: 44 },
          ],
          rows: f.assessments.map((a) => ({
            visit: a.visit_date, who: userName(a.researcher_id), rec: a.recommendation ?? '—',
          })),
        },
      ],
    }])
  })

  return (
    <>
      <Toolbar onExcel={excel} busy={busy} />
      <Sheet org={org} title={`تقرير حالة — ${f.head_name}`} subtitle={`ملف رقم ${f.code}`}>
        <Section title="البيانات الأساسية">
          <Pairs rows={[
            ['الكود', <bdi dir="ltr" className="num" key="c">{f.code}</bdi>],
            ['الوضع', STATUS_LABEL[f.status]],
            ['الرقم القومي', f.national_id ? <bdi dir="ltr" className="num" key="n">{f.national_id}</bdi> : '—'],
            ['اسم الزوج / الزوجة', f.spouse_name || '—'],
            ['الرقم القومي للزوج / الزوجة', f.spouse_national_id ? <bdi dir="ltr" className="num" key="sn">{f.spouse_national_id}</bdi> : '—'],
            ['حالة الزوج / الزوجة', f.spouse_status ? SPOUSE_STATUS[f.spouse_status] : '—'],
            ['التليفون', f.phones.length ? <bdi dir="ltr" className="num" key="p">{f.phones.join(' / ')}</bdi> : '—'],
            ['المنطقة', areaName(f.area_id)],
            ['العنوان', f.address || '—'],
            ['علامة مميزة', f.landmark || '—'],
          ]} />
        </Section>

        <Section title="الوضع الاقتصادي">
          <Stats items={[
            { label: 'عدد الأفراد', value: f.members_count },
            { label: 'الدخل الشهري', value: money(f.monthly_income) },
            { label: 'الدخل للفرد', value: money(perCapita), tone: perCapita < 500 ? 'bad' : undefined },
            { label: 'درجة الاحتياج', value: `${f.need_score.toLocaleString('ar-EG')} / ١٠٠`, tone: f.need_score >= 70 ? 'bad' : 'gold' },
          ]} />
          <div className="mt-3">
            <Pairs rows={[
              ['مصدر الدخل', f.income_source || '—'],
              ['السكن', f.housing ? `${HOUSING_LABEL[f.housing]}${f.housing === 'rented' ? ` — ${money(f.rent)}` : ''}` : '—'],
              ['عائل قادر على العمل', f.has_provider ? 'يوجد' : 'لا يوجد'],
              ['التصنيف', catNames || '—'],
            ]} />
          </div>
        </Section>

        <Section title={`أفراد الأسرة (${f.members.length.toLocaleString('ar-EG')})`}>
          <Table head={['الترتيب', 'الاسم', 'صلة القرابة', 'النوع', 'الرقم القومي', 'تاريخ الميلاد', 'المرحلة', 'السنة الدراسية', 'ملاحظات']} align={['r', 'r', 'r', 'r', 'l', 'l', 'r', 'r', 'r']}
            rows={membersSorted(f.members).map((m) => [
              m.birth_order ? m.birth_order.toLocaleString('ar-EG') : '—', m.name, m.relation, m.gender ? GENDERS[m.gender] : '—', m.national_id ?? '—',
              m.birth_date ? date(m.birth_date) : '—', stageOf(m.education), m.education || '—', m.is_orphan ? 'يتيم' : '—',
            ])} />
        </Section>

        {f.assessments.length > 0 && (
          <Section title="البحث الاجتماعي">
            <Table head={['تاريخ الزيارة', 'الباحث', 'التوصية']} align={['l', 'r', 'r']}
              rows={f.assessments.map((a) => [date(a.visit_date), userName(a.researcher_id), a.recommendation ?? '—'])} />
          </Section>
        )}

        {f.documents.length > 0 && (
          <Section title="المستندات المرفقة">
            <Table head={['المستند']} align={['r']}
              rows={f.documents.map((d) => [d.file_name])} />
          </Section>
        )}

        {f.notes && (
          <Section title="ملاحظات">
            <p className="whitespace-pre-line text-sm leading-relaxed">{f.notes}</p>
          </Section>
        )}
      </Sheet>
    </>
  )
}

const stageOf = (text: string | null) => { const s = eduStage(text); return s ? EDU_STAGES[s] : '—' }

// ============================================================
// بيان المتبرعين (Excel): الاسم، تاريخ التبرع، المبلغ، وإجمالي كل نوع صدقة
// ============================================================
const FUND_KIND_LABEL: Record<string, string> = { ...MONEY_TYPE, urgent: 'حالة عاجلة' }
const kindLabel = (k: string) => FUND_KIND_LABEL[k] ?? k

function DonorsStatement() {
  const org = useApp((s) => s.settings?.org_name) ?? 'الجمعية'
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`)
  const [to, setTo] = useState(today())
  const rep = useAsync(() => repo.donorsReport(from, to), [from, to])
  const { busy, act } = useAction()

  const rows = rep.data ?? []
  const totals = new Map<string, number>()
  for (const r of rows) totals.set(r.money_type, (totals.get(r.money_type) ?? 0) + r.amount)
  const grand = rows.reduce((t, r) => t + r.amount, 0)

  const excel = () => act(async () => {
    await downloadWorkbook(`بيان-المتبرعين-${from}-${to}`, [{
      name: 'المتبرعين',
      title: 'بيان المتبرعين',
      subtitle: `${org} — من ${from} إلى ${to}`,
      summary: [...totals.entries()].map(([k, v]) => [`إجمالي ${kindLabel(k)}`, Math.round(v)] as [string, number])
        .concat([['الإجمالي الكلي', Math.round(grand)]]),
      sections: [
        {
          heading: 'إجمالي كل نوع صدقة',
          columns: [{ header: 'النوع', key: 'k', width: 24 }, { header: 'عدد التبرعات', key: 'n', width: 14 }, { header: 'الإجمالي', key: 'v', width: 18, money: true }],
          rows: [...totals.entries()].map(([k, v]) => ({ k: kindLabel(k), n: rows.filter((r) => r.money_type === k).length, v })),
        },
        {
          heading: 'التبرعات',
          columns: [
            { header: 'المتبرع', key: 'name', width: 30 },
            { header: 'تاريخ التبرع', key: 'at', width: 16 },
            { header: 'نوع الصدقة', key: 'kind', width: 18 },
            { header: 'المبلغ', key: 'amount', width: 16, money: true },
          ],
          rows: rows.map((r) => ({ name: r.donor_name, at: r.received_at, kind: kindLabel(r.money_type), amount: r.amount })),
        },
      ],
    }])
  })

  return (
    <>
      <div className="no-print mb-3 flex flex-wrap items-center gap-2 text-sm">
        <label>من <input type="date" className="field w-auto" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>إلى <input type="date" className="field w-auto" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {rep.error ? <ErrorBox text={rep.error} retry={rep.reload} /> : !rep.data ? <Loading /> : (
        <>
          <Toolbar onExcel={excel} busy={busy} />
          <Sheet org={org} title="بيان المتبرعين" subtitle={`من ${date(from)} إلى ${date(to)}`}>
            <Stats items={[...totals.entries()].map(([k, v]) => ({ label: kindLabel(k), value: money(v) }))
              .concat([{ label: 'الإجمالي', value: money(grand) }])} />
            <Section title="التبرعات">
              {rows.length === 0 ? <Empty title="مفيش تبرعات في الفترة دي" /> : (
                <Table head={['المتبرع', 'تاريخ التبرع', 'نوع الصدقة', 'المبلغ']} align={['r', 'c', 'r', 'l']}
                  rows={rows.map((r) => [r.donor_name, date(r.received_at), kindLabel(r.money_type), money(r.amount)])} />
              )}
            </Section>
          </Sheet>
        </>
      )}
    </>
  )
}

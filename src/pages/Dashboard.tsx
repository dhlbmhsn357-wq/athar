import clsx from 'clsx'
import { CalendarClock, ChevronLeft, ClipboardCheck, FileSearch, Gavel, HandHeart, Send, Sparkles, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button, ErrorBox, Loading, Panel } from '../components/ui'
import { repo } from '../lib/db'
import { date, STATUS_LABEL, STATUS_ORDER } from '../lib/labels'
import { can, hasRole } from '../lib/permissions'
import { useApp } from '../lib/store'
import type { FamilyStatus } from '../lib/types'
import { useAction, useAsync } from '../lib/useAsync'

// مسار الحالة: من الأزرق الفاتح (جديدة) للأزرق الملكي (قيد البحث)،
// ذهبي عند اللجنة، وأخضر دلالي عند الاعتماد.
const STATUS_COLOR: Record<FamilyStatus, string> = {
  new: '#A9BBDD', researching: '#365BCB', pending_approval: '#C69B58', approved: '#0F7B5F',
  suspended: '#95A2B6', closed: '#D7DEEB', rejected: '#B3382C',
}

export default function Dashboard() {
  const user = useApp((s) => s.user)!
  const { data: d, error, reload } = useAsync(() => repo.dashboard(), [])
  const [today] = useState(() => new Date())
  const hour = today.getHours()

  if (error) return <ErrorBox text={error} retry={reload} />
  if (!d) return <Loading />

  const greet = hour < 12 ? 'صباح الخير' : 'مساء الخير'
  const first = user.full_name.replace(/^(أ\.|د\.|م\.)\s*/, '').split(' ')[0]

  const todo: { text: string; to: string; n: number; icon: LucideIcon }[] = []
  if (d.my_pending_votes) todo.push({ text: 'طلبات مستنية صوتك في اللجنة', to: '/committee', n: d.my_pending_votes, icon: Gavel })
  if (d.my_open_tasks) todo.push({ text: 'مهام مسندة لك', to: '/my-tasks', n: d.my_open_tasks, icon: ClipboardCheck })
  if (can.manageTasks(user) && d.tasks_overdue) todo.push({ text: 'مهام عدّى ميعادها', to: '/tasks', n: d.tasks_overdue, icon: CalendarClock })
  if (can.aid(user) && d.aid_late) todo.push({ text: 'مساعدات فات ميعادها ولسه ماتسلّمتش', to: '/aid', n: d.aid_late, icon: HandHeart })
  if (can.aid(user) && d.aid_unplanned) todo.push({ text: 'حالات معتمدة مخصصّلهاش مساعدة شهرية', to: '/families?status=approved', n: d.aid_unplanned, icon: HandHeart })
  if (can.seeAllFamilies(user) && d.by_status.new) todo.push({ text: 'حالات جديدة محتاجة بحث ميداني', to: '/families?status=new', n: d.by_status.new, icon: FileSearch })
  if (hasRole(user, 'admin', 'supervisor') && d.by_status.researching) todo.push({ text: 'حالات اتبحثت وجاهزة تترفع للجنة', to: '/families?status=researching', n: d.by_status.researching, icon: Send })
  if (hasRole(user, 'admin', 'supervisor') && d.reviews_due) todo.push({ text: 'حالات جه ميعاد إعادة تقييمها', to: '/families?status=approved', n: d.reviews_due, icon: CalendarClock })

  const fresh = d.families_total === 0 && hasRole(user, 'admin')
  const total = Math.max(1, STATUS_ORDER.reduce((a, s) => a + d.by_status[s], 0))

  return (
    <div>
      <div className="mb-8">
        <p className="text-sm text-ink-soft">{date(today.toISOString())}</p>
        <h1 className="h-page mt-1">{greet}، {first}</h1>
      </div>

      {fresh ? <Onboarding onLoaded={reload} /> : (
        <>
          {/* ملخص في كارت واحد */}
          <section className="card grid grid-cols-2 overflow-hidden md:grid-cols-4" data-tour="dash-summary">
            {[
              { label: 'حالة مسجّلة', value: d.families_total, to: '/families' },
              { label: 'حالة معتمدة', value: d.by_status.approved, to: '/families?status=approved' },
              { label: 'بانتظار اللجنة', value: d.open_requests, to: can.seeCommittee(user) ? '/committee' : '', tone: d.open_requests ? 'gold' : '' },
              { label: 'مهام متأخرة', value: d.tasks_overdue, to: can.manageTasks(user) ? '/tasks' : '', tone: d.tasks_overdue ? 'bad' : '' },
            ].map((s, i) => {
              const body = (
                <>
                  <div className={clsx('num text-[34px] font-semibold leading-none', s.tone === 'gold' ? 'text-gold' : s.tone === 'bad' ? 'text-bad' : 'text-ink')}>{s.value.toLocaleString('ar-EG')}</div>
                  <div className="mt-2 text-[13px] text-ink-soft">{s.label}</div>
                </>
              )
              const cls = clsx('block px-6 py-5',
                i < 2 && 'border-b border-line md:border-b-0',
                i % 2 === 0 && 'border-l border-line',
                i === 1 && 'md:border-l')
              return s.to ? <Link key={s.label} to={s.to} className={clsx(cls, 'transition-colors hover:bg-mist')}>{body}</Link> : <div key={s.label} className={cls}>{body}</div>
            })}
          </section>

          <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
            <Panel title="محتاج تدخلك" pad={false} tour="dash-todo">
              {todo.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-ink-soft">مفيش حاجة مستنياك دلوقتي.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {todo.map((t) => (
                    <li key={t.text}>
                      <Link to={t.to} className="group flex items-center gap-3.5 px-5 py-3.5 transition-colors hover:bg-mist">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-tint text-brand"><t.icon className="h-[18px] w-[18px]" strokeWidth={1.8} /></span>
                        <span className="flex-1 text-[14.5px]">{t.text}</span>
                        <span className="num min-w-9 rounded-full bg-gold-tint px-2.5 py-0.5 text-center text-sm font-semibold text-gold-ink">{t.n.toLocaleString('ar-EG')}</span>
                        <ChevronLeft className="h-4 w-4 text-ink-faint transition-transform group-hover:-translate-x-0.5" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel title="مسار الحالات" tour="dash-flow">
              <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {STATUS_ORDER.filter((s) => d.by_status[s]).map((s) => (
                  <span key={s} style={{ width: `${(d.by_status[s] / total) * 100}%`, background: STATUS_COLOR[s] }} />
                ))}
              </div>
              <ul className="mt-5 grid grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
                {STATUS_ORDER.map((s) => (
                  <li key={s}>
                    <Link to={`/families?status=${s}`} className="flex items-center gap-2 rounded px-1 py-0.5 hover:bg-mist">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[s] }} />
                      <span className="flex-1 text-ink-soft">{STATUS_LABEL[s]}</span>
                      <span className="num font-semibold">{d.by_status[s].toLocaleString('ar-EG')}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          </div>

          <div className="mt-6 grid items-start gap-6 md:grid-cols-2">
            <Panel title="الحالات المعتمدة حسب التصنيف">
              <Bars rows={d.by_category} param="cat" />
              <p className="mt-4 text-xs text-ink-faint">الحالة ممكن تاخد أكتر من تصنيف، فالمجموع أكبر من عدد الحالات.</p>
            </Panel>
            <Panel title="الحالات المعتمدة حسب المنطقة"><Bars rows={d.by_area} param="area" /></Panel>
          </div>
        </>
      )}
    </div>
  )
}

/** كل سطر لينك يودّي للحالات المعتمدة اللي فيه */
function Bars({ rows, param }: { rows: { id: string; name: string; count: number }[]; param: 'cat' | 'area' }) {
  if (!rows.length) return <p className="py-6 text-center text-sm text-ink-soft">لسه مفيش حالات معتمدة.</p>
  const max = Math.max(1, ...rows.map((r) => r.count))
  return (
    <ul className="space-y-1">
      {rows.map((r) => (
        <li key={r.id}>
          <Link to={`/families?status=approved&${param}=${r.id}`}
            className="grid grid-cols-[7.5rem_minmax(0,1fr)_2.25rem] items-center gap-3 rounded-lg px-2 py-1.5 text-sm transition-colors hover:bg-mist">
          <span className="truncate text-ink-soft">{r.name}</span>
          <span className="h-2 rounded-full bg-line/70">
            <span className="block h-2 rounded-full bg-brand" style={{ width: `${(r.count / max) * 100}%` }} />
          </span>
          <span className="num text-left font-semibold">{r.count.toLocaleString('ar-EG')}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** أول ما المدير يدخل والمنصة فاضية */
function Onboarding({ onLoaded }: { onLoaded: () => void }) {
  const nav = useNavigate()
  const { refreshRefs } = useApp()
  const { busy, act } = useAction()
  const steps = [
    { title: 'ضيف أعضاء الفريق', text: 'اعمل لكل واحد اسم مستخدم وكلمة سر، وحدد دوره: لجنة، مشرف، باحث، موزّع.', to: '/members', cta: 'إضافة الأعضاء' },
    { title: 'ظبّط المناطق والنصاب', text: 'أسماء أحياء البلد، وكام صوت من اللجنة يكفي لاعتماد الحالة.', to: '/settings', cta: 'الإعدادات' },
    { title: 'دخّل الحالات', text: 'سجّل حالة حالة، أو ارفع ملف الـ Excel اللي عندكم مرة واحدة.', to: '/import', cta: 'استيراد Excel' },
  ]
  return (
    <div className="space-y-6">
      <section className="card overflow-hidden">
        <div className="pattern bg-brand-deep px-6 py-7 text-white md:px-8">
          <h2 className="text-xl font-semibold">المنصة جاهزة، يلا نبدأ</h2>
          <p className="mt-1.5 max-w-xl text-sm text-white/65">٣ خطوات وتبقى الجمعية كلها على أثر.</p>
        </div>
        <ol className="divide-y divide-line">
          {steps.map((s, i) => (
            <li key={s.title} className="flex flex-wrap items-center gap-4 px-6 py-5 md:px-8">
              <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gold/40 text-sm font-semibold text-gold-ink">{(i + 1).toLocaleString('ar-EG')}</span>
              <div className="min-w-0 flex-1 basis-56">
                <div className="font-semibold">{s.title}</div>
                <div className="mt-0.5 text-sm text-ink-soft">{s.text}</div>
              </div>
              <Button onClick={() => nav(s.to)}>{s.cta}</Button>
            </li>
          ))}
        </ol>
      </section>
      {repo.mode === 'demo' && repo.loadSampleData && (
        <section className="card flex flex-wrap items-center gap-4 p-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gold-tint text-gold-ink"><Sparkles className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1 basis-56">
            <div className="font-semibold">عايز تجرّب الأول؟</div>
            <div className="text-sm text-ink-soft">حمّل ١٦٧ حالة وهمية و١٠ أعضاء ومهام وطلبات لجنة عشان تشوف المنصة شغالة.</div>
          </div>
          <Button kind="gold" busy={busy} onClick={() => act(async () => { await repo.loadSampleData!(); await refreshRefs(); onLoaded() }, 'اتحملت البيانات التجريبية')}>تحميل بيانات تجريبية</Button>
        </section>
      )}
    </div>
  )
}

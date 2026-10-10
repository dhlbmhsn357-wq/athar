import clsx from 'clsx'
import {
  CheckCircle2, ClipboardCheck, FileSpreadsheet, FileText, Gavel, HandCoins, Home, LayoutGrid, ListTodo, LogOut, Settings, UserCog, Users,
  Compass, HandHeart, Package, Trash2, XCircle, type LucideIcon,
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { repo } from '../lib/db'
import { ROLE_LABEL } from '../lib/labels'
import { can, hasRole } from '../lib/permissions'
import { useApp } from '../lib/store'
import { useTour } from '../lib/tour'
import type { AppUser } from '../lib/types'
import Logo from './Logo'
import Tour from './Tour'
import { Avatar, Modal } from './ui'

interface NavItem { to: string; label: string; icon: LucideIcon; show: (u: AppUser) => boolean; mobile?: boolean; badge?: 'votes' | 'tasks' }
const NAV: NavItem[] = [
  { to: '/', label: 'الرئيسية', icon: Home, show: () => true, mobile: true },
  { to: '/families', label: 'الحالات', icon: Users, show: (u) => can.seeAllFamilies(u), mobile: true },
  { to: '/committee', label: 'اللجنة', icon: Gavel, show: (u) => can.seeCommittee(u), mobile: true, badge: 'votes' },
  { to: '/donors', label: 'المتبرعين', icon: HandCoins, show: (u) => can.donors(u) },
  { to: '/aid', label: 'المساعدات', icon: HandHeart, show: (u) => can.aid(u) },
  { to: '/store', label: 'المخزن', icon: Package, show: (u) => can.store(u) },
  { to: '/my-tasks', label: 'مهامي', icon: ClipboardCheck, show: () => true, mobile: true, badge: 'tasks' },
  { to: '/tasks', label: 'مهام الفريق', icon: ListTodo, show: (u) => can.manageTasks(u) },
  { to: '/members', label: 'الأعضاء', icon: UserCog, show: (u) => hasRole(u, 'admin') },
  { to: '/reports', label: 'التقارير', icon: FileText, show: (u) => can.reports(u) },
  { to: '/import', label: 'استيراد Excel', icon: FileSpreadsheet, show: (u) => can.import(u) },
  { to: '/settings', label: 'الإعدادات', icon: Settings, show: (u) => can.settings(u) },
  { to: '/trash', label: 'المحذوفات', icon: Trash2, show: (u) => hasRole(u, 'admin') },
]

let lastBadges = 0

const rolesText = (u: AppUser) => u.roles.map((r) => ROLE_LABEL[r.role]).filter((v, i, a) => a.indexOf(v) === i).join('، ') || 'من غير دور'

export default function AppShell({ children }: { children: ReactNode }) {
  const { user, setUser, toast } = useApp()
  const loc = useLocation()
  const nav = useNavigate()
  const [badges, setBadges] = useState({ votes: 0, tasks: 0 })
  const [more, setMore] = useState(false)
  const startTour = useTour((s) => s.start)

  // [Q6] dashboard_stats استعلام تقيل — كان بيتنادى مع كل تنقل. نصف دقيقة كفاية للبادج.
  useEffect(() => {
    if (Date.now() - lastBadges < 30_000) return
    lastBadges = Date.now()
    repo.dashboard().then((d) => setBadges({ votes: d.my_pending_votes, tasks: d.my_open_tasks })).catch(() => {})
  }, [loc.pathname])
  useEffect(() => { window.scrollTo(0, 0) }, [loc.pathname])

  if (!user) return null
  const items = NAV.filter((n) => n.show(user))
  const mobileItems = items.filter((n) => n.mobile)
  const extraItems = items.filter((n) => !n.mobile)

  const logout = async () => { await repo.signOut(); nav('/'); await setUser(null) }

  return (
    <div className="min-h-screen md:flex">
      {/* الشريط الجانبي */}
      <aside className="pattern sticky top-0 hidden h-screen w-[264px] shrink-0 flex-col bg-brand-deep text-white md:flex">
        <div className="px-6 pb-7 pt-7"><Logo light sub /></div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3" data-tour="nav-side">
          {items.map((n) => (
            <NavLink
              key={n.to} to={n.to} end={n.to === '/'}
              className={({ isActive }) => clsx(
                'group flex items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-[14.5px] transition-colors',
                isActive ? 'bg-white/[.09] font-medium text-white' : 'text-white/60 hover:bg-white/[.05] hover:text-white',
              )}
            >
              {({ isActive }) => (
                <>
                  <n.icon className={clsx('h-[19px] w-[19px]', isActive ? 'text-gold-soft' : '')} strokeWidth={1.7} />
                  <span className="flex-1">{n.label}</span>
                  {n.badge && badges[n.badge] > 0 && (
                    <span className="num min-w-[22px] rounded-full bg-gold px-1.5 text-center text-xs font-semibold leading-[20px] text-white">{badges[n.badge].toLocaleString('ar-EG')}</span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <div className="m-3 rounded-lg bg-white/[.06] p-3.5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gold-soft/20 text-sm font-semibold text-gold-soft">
              {user.full_name.replace(/^(أ\.|د\.|م\.)\s*/, '').slice(0, 1)}
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{user.full_name}</div>
              <div className="truncate text-xs text-white/50">{rolesText(user)}</div>
            </div>
          </div>
          <button onClick={logout} className="mt-3 flex w-full items-center justify-center gap-2 rounded-[10px] border border-white/10 py-2 text-[13px] text-white/70 transition-colors hover:bg-white/[.06] hover:text-white">
            <LogOut className="h-4 w-4" /> تسجيل الخروج
          </button>
          <button onClick={startTour} className="mt-1.5 flex w-full items-center justify-center gap-1.5 py-1 text-[12px] text-white/45 transition-colors hover:text-white">
            <Compass className="h-3.5 w-3.5" /> الجولة التعريفية
          </button>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* رأس الموبايل */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line/70 bg-white/85 px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] backdrop-blur-xl md:hidden">
          <Logo size={20} />
          <button onClick={() => setMore(true)} className="flex items-center gap-2 rounded-full border border-line bg-white py-1 pl-1 pr-3 text-xs" aria-label="الحساب والمزيد">
            <span className="max-w-[110px] truncate font-medium">{user.full_name}</span>
            <Avatar name={user.full_name} size={28} />
          </button>
        </header>

        {repo.mode === 'demo' && (
          <div className="border-b border-gold/20 bg-gold-tint/70 px-4 py-1.5 text-center text-[12px] text-gold-ink">
            نسخة تجريبية — البيانات محفوظة على الجهاز ده بس
          </div>
        )}

        <main className="mx-auto max-w-[1180px] px-4 pb-32 pt-6 md:px-10 md:pb-14 md:pt-10">{children}</main>
      </div>

      {/* شريط الموبايل السفلي */}
      <nav data-tour="nav-mobile" className="fixed inset-x-3 bottom-3 z-20 flex rounded-[20px] border border-line/80 bg-white/90 p-1.5 pb-[max(.375rem,env(safe-area-inset-bottom))] shadow-lift backdrop-blur-xl md:hidden">
        {mobileItems.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.to === '/'} className="relative flex flex-1 flex-col items-center gap-0.5 py-1 text-[11px]">
            {({ isActive }) => (
              <>
                <span className={clsx('flex h-8 w-14 items-center justify-center rounded-full transition-colors', isActive ? 'bg-brand-tint text-brand' : 'text-ink-faint')}>
                  <n.icon className="h-5 w-5" strokeWidth={isActive ? 2 : 1.7} />
                </span>
                <span className={isActive ? 'font-medium text-brand' : 'text-ink-faint'}>{n.label}</span>
                {n.badge && badges[n.badge] > 0 && (
                  <span className="num absolute right-1/2 top-0 translate-x-5 rounded-full bg-gold px-1.5 text-[10px] font-semibold leading-4 text-white">{badges[n.badge].toLocaleString('ar-EG')}</span>
                )}
              </>
            )}
          </NavLink>
        ))}
        <button onClick={() => setMore(true)} className="flex flex-1 flex-col items-center gap-0.5 py-1 text-[11px] text-ink-faint">
          <span className="flex h-8 w-14 items-center justify-center"><LayoutGrid className="h-5 w-5" strokeWidth={1.7} /></span>
          المزيد
        </button>
      </nav>

      <Modal open={more} onClose={() => setMore(false)} title={user.full_name} sub={rolesText(user)}>
        <div className="grid grid-cols-2 gap-2">
          {extraItems.map((n) => (
            <NavLink key={n.to} to={n.to} onClick={() => setMore(false)} className="flex flex-col items-start gap-3 rounded-lg border border-line p-4 hover:bg-mist">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-tint text-brand"><n.icon className="h-[18px] w-[18px]" /></span>
              <span className="text-sm font-medium">{n.label}</span>
            </NavLink>
          ))}
        </div>
        <button onClick={() => { setMore(false); startTour() }} className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg border border-line py-3 text-sm text-ink-soft hover:bg-mist">
          <Compass className="h-4 w-4" /> الجولة التعريفية
        </button>
        <button onClick={logout} className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-line py-3 text-sm text-bad hover:bg-bad-tint">
          <LogOut className="h-4 w-4" /> تسجيل الخروج
        </button>
      </Modal>

      <Tour />

      {toast && (
        <div role="status" className={clsx(
          'fixed bottom-24 left-1/2 z-50 flex -translate-x-1/2 animate-rise items-center gap-2.5 rounded-full py-2.5 pl-5 pr-3.5 text-sm text-white shadow-lift md:bottom-8',
          toast.kind === 'ok' ? 'bg-brand-deep' : 'bg-bad',
        )}>
          {toast.kind === 'ok' ? <CheckCircle2 className="h-[18px] w-[18px] text-gold-soft" /> : <XCircle className="h-[18px] w-[18px]" />}
          {toast.text}
        </div>
      )}
    </div>
  )
}

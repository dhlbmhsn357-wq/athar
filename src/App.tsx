import { useEffect, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import AppShell from './components/AppShell'
import { Empty, Loading } from './components/ui'
import { can, hasRole } from './lib/permissions'
import { useApp } from './lib/store'
import type { AppUser } from './lib/types'
import Committee from './pages/Committee'
import Dashboard from './pages/Dashboard'
import Donors from './pages/Donors'
import FamilyDetail from './pages/FamilyDetail'
import FamilyForm from './pages/FamilyForm'
import Families from './pages/Families'
import ImportPage from './pages/Import'
import Login from './pages/Login'
import Members from './pages/Members'
import Reports from './pages/Reports'
import MyTasks from './pages/MyTasks'
import SettingsPage from './pages/Settings'
import Tasks from './pages/Tasks'
import Trash from './pages/Trash'
import Aid from './pages/Aid'
import Store from './pages/Store'

/**
 * [Q3] الشاشة نفسها بتتحجب، مش اللينك بس.
 * القاعدة هي صاحبة القرار الأخير (RLS)، وده عشان المستخدم ما يشوفش
 * شاشة مليانة أزرار كل واحد فيها هيرجّعله رفض.
 */
function Only({ when, children }: { when: (u: AppUser) => boolean; children: ReactNode }) {
  const user = useApp((s) => s.user)!
  if (!when(user)) {
    return <div className="card"><Empty title="الصفحة دي مش من صلاحيتك">كلّم مدير الجمعية لو محتاج توصل لها.</Empty></div>
  }
  return <>{children}</>
}

export default function App() {
  const { ready, user, boot } = useApp()
  useEffect(() => { boot() }, [boot])

  if (!ready) return <div className="min-h-screen"><Loading /></div>
  if (!user) return <Login />

  return (
    <HashRouter>
      <AppShell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/families" element={<Only when={can.seeAllFamilies}><Families /></Only>} />
          <Route path="/families/new" element={<Only when={can.createFamily}><FamilyForm /></Only>} />
          <Route path="/families/:id" element={<FamilyDetail />} />
          <Route path="/families/:id/edit" element={<Only when={can.createFamily}><FamilyForm /></Only>} />
          <Route path="/donors" element={<Only when={can.donors}><Donors /></Only>} />
          <Route path="/aid" element={<Only when={can.aid}><Aid /></Only>} />
          <Route path="/store" element={<Only when={can.store}><Store /></Only>} />
          <Route path="/committee" element={<Only when={can.seeCommittee}><Committee /></Only>} />
          <Route path="/my-tasks" element={<MyTasks />} />
          <Route path="/tasks" element={<Only when={can.manageTasks}><Tasks /></Only>} />
          <Route path="/members" element={<Only when={(u) => hasRole(u, 'admin')}><Members /></Only>} />
          <Route path="/volunteers" element={<Navigate to="/members" replace />} />
          <Route path="/import" element={<Only when={can.import}><ImportPage /></Only>} />
          <Route path="/reports" element={<Only when={can.reports}><Reports /></Only>} />
          <Route path="/settings" element={<Only when={can.settings}><SettingsPage /></Only>} />
          <Route path="/trash" element={<Only when={(u) => hasRole(u, 'admin')}><Trash /></Only>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </HashRouter>
  )
}

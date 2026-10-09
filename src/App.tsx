import { useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import AppShell from './components/AppShell'
import { Loading } from './components/ui'
import { useApp } from './lib/store'
import Committee from './pages/Committee'
import Dashboard from './pages/Dashboard'
import FamilyDetail from './pages/FamilyDetail'
import FamilyForm from './pages/FamilyForm'
import Families from './pages/Families'
import ImportPage from './pages/Import'
import Login from './pages/Login'
import Members from './pages/Members'
import MyTasks from './pages/MyTasks'
import SettingsPage from './pages/Settings'
import Tasks from './pages/Tasks'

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
          <Route path="/families" element={<Families />} />
          <Route path="/families/new" element={<FamilyForm />} />
          <Route path="/families/:id" element={<FamilyDetail />} />
          <Route path="/families/:id/edit" element={<FamilyForm />} />
          <Route path="/committee" element={<Committee />} />
          <Route path="/my-tasks" element={<MyTasks />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/members" element={<Members />} />
          <Route path="/volunteers" element={<Navigate to="/members" replace />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </HashRouter>
  )
}

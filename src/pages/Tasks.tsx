import { Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import TaskModal from '../components/TaskModal'
import { Button, Empty, ErrorBox, Loading, PageHeader, Panel } from '../components/ui'
import { repo } from '../lib/db'
import { TASK_STATUS_LABEL, todayISO } from '../lib/labels'
import { hasRole } from '../lib/permissions'
import { useApp } from '../lib/store'
import type { TaskStatus } from '../lib/types'
import { useAsync } from '../lib/useAsync'
import { TaskItem } from './MyTasks'

export default function Tasks() {
  const users = useApp((s) => s.users)
  const [assignee, setAssignee] = useState('')
  const [status, setStatus] = useState<TaskStatus | 'open' | ''>('open')
  const [open, setOpen] = useState(false)
  const { data, loading, error, reload } = useAsync(() => repo.listTasks({ assignee_id: assignee || undefined, status }), [assignee, status])
  // [Q6] كان بيعيد جلب كل المهام مع كل تغيير فلتر — بقى مرة واحدة ومع كل تحديث فعلي
  const all = useAsync(() => repo.listTasks({ status: 'open' }), [])
  const refresh = () => { reload(); all.reload() }

  const team = users.filter((u) => hasRole(u, 'researcher', 'distributor', 'supervisor', 'donor_officer'))
  const load = useMemo(() => {
    const today = todayISO()
    return team.map((u) => {
      const mine = (all.data ?? []).filter((t) => t.assignee_id === u.id)
      return { u, open: mine.length, late: mine.filter((t) => t.due_at && t.due_at < today).length }
    }).sort((a, b) => b.open - a.open)
  }, [team, all.data])

  return (
    <div>
      <PageHeader tour="page-tasks" title="كل المهام" actions={<Button kind="primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> إسناد مهمة</Button>} />
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div>
          <div className="mb-4 flex flex-wrap gap-2">
            <select className="field w-auto" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="الحالة">
              <option value="open">المفتوحة</option>
              {Object.entries(TASK_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              <option value="">الكل</option>
            </select>
            <select className="field w-auto" value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="المتطوع">
              <option value="">كل الفريق</option>
              {team.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </select>
          </div>
          {error && <ErrorBox text={error} retry={reload} />}
          {loading && !data && <Loading />}
          {data && data.length === 0 && <div className="card"><Empty title="مفيش مهام هنا" /></div>}
          <ul className="space-y-3">{data?.map((t) => <TaskItem key={t.id} t={t} onChange={refresh} showAssignee />)}</ul>
        </div>

        <Panel title="الحِمل على الفريق" pad={false} className="h-fit">
          <ul className="divide-y divide-line text-sm">
            {load.map(({ u, open: n, late }) => (
              <li key={u.id}>
                <button onClick={() => setAssignee(assignee === u.id ? '' : u.id)} className={`flex w-full items-center justify-between px-4 py-2.5 text-right hover:bg-paper ${assignee === u.id ? 'bg-brand-tint' : ''}`}>
                  <span>{u.full_name}</span>
                  <span className="num text-ink-soft">{n.toLocaleString('ar-EG')} مفتوحة{late ? <span className="text-bad"> · {late.toLocaleString('ar-EG')} متأخرة</span> : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      {open && <TaskModal open onClose={() => setOpen(false)} onSaved={refresh} />}
    </div>
  )
}

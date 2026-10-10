import clsx from 'clsx'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Chip, Empty, ErrorBox, Field, Loading, Modal, PageHeader, Tabs } from '../components/ui'
import { repo } from '../lib/db'
import { date, PRIORITY_LABEL, TASK_TYPE_LABEL, todayISO } from '../lib/labels'
import { useApp, userName } from '../lib/store'
import type { Task } from '../lib/types'
import { useAction, useAsync } from '../lib/useAsync'
import { hasRole } from '../lib/permissions'
import { DeleteButton, DeleteRecord } from '../components/DeleteRecord'

export default function MyTasks() {
  const user = useApp((s) => s.user)!
  const [tab, setTab] = useState<'open' | 'done'>('open')
  const { data, loading, error, reload } = useAsync(() => repo.listTasks({ assignee_id: user.id, status: tab }), [tab, user.id])
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader tour="page-my-tasks" title="مهامي" />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'open', label: 'مفتوحة' }, { id: 'done', label: 'خلصت' }]} />
      {error && <ErrorBox text={error} retry={reload} />}
      {loading && !data && <Loading />}
      {data && data.length === 0 && (
        <div className="card">
          <Empty title={tab === 'open' ? 'مفيش مهام مفتوحة' : 'لسه مخلصتش مهام'}>{tab === 'open' ? 'لما المشرف يسند لك مهمة هتظهر هنا.' : undefined}</Empty>
        </div>
      )}
      <ul className="space-y-3">
        {data?.map((t) => <TaskItem key={t.id} t={t} onChange={reload} />)}
      </ul>
    </div>
  )
}

export function TaskItem({ t, onChange, showAssignee }: { t: Task; onChange: () => void; showAssignee?: boolean }) {
  const { busy, act } = useAction()
  const isAdmin = hasRole(useApp((s) => s.user), 'admin')
  const [deleting, setDeleting] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [note, setNote] = useState('')
  const late = t.due_at && t.due_at < todayISO() && (t.status === 'new' || t.status === 'in_progress')
  const open = t.status === 'new' || t.status === 'in_progress'

  return (
    <li className={clsx('card p-5', late && '!border-bad/30')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Chip>{TASK_TYPE_LABEL[t.type]}</Chip>
            {(t.priority === 'high' || t.priority === 'critical') && <Chip tone="gold">أولوية {PRIORITY_LABEL[t.priority]}</Chip>}
            {late && <Chip tone="bad">متأخرة</Chip>}
          </div>
          <div className="mt-1.5 font-semibold">{t.title}</div>
          {t.details && <p className="mt-1 text-sm text-ink-soft">{t.details}</p>}
          <div className="mt-1 text-xs text-ink-faint">
            {showAssignee && <>{userName(t.assignee_id)} · </>}
            {t.due_at ? `قبل ${date(t.due_at)}` : 'من غير ميعاد'} · من {userName(t.assigned_by)}
          </div>
          {t.status === 'done' && t.done_note && <p className="mt-1 text-sm text-ok">✓ {t.done_note}</p>}
        </div>
        {t.family_id && <Link to={`/families/${t.family_id}`} className="text-sm text-brand hover:underline">فتح الحالة</Link>}
      </div>
      {(open || isAdmin) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {open && t.status === 'new' && <Button busy={busy} onClick={() => act(async () => { await repo.updateTaskStatus(t.id, 'in_progress'); onChange() }, 'بدأت المهمة')}>بدأت فيها</Button>}
          {open && <Button kind="ok" onClick={() => setFinishing(true)}>خلصت</Button>}
          {isAdmin && <DeleteButton onClick={() => setDeleting(true)} />}
        </div>
      )}
      {deleting && <DeleteRecord entity="task" id={t.id} name={t.title}
        onClose={() => setDeleting(false)} onDone={onChange} />}
      <Modal open={finishing} onClose={() => setFinishing(false)} title="إنهاء المهمة"
        footer={<><Button kind="ok" busy={busy} onClick={() => act(async () => { await repo.updateTaskStatus(t.id, 'done', note.trim()); setFinishing(false); onChange() }, 'اتقفلت المهمة')}>إنهاء المهمة</Button><Button kind="ghost" onClick={() => setFinishing(false)}>رجوع</Button></>}>
        <Field label="عملت إيه؟" hint="سطر واحد كفاية"><input className="field" autoFocus value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </Modal>
    </li>
  )
}

import { useState } from 'react'
import { repo } from '../lib/db'
import { PRIORITY_LABEL, ROLE_LABEL, TASK_TYPE_LABEL } from '../lib/labels'
import { hasRole } from '../lib/permissions'
import { useApp } from '../lib/store'
import type { Priority, Task, TaskType } from '../lib/types'
import { useAction } from '../lib/useAsync'
import { Button, Field, Modal } from './ui'

export default function TaskModal({ open, onClose, onSaved, familyId, familyName, task }:
  { open: boolean; onClose: () => void; onSaved: () => void; familyId?: string; familyName?: string; task?: Task }) {
  const users = useApp((s) => s.users)
  const { busy, act } = useAction()
  const [t, setT] = useState<Partial<Task>>(() => task ?? {
    type: familyId ? 'research' : 'general',
    title: familyName ? `بحث اجتماعي: ${familyName}` : '',
    priority: 'normal', family_id: familyId ?? null, assignee_id: null, due_at: null, details: null,
  })
  const up = (p: Partial<Task>) => setT((x) => ({ ...x, ...p }))
  const team = users.filter((u) => u.is_active && hasRole(u, 'researcher', 'distributor', 'supervisor', 'donor_officer'))

  const save = () => act(async () => {
    if (!t.title?.trim()) throw new Error('اكتب عنوان المهمة')
    if (!t.assignee_id) throw new Error('اختار مين هيعمل المهمة')
    await repo.saveTask({ ...t, title: t.title.trim() })
    onSaved(); onClose()
  }, task ? 'اتحفظت المهمة' : 'اتسندت المهمة')

  return (
    <Modal open={open} onClose={onClose} title={task ? 'تعديل مهمة' : 'إسناد مهمة'}
      footer={<><Button kind="primary" busy={busy} onClick={save}>{task ? 'حفظ' : 'إسناد المهمة'}</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="نوع المهمة">
          <select className="field" value={t.type} onChange={(e) => {
            const type = e.target.value as TaskType
            up({ type, ...(familyName && !task ? { title: `${TASK_TYPE_LABEL[type]}: ${familyName}` } : {}) })
          }}>
            {Object.entries(TASK_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="الأولوية">
          <select className="field" value={t.priority} onChange={(e) => up({ priority: e.target.value as Priority })}>
            {Object.entries(PRIORITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="العنوان" className="md:col-span-2"><input className="field" value={t.title ?? ''} onChange={(e) => up({ title: e.target.value })} /></Field>
        <Field label="مسندة لـ">
          <select className="field" value={t.assignee_id ?? ''} onChange={(e) => up({ assignee_id: e.target.value || null })}>
            <option value="">اختار</option>
            {team.map((u) => <option key={u.id} value={u.id}>{u.full_name} — {u.roles.map((r) => ROLE_LABEL[r.role]).filter((v, i, a) => a.indexOf(v) === i).join('، ')}</option>)}
          </select>
        </Field>
        <Field label="آخر ميعاد"><input type="date" className="field" value={t.due_at ?? ''} onChange={(e) => up({ due_at: e.target.value || null })} /></Field>
        <Field label="تفاصيل" className="md:col-span-2"><textarea className="field min-h-20" value={t.details ?? ''} onChange={(e) => up({ details: e.target.value || null })} /></Field>
      </div>
    </Modal>
  )
}

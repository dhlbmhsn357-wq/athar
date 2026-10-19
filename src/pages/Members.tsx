import clsx from 'clsx'
import { Copy, KeyRound, Pencil, Plus, RefreshCw, Search, UserPlus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Avatar, Button, Check, Chip, Empty, Field, Modal, PageHeader, Toggle } from '../components/ui'
import { normalizeUsername, passwordError, usernameError } from '../lib/accounts'
import { repo } from '../lib/db'
import { toLatinDigits } from '../lib/arabic'
import { DAYS, ROLE_LABEL, SKILLS } from '../lib/labels'
import { useApp } from '../lib/store'
import type { AppUser, Role, UserRole, Volunteer } from '../lib/types'
import { useAction, useAsync } from '../lib/useAsync'
import { DeleteButton, DeleteRecord } from '../components/DeleteRecord'

const ROLE_HINT: Record<Role, string> = {
  admin: 'كل الصلاحيات، والأعضاء، والإعدادات',
  committee: 'يصوّت على اعتماد الحالات ويشوف ملفاتها',
  supervisor: 'مسؤول عن منطقة: يسجّل ويسند مهام ويرفع للجنة',
  researcher: 'يزور الحالات ويسجّل البحث الميداني',
  distributor: 'يستلم كشف التوزيع ويسلّم المساعدات',
  donor_officer: 'يتابع المتبرعين والتعهدات (المرحلة ٢)',
  treasurer: 'الخزينة والصرف (المرحلة ٢)',
  auditor: 'يقرا كل حاجة ويراجع من غير تعديل',
}
const ROLE_ORDER: Role[] = ['committee', 'supervisor', 'researcher', 'distributor', 'donor_officer', 'treasurer', 'auditor', 'admin']

/** [Q4] عشوائية من المتصفح نفسه — Math.random مش آمنة لكلمات السر */
const genPassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'
  const bytes = new Uint32Array(10)
  crypto.getRandomValues(bytes)
  // رفض القيم اللي بتحصل منها انحيازة modulo
  const limit = Math.floor(0x100000000 / chars.length) * chars.length
  let out = ''
  let i = 0
  while (out.length < 10) {
    if (i >= bytes.length) { crypto.getRandomValues(bytes); i = 0 }
    const v = bytes[i++]
    if (v < limit) out += chars[v % chars.length]
  }
  return out
}
const rolesText = (u: AppUser) => u.roles.map((r) => ROLE_LABEL[r.role]).filter((v, i, a) => a.indexOf(v) === i)

export default function Members() {
  const { users, refreshRefs, user: me } = useApp()
  const vols = useAsync(() => repo.listVolunteers(), [])
  const [q, setQ] = useState('')
  const [role, setRole] = useState<Role | ''>('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<AppUser | null>(null)
  const [resetting, setResetting] = useState<AppUser | null>(null)
  const [deleting, setDeleting] = useState<AppUser | null>(null)

  const rows = useMemo(() => users
    .filter((u) => !q || u.full_name.includes(q.trim()) || u.username.includes(q.trim().toLowerCase()))
    .filter((u) => !role || u.roles.some((r) => r.role === role))
    .sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.full_name.localeCompare(b.full_name, 'ar')), [users, q, role])
  const active = users.filter((u) => u.is_active).length

  const done = async () => { await refreshRefs(); vols.reload() }

  return (
    <div>
      <PageHeader
        tour="page-members"
        title="الأعضاء"
        sub={`${active.toLocaleString('ar-EG')} عضو نشط${users.length > active ? ` · ${(users.length - active).toLocaleString('ar-EG')} موقوف` : ''}`}
        actions={<Button kind="primary" onClick={() => setAdding(true)}><UserPlus className="h-4 w-4" /> إضافة عضو</Button>}
      />

      <div className="mb-5 flex flex-wrap gap-2">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
          <input id="members-search" className="field pr-10" placeholder="ابحث بالاسم أو اسم المستخدم" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select id="members-role" className="field w-auto min-w-[10rem]" value={role} onChange={(e) => setRole(e.target.value as Role | '')} aria-label="الدور">
          <option value="">كل الأدوار</option>
          {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
      </div>

      {rows.length === 0 ? (
        <div className="card"><Empty title={users.length ? 'مفيش أعضاء مطابقين' : 'لسه مفيش أعضاء'} icon={<UserPlus className="h-5 w-5" />}
          action={!users.length && <Button kind="primary" onClick={() => setAdding(true)}>ضيف أول عضو</Button>} /></div>
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {rows.map((u) => (
            <li key={u.id} className={clsx('flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4', !u.is_active && 'bg-paper/60')}>
              <Avatar name={u.full_name} size={42} tone={u.is_active ? (u.roles.some((r) => r.role === 'admin') ? 'gold' : 'brand') : 'muted'} />
              <div className="min-w-0 flex-1 basis-40">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={clsx('font-semibold', !u.is_active && 'text-ink-faint')}>{u.full_name}</span>
                  {!u.is_active && <Chip tone="bad">موقوف</Chip>}
                </div>
                <div className="mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-ink-faint">
                  <bdi dir="ltr">@{u.username}</bdi>
                  {u.phone && <bdi dir="ltr" className="num">{u.phone}</bdi>}
                </div>
              </div>
              <div className="flex min-w-0 flex-[2] basis-48 flex-wrap gap-1.5">
                {rolesText(u).length ? rolesText(u).map((r) => <Chip key={r} tone={r === ROLE_LABEL.admin ? 'gold' : 'brand'}>{r}</Chip>) : <span className="text-[13px] text-ink-faint">من غير دور — مش هيشوف حاجة</span>}
              </div>
              <div className="flex gap-1">
                <Button kind="ghost" size="sm" onClick={() => setResetting(u)}><KeyRound className="h-4 w-4" /> كلمة السر</Button>
                <Button kind="secondary" size="sm" onClick={() => setEditing(u)}><Pencil className="h-3.5 w-3.5" /> تعديل</Button>
                {u.id !== me?.id && <DeleteButton onClick={() => setDeleting(u)} />}
              </div>
            </li>
          ))}
        </ul>
      )}

      {adding && <AddMember onClose={() => setAdding(false)} onDone={done} />}
      {editing && <EditMember user={editing} volunteer={vols.data?.find((v) => v.profile_id === editing.id)} onClose={() => setEditing(null)} onDone={done} />}
      {resetting && <ResetPassword user={resetting} onClose={() => setResetting(null)} />}
      {deleting && <DeleteRecord entity="member" id={deleting.id} name={deleting.full_name}
        onClose={() => setDeleting(null)} onDone={done} />}
    </div>
  )
}

// ---------- اختيار الأدوار ----------
function RolePicker({ value, onChange }: { value: UserRole[]; onChange: (r: UserRole[]) => void }) {
  const areas = useApp((s) => s.areas)
  const toggle = (r: Role) => onChange(value.some((x) => x.role === r) ? value.filter((x) => x.role !== r) : [...value, { role: r, area_id: null }])
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {ROLE_ORDER.map((r) => {
        const cur = value.find((x) => x.role === r)
        return (
          <div key={r} className={clsx('rounded-lg border p-3 transition-colors', cur ? 'border-brand bg-brand-tint/40' : 'border-line hover:border-line-strong')}>
            <Check checked={!!cur} onChange={() => toggle(r)}><span className="font-medium">{ROLE_LABEL[r]}</span></Check>
            <p className="mr-7 mt-1 text-xs text-ink-soft">{ROLE_HINT[r]}</p>
            {cur && r === 'supervisor' && (
              <select className="field mt-2 h-9 text-sm" value={cur.area_id ?? ''} aria-label="منطقة الإشراف"
                onChange={(e) => onChange(value.map((x) => (x.role === r ? { ...x, area_id: e.target.value || null } : x)))}>
                <option value="">كل المناطق</option>
                {areas.map((a) => <option key={a.id} value={a.id}>{a.parent_id ? `— ${a.name}` : a.name}</option>)}
              </select>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ---------- نسخ البيانات ----------
function CopyBox({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1800) }
    catch { const el = document.getElementById('cred-box'); if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r) } }
  }
  return (
    <div className="rounded-lg border border-line bg-paper p-4">
      <pre id="cred-box" className="whitespace-pre-wrap font-sans text-sm leading-7">{text}</pre>
      <Button size="sm" className="mt-3" onClick={copy}><Copy className="h-3.5 w-3.5" /> {copied ? 'اتنسخ' : 'نسخ البيانات'}</Button>
    </div>
  )
}

// ---------- إضافة عضو ----------
function AddMember({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const { busy, act } = useAction()
  const [f, setF] = useState({ full_name: '', username: '', password: genPassword(), phone: '' })
  const [roles, setRoles] = useState<UserRole[]>([])
  const [created, setCreated] = useState<string | null>(null)
  const up = (p: Partial<typeof f>) => setF({ ...f, ...p })

  const save = () => act(async () => {
    if (f.full_name.trim().length < 3) throw new Error('اكتب اسم العضو')
    const e = usernameError(f.username) ?? passwordError(f.password)
    if (e) throw new Error(e)
    if (!roles.length) throw new Error('اختار دور واحد على الأقل')
    await repo.createMember({ full_name: f.full_name, username: f.username, password: f.password, phone: f.phone.trim() || null, roles })
    await onDone()
    const url = location.href.split('#')[0]
    setCreated(`${f.full_name.trim()}\nاسم المستخدم: ${normalizeUsername(f.username)}\nكلمة السر: ${f.password}\nرابط الدخول: ${url}`)
  })

  if (created) {
    return (
      <Modal open onClose={onClose} title="العضو اتضاف" sub="ابعتله البيانات دي عشان يدخل. كلمة السر مش هتظهر تاني."
        footer={<><Button kind="primary" onClick={onClose}>تمام</Button><Button kind="ghost" onClick={() => { setCreated(null); setF({ full_name: '', username: '', password: genPassword(), phone: '' }); setRoles([]) }}><Plus className="h-4 w-4" /> عضو تاني</Button></>}>
        <CopyBox text={created} />
      </Modal>
    )
  }
  return (
    <Modal open onClose={onClose} title="إضافة عضو" sub="العضو هيدخل باسم المستخدم وكلمة السر دول" wide
      footer={<><Button kind="primary" busy={busy} onClick={save}>إضافة العضو</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-5">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="الاسم"><input id="add-name" className="field" value={f.full_name} onChange={(e) => up({ full_name: e.target.value })} /></Field>
          <Field label="التليفون"><input id="add-phone" className="field num" dir="ltr" inputMode="tel" value={f.phone} onChange={(e) => up({ phone: toLatinDigits(e.target.value) })} /></Field>
          <Field label="اسم المستخدم" hint="بالإنجليزي: حروف وأرقام ونقطة">
            <input id="add-username" className="field" dir="ltr" autoCapitalize="none" spellCheck={false} placeholder="yousef" value={f.username} onChange={(e) => up({ username: normalizeUsername(e.target.value) })} />
          </Field>
          <Field label="كلمة السر" hint="اتعملت تلقائيًا — تقدر تغيّرها">
            <div className="flex gap-2">
              <input id="add-password" className="field num" dir="ltr" value={f.password} onChange={(e) => up({ password: e.target.value })} />
              <Button type="button" kind="secondary" className="h-11 shrink-0" aria-label="كلمة سر جديدة" onClick={() => up({ password: genPassword() })}><RefreshCw className="h-4 w-4" /></Button>
            </div>
          </Field>
        </div>
        <div>
          <span className="label">الأدوار</span>
          <RolePicker value={roles} onChange={setRoles} />
        </div>
      </div>
    </Modal>
  )
}

// ---------- تعديل عضو ----------
function EditMember({ user, volunteer, onClose, onDone }: { user: AppUser; volunteer?: Volunteer; onClose: () => void; onDone: () => Promise<void> }) {
  const me = useApp((s) => s.user)!
  const { busy, act } = useAction()
  const [f, setF] = useState({ full_name: user.full_name, phone: user.phone ?? '', is_active: user.is_active })
  const [roles, setRoles] = useState<UserRole[]>(user.roles)
  const [v, setV] = useState({ skills: volunteer?.skills ?? [], has_car: volunteer?.has_car ?? false, available_days: volunteer?.available_days ?? [], notes: volunteer?.notes ?? '' })
  const self = user.id === me.id

  const save = () => act(async () => {
    await repo.updateMember(user.id, { full_name: f.full_name, phone: f.phone.trim() || null, is_active: f.is_active, roles })
    const changedVol = volunteer || v.skills.length || v.available_days.length || v.has_car || v.notes
    if (changedVol) await repo.saveVolunteer({ id: volunteer?.id, profile_id: user.id, skills: v.skills, has_car: v.has_car, available_days: v.available_days, notes: v.notes || null })
    await onDone(); onClose()
  }, 'اتحفظت بيانات العضو')

  return (
    <Modal open onClose={onClose} title={user.full_name} sub={<bdi dir="ltr">@{user.username}</bdi>} wide
      footer={<><Button kind="primary" busy={busy} onClick={save}>حفظ</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      <div className="space-y-6">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="الاسم"><input id="edit-name" className="field" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
          <Field label="التليفون"><input id="edit-phone" className="field num" dir="ltr" value={f.phone} onChange={(e) => setF({ ...f, phone: toLatinDigits(e.target.value) })} /></Field>
        </div>
        <div>
          <span className="label">الأدوار</span>
          <RolePicker value={roles} onChange={setRoles} />
        </div>
        <div className="rounded-lg border border-line p-4">
          <div className="mb-3 text-sm font-semibold">بيانات التطوع</div>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-x-5 gap-y-2.5">
              {SKILLS.map((s) => (
                <Check key={s} checked={v.skills.includes(s)} onChange={(on) => setV({ ...v, skills: on ? [...v.skills, s] : v.skills.filter((x) => x !== s), ...(s === 'عنده عربية' ? { has_car: on } : {}) })}>{s}</Check>
              ))}
            </div>
            <div>
              <span className="label">الأيام المتاحة</span>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((d, i) => {
                  const on = v.available_days.includes(i)
                  return (
                    <button key={d} type="button" aria-pressed={on} onClick={() => setV({ ...v, available_days: on ? v.available_days.filter((x) => x !== i) : [...v.available_days, i] })}
                      className={clsx('rounded-full border px-3 py-1 text-[13px] transition-colors', on ? 'border-brand bg-brand text-white' : 'border-line text-ink-soft hover:border-line-strong')}>{d}</button>
                  )
                })}
              </div>
            </div>
            <Field label="ملاحظات"><input id="edit-notes" className="field" value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} /></Field>
          </div>
        </div>
        {!self && (
          <div className="flex items-center justify-between gap-4 rounded-lg border border-line p-4">
            <div>
              <div className="text-sm font-semibold">الحساب نشط</div>
              <div className="text-xs text-ink-soft">لو وقفته مش هيقدر يدخل، وبياناته وسجله بيفضلوا محفوظين.</div>
            </div>
            <Toggle checked={f.is_active} onChange={(x) => setF({ ...f, is_active: x })} label="" />
          </div>
        )}
      </div>
    </Modal>
  )
}

// ---------- تغيير كلمة السر ----------
function ResetPassword({ user, onClose }: { user: AppUser; onClose: () => void }) {
  const { busy, act } = useAction()
  const [pw, setPw] = useState(genPassword())
  const [done, setDone] = useState(false)
  const save = () => act(async () => { await repo.resetPassword(user.id, pw); setDone(true) })
  return (
    <Modal open onClose={onClose} title="تغيير كلمة السر" sub={user.full_name}
      footer={done ? <Button kind="primary" onClick={onClose}>تمام</Button> : <><Button kind="primary" busy={busy} onClick={save}>تغيير كلمة السر</Button><Button kind="ghost" onClick={onClose}>إلغاء</Button></>}>
      {done ? <CopyBox text={`اسم المستخدم: ${user.username}\nكلمة السر الجديدة: ${pw}`} /> : (
        <Field label="كلمة السر الجديدة" hint="٦ حروف أو أرقام على الأقل">
          <div className="flex gap-2">
            <input id="reset-password" className="field num" dir="ltr" value={pw} onChange={(e) => setPw(e.target.value)} />
            <Button type="button" className="h-11 shrink-0" aria-label="كلمة سر جديدة" onClick={() => setPw(genPassword())}><RefreshCw className="h-4 w-4" /></Button>
          </div>
        </Field>
      )}
    </Modal>
  )
}

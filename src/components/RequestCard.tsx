import clsx from 'clsx'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { repo } from '../lib/db'
import { dateTime, VOTE_LABEL } from '../lib/labels'
import { can, hasRole } from '../lib/permissions'
import { useApp, userName } from '../lib/store'
import type { ApprovalRequest, VoteChoice } from '../lib/types'
import { useAction } from '../lib/useAsync'
import { Button, Chip, Field, Modal } from './ui'

/** طلب معروض على اللجنة: عداد الأصوات + التصويت */
export default function RequestCard({ req, onChange, showLink = true }: { req: ApprovalRequest; onChange: () => void; showLink?: boolean }) {
  const user = useApp((s) => s.user)!
  const { busy, act } = useAction()
  const mine = req.votes.find((v) => v.member_id === user.id)
  const [note, setNote] = useState(mine?.note ?? '')
  const [choosing, setChoosing] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [reason, setReason] = useState('')
  const canWithdraw = req.status === 'open' && (hasRole(user, 'admin') || req.opened_by === user.id)
  const yes = req.votes.filter((v) => v.vote === 'approve').length
  const no = req.votes.filter((v) => v.vote === 'reject').length
  const open = req.status === 'open'

  const vote = (v: VoteChoice) => act(async () => {
    if (v !== 'approve' && !note.trim()) throw new Error(v === 'reject' ? 'اكتب سبب الرفض' : 'اكتب إيه اللي محتاج استيضاح')
    await repo.castVote(req.id, v, note.trim())
    setChoosing(false)
    onChange()
  }, `اتسجّل صوتك: ${VOTE_LABEL[v]}`)

  return (
    <article className={clsx('card overflow-hidden', req.is_urgent && open && '!border-gold/60 ring-4 ring-gold/10')}>
      <div className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {req.is_urgent && <Chip tone="gold">عاجل</Chip>}
              {showLink && req.entity_type === 'family'
                ? <Link to={`/families/${req.entity_id}`} className="font-semibold hover:text-brand">{req.title}</Link>
                : <span className="font-semibold">{req.title}</span>}
            </div>
            <div className="mt-0.5 text-xs text-ink-faint">رفعه {userName(req.opened_by)} · {dateTime(req.created_at)}</div>
          </div>
          {canWithdraw && <Button kind="ghost" size="sm" onClick={() => setWithdrawing(true)}>سحب الطلب</Button>}
          {!open && <Chip tone={req.status === 'approved' ? 'ok' : 'bad'}>{req.status === 'approved' ? 'اتعتمد' : req.status === 'rejected' ? 'اترفض' : 'اتسحب'}</Chip>}
        </div>

        {req.summary && <p className="mt-3 text-sm text-ink">{req.summary}</p>}

        {/* عداد النصاب: مربع لكل صوت مطلوب */}
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs text-ink-soft">
            <span>الموافقات</span>
            <span className="num">{yes.toLocaleString('ar-EG')} من {req.required_votes.toLocaleString('ar-EG')} مطلوبة{no ? ` · ${no.toLocaleString('ar-EG')} رفض` : ''}</span>
          </div>
          <div className="mt-1.5 flex gap-1" aria-hidden>
            {Array.from({ length: Math.min(req.required_votes, 20) }).map((_, i) => (
              <span key={i} className={clsx('h-2 flex-1 rounded-full', i < yes ? 'bg-ok' : 'bg-line')} />
            ))}
          </div>
        </div>

        {req.votes.length > 0 && (
          <ul className="mt-3 space-y-1 text-sm">
            {req.votes.map((v) => (
              <li key={v.member_id} className="flex flex-wrap gap-x-2">
                <span className={clsx('font-medium', v.vote === 'approve' ? 'text-ok' : v.vote === 'reject' ? 'text-bad' : 'text-gold-ink')}>{VOTE_LABEL[v.vote]}</span>
                <span className="text-ink-soft">{userName(v.member_id)}</span>
                {v.note && <span className="text-ink">— {v.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {open && can.vote(user) && (
        <div className="border-t border-line bg-paper/70 px-5 py-4">
          {mine && !choosing ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>صوّتّ: <b>{VOTE_LABEL[mine.vote]}</b></span>
              <Button kind="ghost" onClick={() => setChoosing(true)}>غيّر صوتك</Button>
            </div>
          ) : (
            <div className="space-y-2">
              <input className="field" placeholder="ملاحظة (لازمة مع الرفض أو الاستيضاح)" value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <Button kind="ok" busy={busy} onClick={() => vote('approve')}>موافق</Button>
                <Button kind="danger" disabled={busy} onClick={() => vote('reject')}>رافض</Button>
                <Button disabled={busy} onClick={() => vote('clarify')}>محتاج استيضاح</Button>
              </div>
            </div>
          )}
        </div>
      )}
      <Modal open={withdrawing} onClose={() => setWithdrawing(false)} title="سحب الطلب من اللجنة"
        sub={req.title}
        footer={<>
          <Button kind="danger" busy={busy} onClick={() => act(async () => {
            await repo.withdrawRequest(req.id, reason.trim()); setWithdrawing(false); onChange()
          }, 'اتسحب الطلب')}>سحب الطلب</Button>
          <Button kind="ghost" onClick={() => setWithdrawing(false)}>رجوع</Button>
        </>}>
        <div className="space-y-3 text-sm">
          <p>الحالة هترجع «قيد البحث» والأصوات اللي اتسجلت هتتحفظ في السجل. تقدر ترفعها تاني بعد ما تستكمل الناقص.</p>
          <Field label="سبب السحب"><input className="field" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        </div>
      </Modal>
    </article>
  )
}

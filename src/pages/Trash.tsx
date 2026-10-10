import { RotateCcw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button, Chip, Empty, ErrorBox, Field, Loading, Modal, PageHeader } from '../components/ui'
import { repo } from '../lib/db'
import { date } from '../lib/labels'
import { useAction, useAsync } from '../lib/useAsync'
import type { DeletableEntity, DeletedRecord } from '../lib/types'

const KIND: Record<DeletableEntity, string> = {
  family: 'حالة', donor: 'متبرع', member: 'عضو', volunteer: 'متطوع',
  task: 'مهمة', assessment: 'بحث ميداني', area: 'منطقة', document: 'مستند', category: 'تصنيف',
  aid_plan: 'خطة مساعدة', item: 'صنف',
}

/**
 * سلة المحذوفات. كل حذف في المنصة ناعم — السطر بيفضل في القاعدة
 * وبيختفي من الشاشات بس — فالصفحة دي هي طريق الرجوع.
 */
export default function Trash() {
  const { data, loading, error, reload } = useAsync(() => repo.listDeleted(), [])
  const { busy, act } = useAction()
  const [restoring, setRestoring] = useState<string | null>(null)
  const [purging, setPurging] = useState<DeletedRecord | null>(null)
  const [confirmText, setConfirmText] = useState('')

  const restore = (r: DeletedRecord) => {
    setRestoring(r.row_id)
    act(async () => {
      await repo.restoreRecord(r.entity, r.row_id)
      reload()
    }, 'رجع مكانه').finally(() => setRestoring(null))
  }

  return (
    <div>
      <PageHeader
        tour="page-trash"
        title="سلة المحذوفات"
        sub={data?.length ? `${data.length.toLocaleString('ar-EG')} سجل متحذوف ينفع يرجع` : 'كل حاجة اتحذفت ينفع ترجع من هنا'}
      />

      {loading && !data ? <Loading rows={4} />
        : error ? <ErrorBox text={error} retry={reload} />
        : !data?.length ? (
          <div className="card">
            <Empty title="السلة فاضية" icon={<Trash2 className="h-5 w-5" />}>
              مفيش حاجة متحذوفة. أي حذف في المنصة بيوصل هنا الأول.
            </Empty>
          </div>
        ) : (
          <ul className="card divide-y divide-line overflow-hidden">
            {data.map((r) => (
              <li key={`${r.entity}-${r.row_id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="flex flex-wrap items-center gap-2">
                    <Chip>{KIND[r.entity]}</Chip>
                    <span className="font-medium">{r.label}</span>
                  </div>
                  <p className="mt-1 text-[13px] text-ink-soft">{r.note}</p>
                  <p className="mt-0.5 text-[12px] text-ink-faint">
                    حذفه {r.deleted_by_name ?? 'غير معروف'} · {date(r.deleted_at)}
                  </p>
                </div>
                <div className="flex gap-1">
                  <Button kind="secondary" size="sm" busy={busy && restoring === r.row_id} onClick={() => restore(r)}>
                    <RotateCcw className="h-3.5 w-3.5" /> رجّعه
                  </Button>
                  <Button kind="ghost" size="sm" className="text-bad hover:bg-bad/10 hover:text-bad"
                    onClick={() => { setPurging(r); setConfirmText('') }}>
                    مسح نهائي
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

      <p className="mt-4 text-[13px] text-ink-faint">
        الحذف العادي بيخفي السجل من الشاشات بس — بيفضل في القاعدة عشان سجل التدقيق
        والحسابات يفضلوا متطابقين. و«مسح نهائي» بيشيله من القاعدة خالص ومفيش رجعة،
        وأي سجل عليه حركة فلوس مابيتمسحش نهائي أبدًا.
      </p>

      {purging && (
        <Modal open onClose={() => setPurging(null)} title="مسح نهائي" sub={purging.label}
          footer={<>
            <Button kind="danger" busy={busy} disabled={confirmText.trim() !== 'مسح'}
              onClick={() => act(async () => {
                await repo.purgeRecord(purging.entity, purging.row_id)
                setPurging(null); reload()
              }, 'اتمسح نهائي')}>
              مسح نهائي
            </Button>
            <Button kind="ghost" onClick={() => setPurging(null)}>رجوع</Button>
          </>}>
          <div className="space-y-3 text-sm">
            <p className="rounded-lg bg-bad-tint px-3 py-2 text-bad">
              السجل ده هيتشال من قاعدة البيانات خالص — <b>مفيش رجوع</b>، ومش هيظهر في أي
              تقرير أو سجل بعد كده.
            </p>
            <p className="text-ink-soft">
              لو انت بس مش عايزه يظهر في الشاشات، سيبه في السلة — ده أأمن.
            </p>
            <Field label="اكتب «مسح» عشان تأكّد">
              <input className="field" autoFocus value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
    </div>
  )
}

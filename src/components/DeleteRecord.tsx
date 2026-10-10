import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { repo } from '../lib/db'
import { useAction } from '../lib/useAsync'
import type { DeletableEntity } from '../lib/types'
import { Button, Field, Modal } from './ui'

/** الكلام اللي بيتقال للمدير قبل ما يحذف — لكل نوع حاجته */
const WARN: Record<DeletableEntity, string> = {
  family: 'الحالة هتختفي من كل الشاشات والكشوف، والرقم القومي بتاعها هيترجع متاح.',
  donor: 'المتبرع هيختفي من كشف التحصيل وتعهده الشهري هيقف، فمش هيتولّدله استحقاق الشهر الجاي. التبرعات اللي اتسجلت منه بتفضل في الحسابات زي ما هي.',
  member: 'العضو هيتوقف فورًا ومش هيقدر يدخل ولا يشوف أي بيانات. شغله القديم وتصويته في اللجنة بيفضلوا مسجّلين.',
  volunteer: 'المتطوع هيختفي من كشف المتطوعين. حسابه نفسه مش هيتأثر.',
  task: 'المهمة هتختفي من كشوف المهام.',
  assessment: 'البحث الميداني هيختفي من ملف الحالة، ودرجة الاحتياج هتتحسب من غيره.',
  area: 'المنطقة هتختفي من القوايم. مينفعش تحذفها وفيها حالات أو مناطق تحتها.',
  document: 'المستند هيختفي من الملف، والرابط بتاعه مابقاش يفتح.',
  category: 'التصنيف هيختفي من قوايم التصنيف والبحث. مينفعش تحذفه وفيه حالات متصنّفة بيه.',
  aid_plan: 'خطة المساعدة هتختفي باستحقاقاتها. لو فيه مساعدات اتسلّمت، أوقفها بدل ما تحذفها.',
  item: 'الصنف هيختفي من المخزن. مينفعش تحذفه ولسه فيه كمية — اصرفها الأول.',
}

const TITLE: Record<DeletableEntity, string> = {
  family: 'حذف الحالة', donor: 'حذف المتبرع', member: 'حذف العضو', volunteer: 'حذف المتطوع',
  task: 'حذف المهمة', assessment: 'حذف البحث', area: 'حذف المنطقة', document: 'حذف المستند',
  category: 'حذف التصنيف', aid_plan: 'حذف خطة المساعدة', item: 'حذف الصنف',
}

/**
 * نافذة حذف واحدة لكل الأنواع. الحذف ناعم — السجل بيروح لسلة
 * المحذوفات وينفع المدير يرجّعه، والسبب إلزامي وبيتسجّل معاه.
 */
export function DeleteRecord({ entity, id, name, onClose, onDone }: {
  entity: DeletableEntity
  id: string
  /** الاسم اللي بيتعرض في العنوان */
  name: string
  onClose: () => void
  /** بيتنادى بعد الحذف — لإعادة التحميل أو الخروج من الصفحة */
  onDone?: () => void
}) {
  const { busy, act } = useAction()
  const [note, setNote] = useState('')

  const del = () => act(async () => {
    if (!note.trim()) throw new Error('اكتب سبب الحذف')
    await repo.deleteRecord(entity, id, note.trim())
    onClose()
    onDone?.()
  }, 'اتحذف وراح لسلة المحذوفات')

  return (
    <Modal open onClose={onClose} title={TITLE[entity]} sub={name}
      footer={<>
        <Button kind="danger" busy={busy} onClick={del}><Trash2 className="h-4 w-4" /> حذف</Button>
        <Button kind="ghost" onClick={onClose}>رجوع</Button>
      </>}>
      <div className="space-y-3 text-sm">
        <p>{WARN[entity]}</p>
        <p className="rounded-lg bg-brand-tint px-3 py-2 text-brand-dark">
          الحذف مش نهائي — السجل بيروح لسلة المحذوفات في الإعدادات وينفع ترجّعه في أي وقت.
        </p>
        <Field label="سبب الحذف" hint="بيتسجّل باسمك وبتاريخه">
          <input className="field" autoFocus value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Modal>
  )
}

/** زرار الحذف الصغير اللي بيفتح النافذة */
export function DeleteButton({ onClick, label = 'حذف' }: { onClick: () => void; label?: string }) {
  return (
    <Button kind="ghost" size="sm" className="text-bad hover:bg-bad/10 hover:text-bad" onClick={onClick}>
      <Trash2 className="h-3.5 w-3.5" /> {label}
    </Button>
  )
}

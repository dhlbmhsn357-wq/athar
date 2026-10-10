import { useState } from 'react'
import RequestCard from '../components/RequestCard'
import { Check, Empty, ErrorBox, Loading, PageHeader, Tabs } from '../components/ui'
import { repo } from '../lib/db'
import { can } from '../lib/permissions'
import { useApp } from '../lib/store'
import { useAsync } from '../lib/useAsync'

export default function Committee() {
  const { user, settings } = useApp()
  const [tab, setTab] = useState<'open' | 'closed'>('open')
  const [onlyMine, setOnlyMine] = useState(false)
  const { data, loading, error, reload } = useAsync(() => repo.listRequests(tab), [tab])
  const size = useAsync(() => repo.committeeSize(), [])

  const q = settings?.quorum
  const rule = q && (q.mode === 'count'
    ? `الحالة العادية محتاجة ${q.normal.toLocaleString('ar-EG')} موافقات، والعاجلة ${q.urgent.toLocaleString('ar-EG')}`
    : `الحالة العادية محتاجة ${q.normal.toLocaleString('ar-EG')}٪ من الأعضاء، والعاجلة ${q.urgent.toLocaleString('ar-EG')}٪`)
  const rows = (data ?? []).filter((r) => !onlyMine || !r.votes.some((v) => v.member_id === user!.id))

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader tour="page-committee" title="اللجنة" sub={<>{size.data !== null && <>{size.data.toLocaleString('ar-EG')} عضو · </>}{rule}</>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'open', label: 'مستني تصويت' }, { id: 'closed', label: 'اتقرر' }]} />
      {tab === 'open' && can.vote(user) && (
        <div className="mb-4"><Check checked={onlyMine} onChange={setOnlyMine}>اللي لسه ما صوّتّش عليها بس</Check></div>
      )}
      {error && <ErrorBox text={error} retry={reload} />}
      {loading && !data && <Loading />}
      {data && rows.length === 0 && (
        <div className="card">
          <Empty title={tab === 'open' ? 'مفيش طلبات مستنية' : 'مفيش قرارات لسه'}>
            {tab === 'open' ? 'الحالات بتترفع للجنة من صفحة الحالة بعد البحث الميداني.' : undefined}
          </Empty>
        </div>
      )}
      <div className="space-y-4">
        {rows.map((r) => <RequestCard key={r.id} req={r} onChange={reload} />)}
      </div>
    </div>
  )
}

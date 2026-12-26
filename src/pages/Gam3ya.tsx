import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { Empty, ErrorBox, Loading, PageHeader } from '@/components/common'
import { Gam3yaCard } from '@/components/gam3ya/Gam3yaCard'
import { Gam3yaForm } from '@/components/gam3ya/Gam3yaForm'
import { ReceiveDialog } from '@/components/ReceiveDialog'
import { Button } from '@/components/ui/button'
import { gam3yaProgress, today } from '@/lib/calculations'
import { db, fetchAll, run, useBasics, useQuery } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { useUrlView, withParam } from '@/lib/urlView'
import type { Gam3ya, Transaction } from '@/types'

export default function Gam3yaPage() {
  const { t } = usePrefs()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useUrlView(['active', 'ended'] as const, 'active')
  const [editing, setEditing] = useState<Gam3ya | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [paying, setPaying] = useState<Transaction | null>(null)
  const basics = useBasics()
  const list = useQuery(async () => {
    const q = db().from('gam3ya').select('*')
    const [g, tx] = await Promise.all([
      view === 'active' ? q.eq('status', 'active') : q.neq('status', 'active').order('updated_at', { ascending: false }),
      fetchAll(() => db().from('transactions').select('*').eq('source_type', 'gam3ya')),
    ])
    const error = g.error ?? tx.error
    if (error) return { data: null, error }
    return { data: { items: (g.data ?? []) as Gam3ya[], txns: (tx.data ?? []) as Transaction[] }, error: null }
  }, [view])

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams((p) => withParam(p, 'new', '', ''), { replace: true })
  }

  const cancel = async (g: Gam3ya) => {
    if (!confirm(t('gam.confirmCancel'))) return
    try {
      await run(db().rpc('save_gam3ya', { g: { ...g, status: 'cancelled' } }))
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const remove = async (g: Gam3ya) => {
    if (!confirm(t('common.confirmDelete'))) return
    try {
      await run(db().from('gam3ya').delete().eq('id', g.id))
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const d = list.data
  const b = basics.data
  const now = today()
  const cards = (d?.items ?? [])
    .map((g) => ({ g, p: gam3yaProgress(g, d!.txns, now) }))
    .sort((x, y) => (view === 'active' ? (x.p.next?.date ?? '9999').localeCompare(y.p.next?.date ?? '9999') : 0))

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.gam3ya')}>
        <Button onClick={() => setEditing('new')} disabled={!b || !d}><Plus />{t('gam.add')}</Button>
      </PageHeader>

      <div className="flex gap-1">
        {(['active', 'ended'] as const).map((v) => (
          <Button key={v} size="sm" variant={view === v ? 'default' : 'outline'} onClick={() => setView(v)}>{t(`gam.${v}`)}</Button>
        ))}
      </div>

      {(list.error || basics.error) && (
        <ErrorBox message={(list.error ?? basics.error)!} onRetry={() => { list.reload(); basics.reload() }} />
      )}
      {!d ? (!(list.error || basics.error) && <Loading />) : cards.length === 0 ? (
        <Empty>{t('gam.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {cards.map(({ g, p }) => (
            <Gam3yaCard key={g.id} gam3ya={g} progress={p} onPay={setPaying} onEdit={() => setEditing(g)}
              onCancel={() => cancel(g)} onDelete={() => remove(g)} />
          ))}
        </ul>
      )}

      {b && d && shown && (
        <Gam3yaForm
          gam3ya={shown === 'new' ? null : shown}
          transactions={shown === 'new' ? [] : d.txns.filter((x) => x.source_id === shown.id)}
          baseCurrency={b.settings.base_currency}
          onClose={close}
          onSaved={() => { close(); list.reload() }}
        />
      )}
      {paying && (
        <ReceiveDialog tx={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); list.reload() }} />
      )}
    </div>
  )
}

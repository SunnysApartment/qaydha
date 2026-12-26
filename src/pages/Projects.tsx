import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { Plus } from 'lucide-react'
import { Empty, ErrorBox, Loading, Money, PageHeader } from '@/components/common'
import { ProjectForm } from '@/components/projects/ProjectForm'
import { ProjectRow } from '@/components/projects/ProjectRow'
import { StopProjectDialog } from '@/components/projects/StopProjectDialog'
import { ReceiveDialog } from '@/components/ReceiveDialog'
import { Button } from '@/components/ui/button'
import { toBase } from '@/lib/calculations'
import { db, run, useBasics, useQuery } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { loadProjects } from '@/lib/projects'
import { useUrlView, withParam } from '@/lib/urlView'
import type { Project, ProjectStatus, ProjectType, Transaction } from '@/types'

const CLOSED: ProjectStatus[] = ['paid', 'cancelled']

/** Salla and Freelance share one table and one page; `type` picks the view. */
export default function Projects({ type }: { type: ProjectType }) {
  const { t } = usePrefs()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useUrlView(['open', 'closed'] as const, 'open')
  const [editing, setEditing] = useState<Project | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [receiving, setReceiving] = useState<Transaction | null>(null)
  const [stopping, setStopping] = useState<Project | null>(null)
  const basics = useBasics()
  const list = useQuery(() => {
    // Every project, Salla ones from before included: Salla work is freelance work now.
    const q = db().from('projects').select('*')
    return loadProjects(view === 'open'
      ? q.not('status', 'in', `(${CLOSED.join(',')})`).order('due_date', { nullsFirst: false })
      : q.in('status', CLOSED).order('actual_payment_date', { ascending: false, nullsFirst: false }))
  }, [type, view])

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams((p) => withParam(p, 'new', '', ''), { replace: true })
  }

  const remove = async (p: Project) => {
    if (!confirm(t('common.confirmDelete'))) return
    try {
      await run(db().from('projects').delete().eq('id', p.id))
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }

  const d = list.data
  const b = basics.data
  const clientName = (id: string | null) => d?.clients.find((c) => c.id === id)?.name
  const pending = b && d && view === 'open'
    ? Object.values(d.installments).flat()
        .filter((i) => i.status === 'planned' || i.status === 'pending')
        .reduce((s, i) => s + (toBase(Number(i.amount), i.currency, b.settings.base_currency, b.rates) ?? 0), 0)
    : null

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t(type === 'salla' ? 'nav.salla' : 'nav.freelance')}>
        <Button onClick={() => setEditing('new')} disabled={!b || !d}><Plus />{t('proj.add')}</Button>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          {(['open', 'closed'] as const).map((v) => (
            <Button key={v} size="sm" variant={view === v ? 'default' : 'outline'} onClick={() => setView(v)}>
              {t(v === 'open' ? 'proj.open' : 'proj.closed')}
            </Button>
          ))}
        </div>
        {b && pending !== null && (
          <div className="text-sm text-muted-foreground">
            {t('dashboard.pendingPayments')}: <Money amount={pending} currency={b.settings.base_currency} className="font-medium text-foreground" />
          </div>
        )}
      </div>

      {(list.error || basics.error) && (
        <ErrorBox message={(list.error ?? basics.error)!} onRetry={() => { list.reload(); basics.reload() }} />
      )}
      {!d ? (!(list.error || basics.error) && <Loading />) : d.projects.length === 0 ? (
        <Empty>{t('proj.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {d.projects.map((p) => (
            <ProjectRow key={p.id} project={p} installments={d.installments[p.id] ?? []} clientName={clientName(p.client_id)}
              onReceive={setReceiving} onEdit={() => setEditing(p)} onStop={() => setStopping(p)} onDelete={() => remove(p)} />
          ))}
        </ul>
      )}

      {b && d && shown && (
        <ProjectForm
          project={shown === 'new' ? null : shown}
          installments={shown === 'new' ? [] : d.installments[shown.id] ?? []}
          clients={d.clients}
          baseCurrency={b.settings.base_currency}
          onClose={close}
          onSaved={() => { close(); list.reload() }}
        />
      )}
      {stopping && <StopProjectDialog project={stopping} onClose={() => setStopping(null)} onDone={() => { setStopping(null); list.reload() }} />}
      {receiving && (
        <ReceiveDialog tx={receiving} onClose={() => setReceiving(null)} onDone={() => { setReceiving(null); list.reload() }} />
      )}
    </div>
  )
}

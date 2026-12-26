import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { AlertTriangle, Plus } from 'lucide-react'
import { Day, Empty, ErrorBox, Loading, Money, PageHeader } from '@/components/common'
import { ClientForm } from '@/components/clients/ClientForm'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { clientBalances, today } from '@/lib/calculations'
import { db, fetchAll, useBasics, useQuery } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { useUrlView, withParam } from '@/lib/urlView'
import type { Client, Project, Transaction } from '@/types'

export default function Clients() {
  const { t } = usePrefs()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const showAdd = adding || !!params.get('new')
  const [search, setSearch] = useState('')
  const [shown, setShown] = useUrlView(['active', 'archived'] as const, 'active')
  const archived = shown === 'archived'
  const basics = useBasics()
  const data = useQuery(async () => {
    const [c, p, i, k] = await Promise.all([
      db().from('clients').select('*').eq('archived', archived).order('name'),
      db().from('projects').select('id, client_id'),
      fetchAll(() => db().from('transactions').select('*').eq('type', 'income').in('source_type', ['salla', 'freelance']).neq('status', 'cancelled')),
      db().from('tasks').select('client_id').eq('completed', false).not('client_id', 'is', null),
    ])
    const error = c.error ?? p.error ?? i.error ?? k.error
    if (error) return { data: null, error }
    return {
      data: {
        clients: (c.data ?? []) as Client[],
        projects: (p.data ?? []) as Pick<Project, 'id' | 'client_id'>[],
        installments: (i.data ?? []) as Transaction[],
        todos: (k.data ?? []) as { client_id: string }[],
      },
      error: null,
    }
  }, [archived])

  const close = () => {
    setAdding(false)
    if (params.get('new')) setParams((p) => withParam(p, 'new', '', ''), { replace: true })
  }

  const error = basics.error ?? data.error
  if (error) return <ErrorBox message={error} onRetry={() => { basics.reload(); data.reload() }} />
  if (!basics.data || !data.data) return <Loading />

  const base = basics.data.settings.base_currency
  const { byClient, missingRates } = clientBalances({
    projects: data.data.projects, transactions: data.data.installments, base, rates: basics.data.rates, today: today(),
  })
  const todoCount: Record<string, number> = {}
  for (const x of data.data.todos) todoCount[x.client_id] = (todoCount[x.client_id] ?? 0) + 1
  const q = search.trim().toLowerCase()
  // Whoever owes the most first.
  const rows = data.data.clients
    .filter((c) => !q || c.name.toLowerCase().includes(q))
    .sort((a, b) => (byClient[b.id]?.expected ?? 0) - (byClient[a.id]?.expected ?? 0) || a.name.localeCompare(b.name))

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.clients')}>
        <Button onClick={() => setAdding(true)}><Plus />{t('client.add')}</Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <Input type="search" className="max-w-xs" placeholder={t('client.search')} aria-label={t('client.search')}
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button size="sm" variant={archived ? 'default' : 'outline'} onClick={() => setShown(archived ? 'active' : 'archived')}>{t('client.showArchived')}</Button>
      </div>

      {missingRates.length > 0 && (
        <Link to="/settings" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-4 shrink-0" />
          {t('dashboard.missingRates').replace('{x}', missingRates.join(', '))}
        </Link>
      )}

      {rows.length === 0 ? (
        <Empty>{t('client.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {rows.map((c) => {
            const b = byClient[c.id]
            return (
              <li key={c.id}>
                <Link to={`/work/clients/${c.id}`} className="flex items-center gap-3 p-3 hover:bg-muted/50">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{c.name}</div>
                    <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      {todoCount[c.id] ? <span>{todoCount[c.id]} {t('client.openTodos')}</span> : null}
                      {b?.nextDue && <span>{t('client.nextDue')} <Day date={b.nextDue} /></span>}
                    </div>
                  </div>
                  {b && b.overdue > 0 && <Badge variant="destructive">{t('dashboard.overdue')}</Badge>}
                  {b && b.expected > 0 && <Money amount={b.expected} currency={base} className="text-sm font-medium" />}
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      {showAdd && (
        <ClientForm client={null} baseCurrency={base} onClose={close}
          onSaved={(id) => { close(); navigate(`/work/clients/${id}`) }} />
      )}
    </div>
  )
}

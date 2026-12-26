import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { AlertTriangle, Archive, ArrowLeft, Check, Mail, MessageCircle, Pencil, Plus, Store, Trash2 } from 'lucide-react'
import { Day, Empty, ErrorBox, Loading, Money, PendingMark } from '@/components/common'
import { ClientForm } from '@/components/clients/ClientForm'
import { ProjectForm } from '@/components/projects/ProjectForm'
import { ProjectRow } from '@/components/projects/ProjectRow'
import { StopProjectDialog } from '@/components/projects/StopProjectDialog'
import { ReceiveDialog } from '@/components/ReceiveDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { canDeleteClient, unsentTasksFor } from '@/lib/clientDelete'
import { clientBalances, today } from '@/lib/calculations'
import { whatsappLink } from '@/lib/contact'
import { db, run, useBasics, useQuery } from '@/lib/data'
import { applyPending } from '@/lib/outbox'
import { usePrefs } from '@/lib/prefs'
import { loadProjects } from '@/lib/projects'
import { taskRow, tickChange } from '@/lib/rows'
import { save, useOutbox } from '@/lib/sync'
import { cn } from '@/lib/utils'
import type { Client, Project, Task, Transaction } from '@/types'

export default function ClientDetail() {
  const { id = '' } = useParams()
  const { t } = usePrefs()
  const basics = useBasics()
  const outbox = useOutbox()
  const navigate = useNavigate()
  const [editingClient, setEditingClient] = useState(false)
  const [editingProject, setEditingProject] = useState<Project | 'new' | null>(null)
  const [receiving, setReceiving] = useState<Transaction | null>(null)
  const [stopping, setStopping] = useState<Project | null>(null)
  const [todo, setTodo] = useState('')
  const [error, setError] = useState<string | null>(null)
  const data = useQuery(async () => {
    const c = await db().from('clients').select('*').eq('id', id).maybeSingle()
    if (c.error) return { data: null, error: c.error }
    const [projects, tasks, allTasks] = await Promise.all([
      loadProjects(db().from('projects').select('*').eq('client_id', id).order('created_at', { ascending: false })),
      db().from('tasks').select('*').eq('client_id', id).eq('completed', false).order('due_date', { nullsFirst: false }),
      db().from('tasks').select('id').eq('client_id', id),
    ])
    const err = projects.error ?? tasks.error ?? allTasks.error
    if (err || !projects.data) return { data: null, error: err }
    return {
      data: { client: c.data as Client | null, ...projects.data, tasks: (tasks.data ?? []) as Task[], taskCount: (allTasks.data ?? []).length },
      error: null,
    }
  }, [id])

  const act = async (fn: () => PromiseLike<unknown>) => {
    setError(null)
    try {
      await fn()
      data.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const loadError = basics.error ?? data.error
  if (loadError) return <ErrorBox message={loadError} onRetry={() => { basics.reload(); data.reload() }} />
  if (!basics.data || !data.data) return <Loading />
  const d = data.data
  const back = (
    <Link to="/work/clients" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4 rtl:rotate-180" />{t('client.back')}
    </Link>
  )
  if (!d.client) return <div className="flex flex-col gap-4">{back}<Empty>{t('client.notFound')}</Empty></div>
  const client = d.client
  const todos = applyPending(d.tasks, outbox, 'tasks', (r) => !r.completed && r.client_id === client.id)

  const base = basics.data.settings.base_currency
  const now = today()
  const allInstallments = Object.values(d.installments).flat()
  const cb = clientBalances({ projects: d.projects, transactions: allInstallments, base, rates: basics.data.rates, today: now })
  const balance = cb.byClient[client.id] ?? { received: 0, expected: 0, overdue: 0, nextDue: null }
  const wa = whatsappLink(client.phone)
  const canDelete = canDeleteClient({ projects: d.projects.length, tasks: d.taskCount, unsentTasks: unsentTasksFor(outbox, client.id) })
  const storeHref = client.store_url && (/^https?:\/\//.test(client.store_url) ? client.store_url : `https://${client.store_url}`)

  const addTodo = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const title = todo.trim()
    if (!title) return
    setTodo('')
    const id = crypto.randomUUID()
    act(() => save({ table: 'tasks', op: 'insert', rowId: id, values: { title, client_id: client.id }, row: taskRow(id, { title, client_id: client.id }) }))
  }

  const removeProject = (p: Project) => {
    if (confirm(t('common.confirmDelete'))) act(() => run(db().from('projects').delete().eq('id', p.id)))
  }

  const removeClient = async () => {
    if (!confirm(t('common.confirmDelete'))) return
    setError(null)
    try {
      await run(db().from('clients').delete().eq('id', client.id))
      navigate('/work/clients')
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const stats = [
    { label: t('client.received'), value: balance.received, tone: '' },
    { label: t('client.expected'), value: balance.expected, tone: '' },
    { label: t('client.overdue'), value: balance.overdue, tone: balance.overdue > 0 ? 'text-destructive' : '' },
  ]

  return (
    <div className="flex flex-col gap-6">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold">{client.name}</h1>
          {client.archived && <Badge variant="outline">{t('client.archived')}</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {wa && (
            <Button asChild variant="outline" size="sm">
              <a href={wa} target="_blank" rel="noreferrer"><MessageCircle />{t('client.whatsapp')}</a>
            </Button>
          )}
          {storeHref && (
            <Button asChild variant="ghost" size="icon-sm" aria-label={t('client.store')}>
              <a href={storeHref} target="_blank" rel="noreferrer"><Store /></a>
            </Button>
          )}
          {client.email && (
            <Button asChild variant="ghost" size="icon-sm" aria-label={t('client.email')}>
              <a href={`mailto:${client.email}`}><Mail /></a>
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label={t('client.edit')} onClick={() => setEditingClient(true)}><Pencil /></Button>
          <Button variant="ghost" size="sm"
            onClick={() => act(() => run(db().from('clients').update({ archived: !client.archived }).eq('id', client.id)))}>
            <Archive />{t(client.archived ? 'client.unarchive' : 'client.archive')}
          </Button>
          <Button variant="destructive" size="sm" disabled={!canDelete}
            aria-describedby={canDelete ? undefined : 'client-delete-hint'} onClick={removeClient}>
            <Trash2 />{t('client.delete')}
          </Button>
        </div>
      </div>
      {!canDelete && <p id="client-delete-hint" className="text-sm text-muted-foreground">{t('client.cantDelete')}</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {stats.map((s) => (
          <div key={s.label} className="rounded-lg border bg-card p-3">
            <div className="text-xs text-muted-foreground">{s.label}</div>
            <Money amount={s.value} currency={base} className={cn('mt-1 block text-base font-semibold', s.tone)} />
          </div>
        ))}
      </div>

      {cb.missingRates.length > 0 && (
        <Link to="/settings" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="size-4 shrink-0" />
          {t('dashboard.missingRates').replace('{x}', cb.missingRates.join(', '))}
        </Link>
      )}
      {error && <ErrorBox message={error} />}

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">{t('client.projects')}</h2>
          <Button size="sm" variant="outline" onClick={() => setEditingProject('new')}><Plus />{t('add.project')}</Button>
        </div>
        {d.projects.length === 0 ? <Empty>{t('client.noProjects')}</Empty> : (
          <ul className="divide-y rounded-lg border bg-card">
            {d.projects.map((p) => (
              <ProjectRow key={p.id} project={p} installments={d.installments[p.id] ?? []}
                onReceive={setReceiving} onEdit={() => setEditingProject(p)} onStop={() => setStopping(p)} onDelete={() => removeProject(p)} />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">{t('client.todos')}</h2>
        <form onSubmit={addTodo}>
          <Input value={todo} onChange={(e) => setTodo(e.target.value)} placeholder={t('client.addTodo')} aria-label={t('client.addTodo')} />
        </form>
        {todos.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('client.noTodos')}</p>
        ) : (
          <ul className="divide-y rounded-lg border bg-card">
            {todos.map((task) => (
              <li key={task.id} className="flex items-center gap-3 p-3 text-sm">
                <button type="button" aria-label={t('task.complete')}
                  onClick={() => act(() => save(tickChange(task)))}
                  className="relative flex size-5 shrink-0 items-center justify-center rounded-full border before:absolute before:-inset-3 transition-colors hover:border-primary">
                  <Check className="size-3 opacity-0 hover:opacity-50" />
                </button>
                <span className="min-w-0 flex-1 truncate">{task.title}</span>
                <PendingMark row={task} />
                {task.due_date && (
                  <span className={cn('text-xs', task.due_date < now ? 'text-destructive' : 'text-muted-foreground')}>
                    <Day date={task.due_date} />
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {client.notes && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">{t('common.notes')}</h2>
          <p className="whitespace-pre-line rounded-lg border bg-card p-3 text-sm">{client.notes}</p>
        </section>
      )}

      {editingClient && (
        <ClientForm client={client} baseCurrency={base} onClose={() => setEditingClient(false)}
          onSaved={() => { setEditingClient(false); data.reload() }} />
      )}
      {editingProject && (
        <ProjectForm
          project={editingProject === 'new' ? null : editingProject}
          installments={editingProject === 'new' ? [] : d.installments[editingProject.id] ?? []}
          clients={d.clients}
          defaultClientId={client.id}
          baseCurrency={base}
          onClose={() => setEditingProject(null)}
          onSaved={() => { setEditingProject(null); data.reload() }}
        />
      )}
      {stopping && <StopProjectDialog project={stopping} onClose={() => setStopping(null)} onDone={() => { setStopping(null); data.reload() }} />}
      {receiving && (
        <ReceiveDialog tx={receiving} onClose={() => setReceiving(null)} onDone={() => { setReceiving(null); data.reload() }} />
      )}
    </div>
  )
}

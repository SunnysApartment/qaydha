import { useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Check, Pencil, Plus, Repeat, RotateCcw, Trash2 } from 'lucide-react'
import { Day, Empty, ErrorBox, Field, Loading, PageHeader, PendingMark, str } from '@/components/common'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { TranslationKey } from '@/i18n/en'
import { today } from '@/lib/calculations'
import { db, useQuery } from '@/lib/data'
import { applyPending } from '@/lib/outbox'
import { usePrefs } from '@/lib/prefs'
import { taskRow, tickChange } from '@/lib/rows'
import { save, useOutbox } from '@/lib/sync'
import { cn } from '@/lib/utils'
import { useUrlView, withParam } from '@/lib/urlView'
import { PRIORITIES, TASK_FREQUENCIES, type Priority, type Task, type TaskFrequency } from '@/types'

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 }

function repeatLabel(t: (k: TranslationKey) => string, f: TaskFrequency, n: number) {
  if (f === 'once') return null
  return n === 1 ? t(`cycle.${f}`) : `${t('rec.every')} ${n} ${t(`unit.${f}`)}`
}

/** Undo: back to not completed (an update, so it can wait offline like any other change). */
const reopen = (task: Task) => ({
  table: 'tasks' as const, op: 'update' as const, rowId: task.id,
  values: { completed: false, completed_at: null }, row: { ...task, completed: false, completed_at: null },
})

export default function Tasks() {
  const { t } = usePrefs()
  const [params, setParams] = useSearchParams()
  const [view, setView] = useUrlView(['open', 'done'] as const, 'open')
  const [editing, setEditing] = useState<Task | 'new' | null>(null)
  // ?new=1 opens the form even when this page is already open (the + menu).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [error, setError] = useState<string | null>(null)
  const list = useQuery(() => {
    const q = db().from('tasks').select('*').eq('completed', view === 'done')
    return view === 'open'
      ? q.order('due_date', { nullsFirst: false })
      : q.order('completed_at', { ascending: false }).limit(50)
  }, [view])
  const clients = useQuery(() => db().from('clients').select('id, name, archived').order('name'))
  const clientList = (clients.data ?? []) as { id: string; name: string; archived: boolean }[]
  const clientName = (cid: string | null) => clientList.find((c) => c.id === cid)?.name

  const close = () => {
    setEditing(null)
    if (params.get('new')) setParams((p) => withParam(p, 'new', '', ''), { replace: true })
  }

  const act = async (fn: () => PromiseLike<unknown>) => {
    setError(null)
    try {
      await fn()
      list.reload()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const remove = (task: Task) => {
    if (confirm(t('common.confirmDelete'))) act(() => save({ table: 'tasks', op: 'delete', rowId: task.id }))
  }

  const now = today()
  const outbox = useOutbox()
  const rows = applyPending((list.data ?? []) as Task[], outbox, 'tasks', (r) => r.completed === (view === 'done'))
  // Undated open tasks sort last; same day → higher priority first.
  if (view === 'open') {
    rows.sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority])
  }
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))] as string[]

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.tasks')}>
        <Button onClick={() => setEditing('new')}><Plus />{t('task.add')}</Button>
      </PageHeader>

      <div className="flex gap-1">
        {(['open', 'done'] as const).map((v) => (
          <Button key={v} size="sm" variant={view === v ? 'default' : 'outline'} onClick={() => setView(v)}>
            {t(v === 'open' ? 'task.open' : 'task.done')}
          </Button>
        ))}
      </div>

      {(list.error || error) && <ErrorBox message={(list.error ?? error)!} onRetry={list.reload} />}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        list.error ? null : <Empty>{t(view === 'open' ? 'task.empty' : 'task.doneEmpty')}</Empty>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {rows.map((task) => {
            const overdue = !task.completed && !!task.due_date && task.due_date < now
            const isToday = task.due_date === now
            const repeat = repeatLabel(t, task.frequency, task.interval)
            return (
              <li key={task.id} className="flex items-center gap-3 p-3">
                <button
                  type="button"
                  aria-label={t(task.completed ? 'task.reopen' : 'task.complete')}
                  onClick={() => act(() => save(task.completed ? reopen(task) : tickChange(task)))}
                  className={cn(
                    'relative flex size-5 shrink-0 items-center justify-center rounded-full border before:absolute before:-inset-3 transition-colors hover:border-primary',
                    task.completed && 'border-primary bg-primary text-primary-foreground',
                  )}
                >
                  {task.completed ? <Check className="size-3" /> : null}
                </button>
                <div className="min-w-0 flex-1">
                  <div className={cn('flex items-center gap-2 text-sm font-medium', task.completed && 'text-muted-foreground line-through')}>
                    <span className="truncate">{task.title}</span>
                    <PendingMark row={task} />
                    {task.priority === 'high' && !task.completed && <Badge variant="destructive">{t('priority.high')}</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                    {task.due_date && (
                      <span className={cn(overdue && 'font-medium text-destructive', isToday && 'font-medium text-foreground')}>
                        {overdue ? `${t('dashboard.overdue')} · ` : ''}{isToday ? t('task.today') : <Day date={task.due_date} />}
                      </span>
                    )}
                    {repeat && <span className="inline-flex items-center gap-1"><Repeat className="size-3" />{repeat}</span>}
                    {task.category && <span>· {task.category}</span>}
                    {task.client_id && clientName(task.client_id) && (
                      <Link to={`/work/clients/${task.client_id}`} className="hover:underline">· {clientName(task.client_id)}</Link>
                    )}
                  </div>
                </div>
                <div className="flex">
                  {task.completed ? (
                    <Button variant="ghost" size="icon-sm" aria-label={t('task.reopen')}
                      onClick={() => act(() => save(reopen(task)))}>
                      <RotateCcw />
                    </Button>
                  ) : (
                    <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(task)}><Pencil /></Button>
                  )}
                  <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={() => remove(task)}><Trash2 /></Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {shown && (
        <TaskForm
          task={shown === 'new' ? null : shown}
          categories={categories}
          clients={clientList}
          onClose={close}
          onSaved={() => { close(); list.reload() }}
        />
      )}
    </div>
  )
}

function TaskForm({ task, categories, clients, onClose, onSaved }: {
  task: Task | null
  categories: string[]
  clients: { id: string; name: string; archived: boolean }[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [frequency, setFrequency] = useState<TaskFrequency>(task?.frequency ?? 'once')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const due = str(f, 'due_date')
    if (frequency !== 'once' && !due) return setError(`${t('task.repeat')}: ${t('common.date')}`)
    const payload = {
      title: String(f.get('title')).trim(),
      due_date: due,
      frequency,
      interval: frequency === 'once' ? 1 : Number(f.get('interval')),
      // Moving the date re-anchors the schedule.
      ...(task?.due_date === due ? {} : { anchor_date: due }),
      priority: f.get('priority') as Priority,
      category: str(f, 'category'),
      client_id: str(f, 'client_id'),
      notes: str(f, 'notes'),
    }
    setSaving(true)
    try {
      const id = task?.id ?? crypto.randomUUID()
      await save(task
        ? { table: 'tasks', op: 'update', rowId: id, values: payload, row: { ...task, ...payload } }
        : { table: 'tasks', op: 'insert', rowId: id, values: payload, row: taskRow(id, payload) })
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{task ? t('task.edit') : t('task.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('task.title')} htmlFor="title" className="col-span-2">
            <Input id="title" name="title" required autoFocus defaultValue={task?.title} />
          </Field>
          <Field label={t('common.date')} htmlFor="due_date">
            <Input id="due_date" name="due_date" type="date" required={frequency !== 'once'} defaultValue={task?.due_date ?? ''} />
          </Field>
          <Field label={t('common.priority')} htmlFor="priority">
            <NativeSelect id="priority" name="priority" defaultValue={task?.priority ?? 'medium'} className="w-full">
              {PRIORITIES.map((p) => <NativeSelectOption key={p} value={p}>{t(`priority.${p}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('task.repeat')} htmlFor="frequency">
            <NativeSelect id="frequency" value={frequency} onChange={(e) => setFrequency(e.target.value as TaskFrequency)} className="w-full">
              {TASK_FREQUENCIES.map((fr) => <NativeSelectOption key={fr} value={fr}>{t(`cycle.${fr}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          {frequency !== 'once' ? (
            <Field label={`${t('rec.every')} (${t(`unit.${frequency}`)})`} htmlFor="interval">
              <Input id="interval" name="interval" type="number" min="1" max="365" step="1" required defaultValue={task?.interval ?? 1} />
            </Field>
          ) : <div />}
          <Field label={t('common.category')} htmlFor="category">
            <Input id="category" name="category" list="task-categories" defaultValue={task?.category ?? ''} />
            <datalist id="task-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label={t('proj.client')} htmlFor="client_id">
            <NativeSelect id="client_id" name="client_id" defaultValue={task?.client_id ?? ''} className="w-full">
              <NativeSelectOption value="">{t('common.none')}</NativeSelectOption>
              {clients.filter((c) => !c.archived || c.id === task?.client_id).map((c) => (
                <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
            <Textarea id="notes" name="notes" rows={2} defaultValue={task?.notes ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

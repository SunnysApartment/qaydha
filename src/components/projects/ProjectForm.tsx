import { useState, type FormEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { CurrencyOptions, Field, Money, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { buildSchedule, scheduleDifference, today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import {
  OPEN_PROJECT_STATUSES, PROJECT_STATUSES,
  type Client, type Currency, type Project, type ProjectStatus, type Transaction,
} from '@/types'

const NEW_CLIENT = '__new__'
type Row = { key: string; label: string; amount: string; due_date: string }

/** Quick project form: client, title, total, deadline. Installments come from the client's terms until edited. */
export function ProjectForm({ project, installments, clients, defaultClientId, baseCurrency, onClose, onSaved }: {
  project: Project | null
  installments: Transaction[]
  clients: Client[]
  defaultClientId?: string
  baseCurrency: Currency
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const receivedSum = installments.filter((i) => i.status === 'completed').reduce((s, i) => s + Number(i.amount), 0)
  const startClient = clients.find((c) => c.id === (project?.client_id ?? defaultClientId))
  const [clientId, setClientId] = useState(project?.client_id ?? defaultClientId ?? '')
  const [newClientName, setNewClientName] = useState('')
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'in_progress')
  const [total, setTotal] = useState(project ? String(project.amount) : '')
  const [currency, setCurrency] = useState<Currency>(project?.currency ?? startClient?.currency ?? baseCurrency)
  const [start, setStart] = useState(project?.start_date ?? today())
  const [deadline, setDeadline] = useState(project?.due_date ?? '')
  const [rows, setRows] = useState<Row[]>(() =>
    installments
      .filter((i) => i.status === 'planned' || i.status === 'pending')
      .map((i) => ({ key: i.id, label: i.description?.split(' · ')[0] ?? '', amount: String(i.amount), due_date: i.date })))
  // Saved active projects keep their rows; new projects and leads follow the client's terms until edited.
  const [rowsTouched, setRowsTouched] = useState(!!project && OPEN_PROJECT_STATUSES.includes(project.status))
  const [more, setMore] = useState(!!project)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const client = clients.find((c) => c.id === clientId)
  const committed = OPEN_PROJECT_STATUSES.includes(status)
  const auto: Row[] = buildSchedule({
    total: Number(total) - receivedSum,
    terms: client?.payment_terms ?? 'deposit',
    depositPercent: client?.deposit_percent ?? 50,
    start,
    deadline: deadline || null,
    labels: { deposit: t('inst.deposit'), final: t('inst.final'), full: t('inst.full') },
  }).map((r, i) => ({ key: `auto-${i}`, label: r.label, amount: String(r.amount), due_date: r.due_date }))
  const shown = rowsTouched ? rows : auto
  const diff = scheduleDifference(Number(total), receivedSum, shown)
  const statuses = PROJECT_STATUSES.filter((s) => s !== 'paid' || project?.status === 'paid')

  const edit = (next: Row[]) => {
    setRows(next)
    setRowsTouched(true)
  }
  const setRow = (i: number, patch: Partial<Row>) => edit(shown.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  const pickClient = (id: string) => {
    setClientId(id)
    const c = clients.find((x) => x.id === id)
    if (!project && c) setCurrency(c.currency)
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    if (committed && shown.some((r) => !(Number(r.amount) > 0) || !r.due_date)) return setError(t('proj.rowInvalid'))
    if (committed && diff !== 0) return setError(t('proj.diff').replace('{x}', String(diff)))
    setError(null)
    setSaving(true)
    try {
      let cid = clientId === NEW_CLIENT ? '' : clientId
      if (clientId === NEW_CLIENT) {
        const created = await run<{ id: string }>(db().from('clients').insert({ name: newClientName.trim(), currency }).select('id').single())
        cid = created!.id
      }
      await run(db().rpc('save_project', {
        p: {
          id: project?.id ?? '', type: project?.type ?? 'freelance', client_id: cid, title: String(f.get('title')).trim(), amount: Number(total), currency,
          start_date: start, due_date: deadline, status,
          store: str(f, 'store') ?? '', description: str(f, 'description') ?? '', notes: str(f, 'notes') ?? '',
        },
        installments: committed
          ? shown.map((r) => ({ label: r.label.trim() || t('inst.payment'), amount: Number(r.amount), due_date: r.due_date }))
          : [],
      }))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{project ? t('proj.edit') : t('proj.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('proj.client')} htmlFor="client" className="col-span-2">
            <NativeSelect id="client" value={clientId} onChange={(e) => pickClient(e.target.value)} className="w-full">
              <NativeSelectOption value="">{t('common.none')}</NativeSelectOption>
              {clients.filter((c) => !c.archived || c.id === clientId).map((c) => (
                <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>
              ))}
              <NativeSelectOption value={NEW_CLIENT}>{t('proj.newClient')}</NativeSelectOption>
            </NativeSelect>
          </Field>
          {clientId === NEW_CLIENT && (
            <Field label={t('proj.newClientName')} htmlFor="new_client" className="col-span-2">
              <Input id="new_client" required value={newClientName} onChange={(e) => setNewClientName(e.target.value)} />
            </Field>
          )}
          <Field label={t('proj.title')} htmlFor="title" className="col-span-2">
            <Input id="title" name="title" required autoFocus defaultValue={project?.title} />
          </Field>
          <Field label={`${t('common.total')} (${currency})`} htmlFor="total">
            <Input id="total" type="number" inputMode="decimal" step="0.01" min="0.01" required value={total} onChange={(e) => setTotal(e.target.value)} />
          </Field>
          <Field label={t('proj.dueDate')} htmlFor="due_date">
            <Input id="due_date" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </Field>

          {committed && (
            <div className="col-span-2 flex flex-col gap-2 rounded-md border p-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{t('proj.schedule')}{client ? ` · ${t(`terms.${client.payment_terms}`)}` : ''}</span>
                {receivedSum > 0 && <span>{t('proj.received')}: <Money amount={receivedSum} currency={currency} /></span>}
              </div>
              {shown.map((r, i) => (
                <div key={r.key} className="grid grid-cols-[6rem_minmax(0,1fr)_auto] items-center gap-2 border-t pt-2 sm:grid-cols-[1fr_6rem_8.5rem_auto] sm:border-t-0 sm:pt-0">
                  <Input className="col-span-3 sm:col-span-1" aria-label={t('proj.instLabel')} value={r.label} onChange={(e) => setRow(i, { label: e.target.value })} />
                  <Input aria-label={t('common.amount')} type="number" inputMode="decimal" step="0.01" min="0.01" value={r.amount}
                    onChange={(e) => setRow(i, { amount: e.target.value })} />
                  <Input aria-label={t('common.date')} type="date" value={r.due_date} onChange={(e) => setRow(i, { due_date: e.target.value })} />
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={t('common.delete')}
                    onClick={() => edit(shown.filter((_, j) => j !== i))}><X /></Button>
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="button" variant="ghost" size="sm"
                  onClick={() => edit([...shown, {
                    key: crypto.randomUUID(), label: t('inst.payment'), amount: String(Math.max(diff, 0)), due_date: deadline || start,
                  }])}>
                  <Plus />{t('proj.addInstallment')}
                </Button>
                {diff !== 0 && <span className="text-xs text-destructive">{t('proj.diff').replace('{x}', String(diff))}</span>}
              </div>
            </div>
          )}

          <button type="button" className="col-span-2 text-start text-sm text-muted-foreground underline-offset-4 hover:underline"
            onClick={() => setMore(!more)}>
            {t(more ? 'proj.fewer' : 'proj.more')}
          </button>
          {/* Hidden, not unmounted: collapsed fields must still be submitted so edits don't wipe them. */}
          <div className={cn('col-span-2 grid grid-cols-2 gap-3', !more && 'hidden')}>
            <Field label={t('common.status')} htmlFor="status">
              <NativeSelect id="status" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}
                disabled={project?.status === 'paid'} className="w-full">
                {statuses.map((s) => <NativeSelectOption key={s} value={s}>{t(`pstatus.${s}`)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
            <Field label={t('proj.startDate')} htmlFor="start_date">
              <Input id="start_date" type="date" required value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label={t('common.currency')} htmlFor="currency">
              <NativeSelect id="currency" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}
                disabled={receivedSum > 0} className="w-full">
                <CurrencyOptions current={currency} />
              </NativeSelect>
            </Field>
            <Field label={t('proj.store')} htmlFor="store" className="col-span-2">
              <Input id="store" name="store" defaultValue={project?.store ?? ''} />
            </Field>
            <Field label={t('common.description')} htmlFor="description" className="col-span-2">
              <Textarea id="description" name="description" rows={2} defaultValue={project?.description ?? ''} />
            </Field>
            <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
              <Textarea id="notes" name="notes" rows={2} defaultValue={project?.notes ?? ''} />
            </Field>
          </div>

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

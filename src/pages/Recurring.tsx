import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Check, ChevronDown, HandCoins, History, Pencil, Plus, Trash2 } from 'lucide-react'
import {
  CategorySelect, CurrencySelect, Day, Empty, ErrorBox, Field, Loading, Money, PageHeader, str,
} from '@/components/common'
import { AdvanceLine, SalaryAdvances } from '@/components/loans/SalaryAdvances'
import { PayRecurringDialog } from '@/components/PayRecurringDialog'
import { GroupDialog } from '@/components/recurring/GroupDialog'
import { HomeBills } from '@/components/recurring/HomeBills'
import { LeaveJobDialog } from '@/components/recurring/LeaveJobDialog'
import { PastPayments } from '@/components/recurring/PastPayments'
import { PersonChip, PersonSelect } from '@/components/PersonSelect'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { countText } from '@/i18n/count'
import type { TranslationKey } from '@/i18n/en'
import { earnedFrom, isPastJob, monthlyCost, payOn, recurringTotals, round2, statusKey, today } from '@/lib/calculations'
import { db, fetchAll, run, useBasics, useQuery } from '@/lib/data'
import { personForSave, rowPerson } from '@/lib/family'
import { advancesOf, loanStatus, takeOffs } from '@/lib/loans'
import { billTitle, groupNames, groupPayload, groupRows, joinCurrencyProblem, joinKindProblem, payTogether, recurringType, sharedOf } from '@/lib/recurringGroups'
import { owedOn, useOwed } from '@/lib/owed'
import { usePeople } from '@/lib/people'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'
import { useAdvances, useWallets } from '@/lib/walletData'
import {
  END_REASONS, RECURRING_STATUSES, type Category, type Currency, type EndReason, type Frequency, type Person, type RecurringItem,
  type RecurringKind, type Transaction,
} from '@/types'

const FREQUENCIES: Frequency[] = ['monthly', 'yearly', 'weekly', 'daily']

function cycleLabel(t: (k: TranslationKey) => string, f: Frequency, n: number) {
  if (n === 1) return t(`cycle.${f}`)
  if (f === 'monthly' && n === 3) return t('cycle.quarterly')
  if (f === 'monthly' && n === 6) return t('cycle.semiannual')
  return `${t('rec.every')} ${n} ${t(`unit.${f}`)}`
}

/** The Personal/Work/Home filter lives in `?kind=` so old Tools/Subscriptions links and the + menu can preselect it. */
export default function Recurring({ title }: { title: TranslationKey }) {
  const { t, lang } = usePrefs()
  const [params, setParams] = useSearchParams()
  // Bills or Income (recurring salaries), kept in ?type=income so the Calendar and Income page can open it there;
  // ?type=home is the Home Bills tab, which has its own rows and form
  const home = params.get('type') === 'home'
  const showType: RecurringItem['type'] = params.get('type') === 'income' ? 'income' : 'expense'
  // Home (what the household shares, like Netflix) is for bills only
  const kinds: RecurringKind[] = showType === 'expense' ? ['personal', 'work', 'home'] : ['personal', 'work']
  const kindParam = params.get('kind')
  const filter: RecurringKind | 'all' = kinds.find((k) => k === kindParam) ?? 'all'
  const setView = (k: RecurringKind | 'all', type: RecurringItem['type'] | 'home') =>
    setParams({ ...(k === 'all' || type === 'home' ? {} : { kind: k }), ...(type === 'expense' ? {} : { type }) }, { replace: true })
  const pickFilter = (k: RecurringKind | 'all') => setView(k, showType)
  const [editing, setEditing] = useState<RecurringItem | 'new' | null>(null)
  const [history, setHistory] = useState<RecurringItem | null>(null)
  // ?new=1 opens the form even when Recurring is already open (the + menu's Add subscription / Add work tool).
  const shown = editing ?? (params.get('new') ? 'new' : null)
  const [paying, setPaying] = useState<RecurringItem | null>(null)
  // a salary's advances window, and what's needed for it (Income only)
  const [advancing, setAdvancing] = useState<RecurringItem | null>(null)
  const advances = useAdvances(showType === 'income')
  // a salary's Delete asks whether you left the job; the past jobs show what each one paid you
  const [leaving, setLeaving] = useState<RecurringItem | null>(null)
  const [showPast, setShowPast] = useState(false)
  const lines = useQuery(async () => (showType === 'income'
    ? await fetchAll<Transaction>(() => db().from('transactions').select('*').eq('type', 'income').eq('source_type', 'recurring').eq('status', 'completed'))
    : { data: [], error: null }), [showType])
  const wallets = useWallets()
  // the group shown open, the group an item is being added to, and the group being edited
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [addTo, setAddTo] = useState<RecurringItem | null>(null)
  const [groupEditing, setGroupEditing] = useState<RecurringItem | null>(null)
  const basics = useBasics()
  const { people } = usePeople()
  const list = useQuery(() => db().from('recurring_items').select('*').order('status').order('next_due_date'))
  const waiting = useOwed()

  const close = () => {
    setEditing(null)
    setAddTo(null)
    if (params.get('new')) pickFilter(filter) // drops ?new=1 but keeps the filter
  }

  const act = async (question: string, send: () => Parameters<typeof run>[0]) => {
    if (!confirm(question)) return
    try {
      await run(send())
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    }
  }
  const remove = (r: RecurringItem) => act(t('common.confirmDelete'), () => db().from('recurring_items').delete().eq('id', r.id))
  // Past payments stay in Expenses: they don't depend on the bill.
  const removeGroup = (name: string) =>
    act(t('rec.confirmDeleteGroup').replace('{x}', name), () => db().from('recurring_items').delete().eq('group_name', name))

  // Filtered here, not in the request: one saved copy serves All, Personal and Work offline.
  const all = (list.data ?? []) as RecurringItem[]
  const shownRows = all.filter((r) => recurringType(r) === showType && (filter === 'all' || r.kind === filter))
  const rows = shownRows.filter((r) => !isPastJob(r))
  const past = shownRows.filter(isPastJob)
  // what's charged to a bill sits under it, unless the filter hides that bill or either is in a group
  const under = (r: RecurringItem) => !r.group_name && rows.some((x) => x.id !== r.id && !x.group_name && x.id === payTogether(r, all).bill.id)
  const b = basics.data
  const now = today()
  const monthlyTotal = b ? recurringTotals(rows, showType, b.settings.base_currency, b.rates) : 0

  const billRow = (r: RecurringItem) => {
    const { bill, charges: together } = payTogether(r, all)
    const charged = bill.id !== r.id // paid with the bill it's on: no date or button of its own
    const charges = charged ? [] : together // what sits under this row: nothing under one that is itself charged
    const owed = charged ? [] : owedOn(r, waiting.owed) // what services taken off this bill still owe on it
    const owes = waiting.owed.find((x) => x.source_id === r.id)
    const nested = rows.filter((x) => charges.includes(x) && under(x))
    const overdue = r.status === 'active' && r.next_due_date < now
    const A = advances.data
    // a salary in the main currency can have advances: what they take off its next payday shows under it. A paused or
    // ended one keeps its Advance button while an advance on it is still open, so that advance stays reachable.
    const openAdvance = !!A && advancesOf(r.id, A.loans).some((l) => !loanStatus(l, A.payments, now).closed)
    const salary = r.type === 'income' && b && r.currency === b.settings.base_currency && (r.status === 'active' || openAdvance)
    const left = isPastJob(r)
    const earned = left ? earnedFrom(r.id, (lines.data ?? []) as Transaction[]) : null
    return (
      <li key={r.id} className={cn('flex flex-wrap items-center gap-3 p-3', r.status !== 'active' && !left && 'opacity-60')}>
        <div className="min-w-0 flex-1">
          {/* the labels wrap under a long name instead of squeezing it away on small phones */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
            <span className="truncate">{r.name}</span>
            {filter === 'all' && r.kind !== 'personal' && <Badge variant="secondary">{t(`rec.kind.${r.kind}`)}</Badge>}
            <PersonChip people={people} personId={r.person_id} />
            {r.status !== 'active' && <Badge variant="outline">{t(r.end_reason ? `job.reason.${r.end_reason}` : statusKey(r.type, r.status))}</Badge>}
          </div>
          <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            <span>{cycleLabel(t, r.frequency, r.interval)}</span>
            {(r.provider || r.plan) && <span>· {[r.provider, r.plan].filter(Boolean).join(' ')}</span>}
            {charged && <span>· {t('rec.chargedToRow').replace('{x}', billTitle(bill))}</span>}
            {r.status === 'active' && !charged && (
              <span className={cn(overdue && 'font-medium text-destructive')}>
                · {overdue ? t('dashboard.overdue') : t('rec.nextDue')} <Day date={r.next_due_date} />
              </span>
            )}
            {left && r.end_date && <span>· {t('job.lastDay')} <Day date={r.end_date} /></span>}
          </div>
          {owed.map((x) => (
            <div key={x.id} className="text-xs text-muted-foreground">
              {t('rec.stillOwedOn')} {x.description} <Money amount={x.amount} currency={x.currency} className="whitespace-nowrap font-medium text-foreground" />
            </div>
          ))}
          {owes && (
            <div className="text-xs text-muted-foreground">
              {t('rec.owesRow').replace('{x}', billTitle(all.find((x) => x.id === owes.on_bill) ?? r))} <Money amount={owes.amount} currency={owes.currency} className="whitespace-nowrap font-medium text-foreground" />
            </div>
          )}
          {charges.length + owed.length > 0 && (
            <div className="text-xs text-muted-foreground">
              {t('rec.wholeBill')} <Money amount={round2([...charges, ...owed].reduce((n, c) => n + Number(c.amount), Number(r.amount)))} currency={r.currency} className="whitespace-nowrap font-medium text-foreground" />
            </div>
          )}
          {r.status === 'active' && payOn(r, r.next_due_date) !== Number(r.amount) && (
            <div className="text-xs text-muted-foreground">
              {t('rec.firstPay')} <Money amount={payOn(r, r.next_due_date)} currency={r.currency} className="whitespace-nowrap font-medium text-foreground" />
            </div>
          )}
          {earned && (
            <div className="text-xs text-muted-foreground">
              {t('job.received')} <Money amount={earned.total} currency={r.currency} className="whitespace-nowrap font-medium text-foreground" />
              {' · '}<span className="whitespace-nowrap"><Day date={earned.from} /> – <Day date={r.end_date ?? earned.from} /></span>
            </div>
          )}
          {salary && A && r.status === 'active' && (
            <AdvanceLine off={takeOffs(r, [r.next_due_date], A.loans, A.payments, now)[0]} amount={payOn(r, r.next_due_date)} currency={r.currency} />
          )}
        </div>
        <div className="text-end">
          <Money amount={r.amount} currency={r.currency} className="whitespace-nowrap text-sm font-medium" />
          {!(r.frequency === 'monthly' && r.interval === 1) && (
            <div className="text-xs text-muted-foreground">
              <Money amount={monthlyCost(r)} currency={r.currency} /> {t('rec.perMonth')}
            </div>
          )}
        </div>
        <div className={cn('flex flex-wrap', (r.status === 'active' || left) && 'basis-full justify-end sm:basis-auto')}>
          {salary && (
            // on the smallest phones only its icon shows, so the row's buttons stay on one line
            <Button variant="ghost" size="sm" title={t('inc.advance')} disabled={!A || !wallets.data} onClick={() => setAdvancing(r)}>
              <HandCoins /><span className="max-[359px]:sr-only">{t('inc.advance')}</span>
            </Button>
          )}
          {r.status === 'active' && !charged && (
            <Button variant="outline" size="sm" onClick={() => setPaying(r)}><Check />{t(r.type === 'income' ? 'rec.receive' : 'rec.pay')}</Button>
          )}
          <Button variant="ghost" size="icon-sm" aria-label={t(r.type === 'income' ? 'rec.pastReceived' : 'rec.pastPayments')}
            title={t(r.type === 'income' ? 'rec.pastReceived' : 'rec.pastPayments')} onClick={() => setHistory(r)}><History /></Button>
          <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(r)}><Pencil /></Button>
          <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')}
            onClick={() => (r.type === 'income' && !left ? setLeaving(r) : remove(r))}><Trash2 /></Button>
        </div>
        {nested.length > 0 && <ul className="basis-full divide-y rounded-lg border bg-muted/30">{nested.map(billRow)}</ul>}
      </li>
    )
  }

  const tab = home ? 'home' : showType
  const header = (
    <>
      <PageHeader title={t(title)}>
        {home
          ? <Button onClick={() => setParams({ type: 'home', new: '1' }, { replace: true })}><Plus />{t('home.add')}</Button>
          : <Button onClick={() => setEditing('new')} disabled={!b}><Plus />{t('rec.add')}</Button>}
      </PageHeader>

      <div role="tablist" className="flex gap-4 border-b">
        {(['expense', 'income', 'home'] as const).map((x) => (
          <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setView(filter, x)}
            className={cn('-mb-px border-b-2 px-1 pb-2 text-sm', tab === x ? 'border-primary font-medium' : 'border-transparent text-muted-foreground')}>
            {t(x === 'home' ? 'rec.home' : x === 'income' ? 'rec.income' : 'rec.bills')}
          </button>
        ))}
      </div>
    </>
  )
  if (home) return <div className="flex flex-col gap-4">{header}<HomeBills /></div>

  return (
    <div className="flex flex-col gap-4">
      {header}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          {(['all', ...kinds] as const).map((k) => (
            <Button key={k} size="sm" variant={filter === k ? 'default' : 'outline'} onClick={() => pickFilter(k)}>
              {t(k === 'all' ? 'rec.all' : `rec.kind.${k}`)}
            </Button>
          ))}
        </div>
        {b && (
          <div className="text-sm text-muted-foreground">
            {t(showType === 'income' ? 'rec.monthlyIncome' : 'rec.monthly')}: <Money amount={monthlyTotal} currency={b.settings.base_currency} className="font-medium text-foreground" />
          </div>
        )}
      </div>

      {(list.error || basics.error) && (
        <ErrorBox message={(list.error ?? basics.error)!} onRetry={() => { list.reload(); basics.reload() }} />
      )}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        list.error ? null : <Empty>{t('rec.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {groupRows(rows.filter((r) => !under(r))).map((row) => {
            if (row.kind === 'bill') return billRow(row.item)
            const { name, items, next } = row
            const open = openGroup === name
            const first = items[0]
            return (
              <li key={`g-${name}`} className={cn(!next && 'opacity-60')}>
                <button type="button" aria-expanded={open} onClick={() => setOpenGroup(open ? null : name)}
                  className="flex w-full flex-wrap items-center gap-3 p-3 text-start hover:bg-muted/50">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <span className="truncate">{name}</span>
                      {filter === 'all' && first.kind !== 'personal' && <Badge variant="secondary">{t(`rec.kind.${first.kind}`)}</Badge>}
                      <PersonChip people={people} personId={first.person_id} />
                    </div>
                    <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                      <span>{countText(t('rec.itemCount'), items.length, lang)}</span>
                      {first.provider && <span>· {first.provider}</span>}
                      {next && (
                        <span className={cn(next.next_due_date < now && 'font-medium text-destructive')}>
                          · {next.next_due_date < now ? t('dashboard.overdue') : t('rec.nextDue')} <Day date={next.next_due_date} />
                        </span>
                      )}
                    </div>
                  </div>
                  {next && <Money amount={next.amount} currency={next.currency} className="text-sm font-medium" />}
                  <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
                </button>
                {open && (
                  <div className="border-t bg-muted/30 ps-4">
                    <ul className="divide-y">{items.map(billRow)}</ul>
                    <div className="flex flex-wrap gap-2 border-t p-3">
                      <Button size="sm" variant="outline" onClick={() => setAddTo(first)}><Plus />{t('rec.addItem')}</Button>
                      <Button size="sm" variant="outline" onClick={() => setGroupEditing(first)}><Pencil />{t('rec.editGroup')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => void removeGroup(name)}><Trash2 />{t('rec.deleteGroup')}</Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {past.length > 0 && (
        <section className="rounded-lg border bg-card">
          <button type="button" aria-expanded={showPast} onClick={() => setShowPast(!showPast)}
            className="flex w-full items-center gap-2 p-3 text-start text-sm font-medium hover:bg-muted/50">
            {t('job.past')} <Badge variant="secondary">{past.length}</Badge>
            <ChevronDown className={cn('ms-auto size-4 shrink-0 text-muted-foreground transition-transform', showPast && 'rotate-180')} />
          </button>
          {showPast && <ul className="divide-y border-t">{past.map(billRow)}</ul>}
        </section>
      )}

      {b && (shown || addTo) && (
        <RecurringForm
          item={shown && shown !== 'new' ? shown : null}
          addTo={addTo}
          all={all}
          defaultKind={filter === 'all' ? 'personal' : filter}
          defaultType={showType}
          categories={b.categories}
          baseCurrency={b.settings.base_currency}
          people={people}
          personId={params.get('person')}
          owed={waiting.owed}
          onClose={close}
          onSaved={() => { close(); list.reload(); waiting.reload() }}
          onLeave={(it) => { close(); setLeaving(it) }}
        />
      )}
      {b && groupEditing && (
        <GroupDialog from={groupEditing} categories={b.categories} people={people}
          onClose={() => setGroupEditing(null)} onSaved={() => { setGroupEditing(null); setOpenGroup(null); list.reload() }} />
      )}
      {history && <PastPayments item={history} wallets={wallets.data ?? []} onClose={() => setHistory(null)} />}
      {leaving && <LeaveJobDialog item={leaving} onClose={() => setLeaving(null)} onDone={() => { setLeaving(null); list.reload() }} />}
      {paying && <PayRecurringDialog item={paying} all={all} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); list.reload(); advances.reload(); waiting.reload() }} />}
      {advancing && advances.data && wallets.data && (
        <SalaryAdvances salary={advancing} loans={advances.data.loans} payments={advances.data.payments} wallets={wallets.data}
          onClose={() => setAdvancing(null)} onChanged={() => advances.reload()} />
      )}
    </div>
  )
}

function RecurringForm({ item, addTo, all, defaultKind, defaultType, categories, baseCurrency, people, personId, owed, onClose, onSaved, onLeave }: {
  item: RecurringItem | null
  /** "Add item": an item of the group, whose shared details the new item takes. */
  addTo: RecurringItem | null
  /** Every bill, for the group names to offer. */
  all: RecurringItem[]
  defaultKind: RecurringKind
  /** Bill or income for a new item (the page's Bills | Income switch); an item keeps its own. */
  defaultType: RecurringItem['type']
  categories: Category[]
  baseCurrency: Currency
  people: Person[]
  personId: string | null
  /** What's still owed on other bills by services taken off them. */
  owed: Transaction[]
  onClose: () => void
  onSaved: () => void
  /** "I left this job" on a salary: the Past jobs window takes over, with its last day and why. */
  onLeave: (item: RecurringItem) => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // An item of a group (new or edited) takes the group's shared details, so those fields aren't shown.
  const groupFrom = addTo ?? (item?.group_name ? item : null)
  const group = groupFrom?.group_name ?? null
  // a new item's kind: an "Add item" takes its group's; otherwise the form's choice, starting from the page's switch
  const [type, setType] = useState<RecurringItem['type']>(item?.type ?? addTo?.type ?? defaultType)
  const names = groupNames(all, type)
  // the bills this one can come on: running, and neither charged to another nor (for this one) carrying others
  const hosts = type === 'expense' && !all.some((r) => item && r.charged_to === item.id)
    ? all.filter((r) => r.id === item?.charged_to || (recurringType(r) === 'expense' && r.status === 'active' && !r.charged_to && r.id !== item?.id))
    : []
  const [hostId, setHostId] = useState(item?.charged_to ?? '')
  const host = hosts.find((r) => r.id === hostId)
  // its dates come from that bill while it runs
  const hostDates = host?.status === 'active'
  // It was taken off a bill but has one more charge coming on it: kept as an expense waiting for that bill, now or later.
  const left = item ? owed.find((x) => x.source_id === item.id) : undefined
  const [owedBill, setOwedBill] = useState(left?.on_bill ?? '')
  const owedBills = item && hosts.length > 0 && (!hostId || left || hostId !== item.charged_to || item.status !== 'active')
    ? all.filter((r) => r.id === left?.on_bill || r.id === item.charged_to || (recurringType(r) === 'expense' && r.status === 'active' && !r.charged_to && r.id !== item.id))
    : []
  const owedHost = owedBills.find((r) => r.id === owedBill)
  const pickHost = (id: string) => {
    setHostId(id)
    // taken off its bill: that bill is offered, with nothing owed until an amount is typed
    if (item?.charged_to && !left) setOwedBill(id === item.charged_to ? '' : item.charged_to)
    // back on the bill it owes on: its usual price is on it again, so the leftover would count twice
    else if (left && id === left.on_bill) setOwedBill('')
  }
  // for Home from the start when it's a Home bill; the For field follows the type picked
  const [kind, setKind] = useState<RecurringKind>(item?.kind ?? defaultKind)
  const homeId = people.find((p) => p.is_home)?.id ?? null
  // a salary's first payday amount, until that payday is received (then the schedule has moved past its start)
  const firstShown = type === 'income' && (!item || item.next_due_date === item.start_date)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const nextDue = hostDates ? host!.next_due_date : String(f.get('next_due_date'))
    const status = (f.get('status') ?? 'active') as RecurringItem['status']
    // back at a job you left: its old last day no longer applies (a new one typed in is kept)
    const typedEnd = str(f, 'end_date')
    const endDate = item && isPastJob(item) && status === 'active' && typedEnd === item.end_date ? null : typedEnd
    // a job you left ends before the payday it would have had next
    if (endDate && endDate < nextDue && status === 'active') return setError(`${t('rec.endDate')} < ${t('rec.nextDue')}`)
    const picked = (f.get('person_id') as string | null) ?? undefined // undefined when the For field isn't shown
    const typed = str(f, 'group_name')
    const joining = typed ? all.find((r) => r.group_name === typed) : undefined
    // its items share one currency: a price typed in another must not change currency on the way in
    if (joinKindProblem(typed, type, all)) return setError(t('rec.groupKind').replace('{x}', typed!))
    const otherCurrency = joinCurrencyProblem(typed, String(f.get('currency')), all)
    if (otherCurrency) return setError(t('rec.groupCurrency').replace('{x}', typed!).replaceAll('{c}', otherCurrency))
    // In a group: its shared details. Taken out: the item keeps them as its own. Joining an existing group: that
    // group's. Otherwise what the form says, with the group name if a new one was typed.
    const shared = groupFrom && group
      ? (f.get('leave_group') === 'on' ? { ...sharedOf(groupFrom), group_name: null } : groupPayload(group, groupFrom))
      : joining && typed ? groupPayload(typed, joining) : null
    const payload = {
      kind: f.get('kind') as RecurringKind,
      name: String(f.get('name')).trim(),
      provider: str(f, 'provider'),
      plan: str(f, 'plan'),
      amount: Number(f.get('amount')),
      currency: f.get('currency') as Currency,
      category_id: str(f, 'category_id'),
      group_name: typed,
      // the kind is fixed once saved, so it's only sent for a new item
      ...(item ? {} : { type }),
      frequency: f.get('frequency') as Frequency,
      interval: Number(f.get('interval')),
      next_due_date: nextDue,
      // The due date is the schedule anchor; re-anchor only when the user moves it, never past a job's last day.
      ...(item?.next_due_date === nextDue ? {} : { start_date: endDate && endDate < nextDue ? endDate : nextDue }),
      end_date: endDate,
      status,
      // why a salary ended: only once it stopped
      ...(item?.type === 'income' ? { end_reason: status === 'active' ? null : (str(f, 'end_reason') as EndReason | null) } : {}),
      ...(type === 'income' ? { first_amount: firstShown && str(f, 'first_amount') ? Number(f.get('first_amount')) : null } : {}),
      account_identifier: str(f, 'account_identifier'),
      notes: str(f, 'notes'),
      // Only when the field was shown: a form opened before the people loaded must not clear who it is for.
      // Shown: what was picked. Hidden (people not loaded yet): a new row keeps the person whose page opened it, and an
      // edit leaves the column alone.
      ...(picked !== undefined || !item ? { person_id: personForSave(picked, rowPerson(item, personId)) } : {}),
      ...shared,
      ...(hosts.length ? { charged_to: host?.id ?? null } : {}),
    }
    if (host && (payload.currency !== host.currency || payload.frequency !== host.frequency || payload.interval !== host.interval)) {
      return setError(t('rec.chargedMismatch').replace('{x}', billTitle(host)))
    }
    setSaving(true)
    try {
      await run(item
        ? db().from('recurring_items').update(payload).eq('id', item.id)
        : db().from('recurring_items').insert(payload))
      const owedAmount = owedHost ? Number(f.get('owed_amount') || 0) : 0
      // the hidden field (still on the bill, nothing owed) leaves it alone
      if (item && owedBills.length > 0 && (left || owedAmount > 0)) {
        await run(db().rpc('set_owed_on_bill', owedHost && owedAmount > 0
          ? { p_item: item.id, p_bill: owedHost.id, p_amount: owedAmount, p_label: `${billTitle({ ...item, name: payload.name })} · ${t('rec.lastCharge')}` }
          : { p_item: item.id }))
      }
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{item ? t('rec.edit') : addTo ? `${t('rec.addItem')}: ${group}` : t('rec.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          {!item && !addTo && (
            <div role="radiogroup" aria-label={t('rec.typeLabel')} className="col-span-2 grid grid-cols-2 gap-2">
              {(['expense', 'income'] as const).map((x) => (
                <Button key={x} type="button" role="radio" aria-checked={type === x} variant={type === x ? 'default' : 'outline'}
                  onClick={() => setType(x)}>{t(x === 'income' ? 'rec.income' : 'rec.bill')}</Button>
              ))}
            </div>
          )}
          <Field label={t('common.name')} htmlFor="name">
            <Input id="name" name="name" required autoFocus defaultValue={item?.name} />
          </Field>
          {group ? (
            <p className="self-end pb-2 text-sm text-muted-foreground">{t('rec.groupName')}: <span className="font-medium text-foreground">{group}</span></p>
          ) : (
            <Field label={t('rec.kind')} htmlFor="kind">
              <NativeSelect id="kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value as RecurringKind)} className="w-full">
                <NativeSelectOption value="personal">{t('rec.kind.personal')}</NativeSelectOption>
                <NativeSelectOption value="work">{t('rec.kind.work')}</NativeSelectOption>
                {type === 'expense' && <NativeSelectOption value="home">{t('rec.kind.home')}</NativeSelectOption>}
              </NativeSelect>
            </Field>
          )}
          <Field label={t('common.amount')} htmlFor="amount">
            <Input id="amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required defaultValue={item?.amount} />
          </Field>
          {!group && (
            <Field label={t('common.currency')} htmlFor="currency">
              <CurrencySelect id="currency" name="currency" defaultValue={item?.currency ?? baseCurrency} />
            </Field>
          )}
          <Field label={t('rec.every')} htmlFor="interval">
            <Input id="interval" name="interval" type="number" min="1" max="120" step="1" required defaultValue={item?.interval ?? 1} />
          </Field>
          <Field label={"\u00a0"} htmlFor="frequency">
            <NativeSelect id="frequency" name="frequency" defaultValue={item?.frequency ?? 'monthly'} className="w-full">
              {FREQUENCIES.map((f) => <NativeSelectOption key={f} value={f}>{t(`unit.${f}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          {hostDates ? (
            <p className="self-center text-sm text-muted-foreground">{t('rec.nextDue')}: <Day date={host!.next_due_date} /></p>
          ) : (
            <Field label={t('rec.nextDue')} htmlFor="next_due_date" hint={t(type === 'income' && !item ? 'rec.incomeFirstHint' : 'rec.nextDueHint')}>
              <Input id="next_due_date" name="next_due_date" type="date" required defaultValue={item?.next_due_date ?? today()} />
            </Field>
          )}
          {firstShown && (
            <Field label={t('rec.firstAmount')} htmlFor="first_amount" hint={t('rec.firstAmountHint')}>
              <Input id="first_amount" name="first_amount" type="number" inputMode="decimal" step="0.01" min="0.01"
                defaultValue={item?.first_amount ?? ''} />
            </Field>
          )}
          <Field label={t('rec.endDate')} htmlFor="end_date" hint={t('rec.endDateHint')}>
            <Input id="end_date" name="end_date" type="date" defaultValue={item?.end_date ?? ''} />
          </Field>
          {!group && (
            <Field label={t('rec.provider')} htmlFor="provider">
              <Input id="provider" name="provider" defaultValue={item?.provider ?? ''} />
            </Field>
          )}
          <Field label={t('rec.plan')} htmlFor="plan">
            <Input id="plan" name="plan" defaultValue={item?.plan ?? ''} />
          </Field>
          {!group && (
            <Field label={t('common.category')} htmlFor="category_id">
              <CategorySelect id="category_id" name="category_id" categories={categories} type={type} defaultValue={item?.category_id} />
            </Field>
          )}
          <Field label={t('rec.account')} htmlFor="account_identifier">
            <Input id="account_identifier" name="account_identifier" defaultValue={item?.account_identifier ?? ''} />
          </Field>
          {people.length > 0 && !group && (
            <Field label={t('family.for')} htmlFor="person_id">
              <PersonSelect key={!item && kind === 'home' ? 'home' : 'one'} id="person_id" name="person_id" people={people}
                defaultValue={item ? item.person_id : personId ?? (kind === 'home' ? homeId : null)} />
            </Field>
          )}
          {item && (
            <Field label={t('common.status')} htmlFor="status">
              <NativeSelect id="status" name="status" defaultValue={item.status} className="w-full">
                {RECURRING_STATUSES.map((s) => <NativeSelectOption key={s} value={s}>{t(statusKey(type, s))}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
          )}
          {/* a working salary can't carry a reason: leaving goes through the Past jobs window, with its last day */}
          {item?.type === 'income' && item.status === 'active' && (
            <div className="flex items-end">
              <Button type="button" variant="outline" className="w-full" onClick={() => onLeave(item)}>{t('job.leftIt')}</Button>
            </div>
          )}
          {item?.type === 'income' && item.status !== 'active' && (
            <Field label={t('job.reason')} htmlFor="end_reason">
              <NativeSelect id="end_reason" name="end_reason" defaultValue={item.end_reason ?? ''} className="w-full">
                <NativeSelectOption value="">—</NativeSelectOption>
                {END_REASONS.map((r) => <NativeSelectOption key={r} value={r}>{t(`job.reason.${r}`)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
          )}
          {group ? (
            item && (
              <label className="col-span-2 flex items-center gap-2 text-sm">
                <input type="checkbox" name="leave_group" className="size-4 accent-primary" />{t('rec.leaveGroup')}
              </label>
            )
          ) : (
            <Field label={t('rec.makeGroup')} htmlFor="group_name" className="col-span-2" hint={t('rec.makeGroupHint')}>
              <Input id="group_name" name="group_name" list="bill-groups" placeholder={item?.name ?? ''} />
              <datalist id="bill-groups">{names.map((n) => <option key={n} value={n} />)}</datalist>
            </Field>
          )}
          {hosts.length > 0 && (
            <Field label={t('rec.chargedTo')} htmlFor="charged_to" className="col-span-2" hint={t('rec.chargedToHint')}>
              <NativeSelect id="charged_to" value={hostId} onChange={(e) => pickHost(e.target.value)} className="w-full">
                <NativeSelectOption value="">{t('rec.chargedToNone')}</NativeSelectOption>
                {hosts.map((r) => <NativeSelectOption key={r.id} value={r.id}>{billTitle(r)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
          )}
          {owedBills.length > 0 && (
            <Field label={t('rec.stillOwed')} htmlFor="owed_bill" className={owedHost ? 'col-span-2 min-[360px]:col-span-1' : 'col-span-2'} hint={owedHost ? undefined : t('rec.stillOwedHint')}>
              <NativeSelect id="owed_bill" value={owedBill} onChange={(e) => setOwedBill(e.target.value)} className="w-full">
                <NativeSelectOption value="">{t('rec.stillOwedNone')}</NativeSelectOption>
                {owedBills.map((r) => <NativeSelectOption key={r.id} value={r.id}>{billTitle(r)}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
          )}
          {owedHost && (
            <Field label={`${t('rec.stillOwedAmount')} (${owedHost.currency})`} htmlFor="owed_amount" className="col-span-2 min-[360px]:col-span-1" hint={t('rec.stillOwedAmountHint')}>
              <Input id="owed_amount" name="owed_amount" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={left?.amount ?? ''} />
            </Field>
          )}
          <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
            <Textarea id="notes" name="notes" rows={2} defaultValue={item?.notes ?? ''} />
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

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { CalendarClock, CarFront, Check, Fuel, HandCoins, Paperclip, Pencil, Plus, ReceiptText, Trash2 } from 'lucide-react'
import {
  CategorySelect, CurrencySelect, Day, Empty, ErrorBox, Field, Loading, Money, MonthNav, PageHeader, str,
} from '@/components/common'
import { AdvanceLine, SalaryAdvances } from '@/components/loans/SalaryAdvances'
import { PayRecurringDialog } from '@/components/PayRecurringDialog'
import { PersonChip, PersonSelect } from '@/components/PersonSelect'
import { Receipts, ReceiptsDialog } from '@/components/Receipts'
import { ReceiveDialog } from '@/components/ReceiveDialog'
import { WalletAmountField } from '@/components/wallets/WalletAmountField'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { countText } from '@/i18n/count'
import { comingIn, currentMonth, monthRange, payOn, spentAmount, today, toBase, type Rates } from '@/lib/calculations'
import { useAuth } from '@/lib/auth'
import { db, fetchAll, run, useBasics, useQuery } from '@/lib/data'
import { billLink } from '@/lib/homeBills'
import { isPlanLine, planLink } from '@/lib/installments'
import { takeOffs } from '@/lib/loans'
import { addReceipts, deleteWithReceipts } from '@/lib/receiptFiles'
import { allowedStatus, receiptCounts, statusChoices, takesReceipts } from '@/lib/receipts'
import { personForSave, rowPerson } from '@/lib/family'
import { billTitle } from '@/lib/recurringGroups'
import { breakdown } from '@/lib/reports'
import { usePeople } from '@/lib/people'
import { usePrefs } from '@/lib/prefs'
import { useAdvances, useWallets } from '@/lib/walletData'
import { choosableWallets, shownDescription, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { firstOpeningDate, readLastWallet, walletAmountFor, writeLastWallet } from '@/lib/wallets'
import { cn } from '@/lib/utils'
import {
  type Category, type Currency, type Person, type RecurringItem, type Transaction, type TxStatus, type TxType, type Wallet,
} from '@/types'

export default function Transactions({ type }: { type: TxType }) {
  const { t, lang } = usePrefs()
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  // Calendar links open the month of the item (?month=YYYY-MM).
  const [month, setMonth] = useState(() => {
    const m = params.get('month')
    return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : currentMonth()
  })
  const [editing, setEditing] = useState<Transaction | 'new' | null>(null)
  const [receiving, setReceiving] = useState<Transaction | null>(null)
  const [receivingSalary, setReceivingSalary] = useState<RecurringItem | null>(null)
  const [advancing, setAdvancing] = useState<RecurringItem | null>(null)
  const [receiptsOf, setReceiptsOf] = useState<string | null>(null)
  // A category tapped in the totals row: the list shows only its items.
  const [only, setOnly] = useState<string | null>(null)
  const basics = useBasics()
  const wallets = useWallets()
  const { people } = usePeople()
  const { start, end } = monthRange(month)
  const list = useQuery(
    () => fetchAll(() => db().from('transactions').select('*').eq('type', type).gte('date', start).lte('date', end)
      .order('date', { ascending: false }).order('created_at', { ascending: false })),
    [type, month],
  )

  // Recurring salaries due by the end of this month (and late ones): received from here too. Income page only.
  const salaries = useQuery(async () => (type === 'income'
    ? await db().from('recurring_items').select('*').eq('type', 'income')
    : { data: [], error: null }), [type])
  const dueIn = comingIn((salaries.data ?? []) as RecurringItem[], monthRange(currentMonth()).end)
  // Salary advances: what comes off a salary's line
  const advances = useAdvances(type === 'income')
  const takenOff = (r: RecurringItem) =>
    advances.data ? takeOffs(r, [r.next_due_date], advances.data.loans, advances.data.payments, today())[0] : 0

  // Paperclip counts: all receipts. A failure here only hides the counts.
  const receiptRows = useQuery(() => fetchAll(() => db().from('attachments').select('transaction_id')), [])
  // Whose loan paid a bill paid outside the wallets. A failure only shows "No wallet".
  const loanNames = useQuery(async () => (type === 'expense'
    ? await db().from('loans').select('id, person')
    : { data: [], error: null }), [type])

  const close = () => {
    setEditing(null)
    if (params.get('new') || params.get('edit')) setParams({}, { replace: true })
  }

  const remove = async (tx: Transaction) => {
    if (!confirm(t('common.confirmDelete'))) return
    try {
      await deleteWithReceipts(tx.id, () => run(db().from('transactions').delete().eq('id', tx.id)))
      list.reload()
    } catch (e) {
      alert((e as Error).message)
    } finally {
      receiptRows.reload()
      advances.reload() // a salary's line takes its advance repayments with it
    }
  }

  const rows = (list.data ?? []) as Transaction[]
  // ?new=1 (the + menu, even when this page is already open) and ?edit=<id> (the Wallets page's "Not in a wallet"
  // list) open the form.
  // A home bill's line never opens here: it's changed through the bill.
  const shown = editing ?? (params.get('new') ? 'new' : rows.find((r) => r.id === params.get('edit') && r.source_type !== 'home_bill' && !isPlanLine(r)) ?? null)
  const counts = receiptCounts((receiptRows.data ?? []) as { transaction_id: string }[])
  const b = basics.data
  const walletList = wallets.data ?? []
  const walletName = (id: string | null) => walletList.find((w) => w.id === id)?.name
  const paidOutside = (r: Transaction) => {
    const person = r.loan_id ? ((loanNames.data ?? []) as { id: string; person: string }[]).find((l) => l.id === r.loan_id)?.person : undefined
    return person ? t('tx.paidWithLoan').replace('{x}', person) : t('tx.noWallet')
  }
  const catName = (id: string | null) => b?.categories.find((c) => c.id === id)?.name
  const total = b
    ? rows.filter((r) => r.status === 'completed')
        // an installment's loan share is money paid back, not spent: as in the Dashboard's Expenses and the category buttons
        .reduce((sum, r) => sum + (toBase(r.type === 'expense' ? spentAmount(r) : Number(r.amount), r.currency, b.settings.base_currency, b.rates) ?? 0), 0)
    : 0
  const byCategory = b ? breakdown(rows, type, b.categories, b.settings.base_currency, b.rates, t('rep.other')).rows : []
  // A filter whose category left the month (edited, deleted, language switched) stops filtering, so nothing hides behind it.
  const active = byCategory.some((c) => c.name === only) ? only : null
  const listed = active ? rows.filter((r) => (catName(r.category_id) ?? t('rep.other')) === active) : rows

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t(type === 'expense' ? 'nav.expenses' : 'nav.income')}>
        <div data-tour="month"><MonthNav month={month} onChange={(m) => { setMonth(m); setOnly(null) }} /></div>
        <Button data-tour="add-expense" onClick={() => setEditing('new')} disabled={!b || !wallets.data}>
          <Plus />{t(type === 'expense' ? 'tx.addExpense' : 'tx.addIncome')}
        </Button>
      </PageHeader>

      {b && (
        <div className="text-sm text-muted-foreground">
          {t('tx.completedTotal')}: <Money amount={total} currency={b.settings.base_currency} className="font-medium text-foreground" />
        </div>
      )}
      {dueIn.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">{t('inc.comingIn')}</h2>
          <ul className="divide-y rounded-lg border bg-card">
            {dueIn.map((r) => {
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{billTitle(r)}</div>
                    <div className={cn('text-xs text-muted-foreground', r.next_due_date < today() && 'font-medium text-destructive')}>
                      {r.next_due_date < today() ? t('dashboard.overdue') : t('rec.nextDue')} <Day date={r.next_due_date} />
                    </div>
                    <AdvanceLine off={takenOff(r)} amount={payOn(r, r.next_due_date)} currency={r.currency} />
                  </div>
                  <Money amount={payOn(r, r.next_due_date)} currency={r.currency} className="whitespace-nowrap font-medium" />
                  {/* on a phone the buttons take their own line, so the name and dates keep their room */}
                  <div className="flex basis-full flex-wrap justify-end gap-2 sm:basis-auto">
                    {b && r.currency === b.settings.base_currency && (
                      <Button variant="ghost" size="sm" disabled={!advances.data} onClick={() => setAdvancing(r)}><HandCoins />{t('inc.advance')}</Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => setReceivingSalary(r)}><Check />{t('recv.action')}</Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}
      {b && byCategory.length > 1 && (
        <div data-tour="categories" className="flex flex-wrap gap-2" role="group" aria-label={t('tx.byCategory')}>
          {byCategory.map((c) => (
            <Button key={c.name} size="sm" variant={active === c.name ? 'default' : 'outline'} aria-pressed={active === c.name}
              className="max-w-full" onClick={() => setOnly(active === c.name ? null : c.name)}>
              <span className="truncate">{c.name}</span><Money amount={c.amount} currency={b.settings.base_currency} className="opacity-75" />
            </Button>
          ))}
        </div>
      )}

      {(list.error || basics.error || wallets.error) && (
        <ErrorBox
          message={(list.error ?? basics.error ?? wallets.error)!}
          onRetry={() => { list.reload(); basics.reload(); wallets.reload() }}
        />
      )}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        list.error ? null : <Empty>{t('tx.empty')}</Empty>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {listed.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 break-words text-sm font-medium">{shownDescription(r, t('wallet.feeWord')) || catName(r.category_id) || '—'}</div>
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  <span><Day date={r.date} /></span>
                  {catName(r.category_id) && <span>· {catName(r.category_id)}</span>}
                  {Number(r.fee) > 0 && <span>· {t('tx.inclFee')} <Money amount={Number(r.fee)} currency={r.currency} /></span>}
                  {walletName(r.wallet_id) && <span>· {walletName(r.wallet_id)}</span>}
                  {r.off_wallet && <span>· {paidOutside(r)}</span>}
                  <PersonChip people={people} personId={r.person_id} />
                  {r.status !== 'completed' && <Badge variant="outline">{t(r.source_type === 'home_bill' ? 'home.notPaid' : `status.${r.status}`)}</Badge>}
                  {(counts.get(r.id) ?? 0) > 0 && (
                    <button
                      type="button"
                      className="-mx-3 -my-4 inline-flex items-center gap-0.5 px-3 py-4 hover:text-foreground"
                      aria-label={countText(t('receipts.count'), counts.get(r.id) ?? 0, lang)}
                      onClick={() => setReceiptsOf(r.id)}
                    >
                      <Paperclip className="size-3" aria-hidden />{counts.get(r.id)}
                    </button>
                  )}
                </div>
              </div>
              <span className="flex flex-col items-end">
                <Money amount={r.amount} currency={r.currency} className={r.status === 'cancelled' ? 'text-sm line-through opacity-60' : 'text-sm font-medium'} />
                {/* another currency: what it is in the display currency, at today's rate (the stored amount never changes) */}
                {b && r.currency !== b.settings.base_currency && (() => {
                  const inBase = toBase(Number(r.amount), r.currency, b.settings.base_currency, b.rates)
                  return inBase === null ? null : <span className="text-xs text-muted-foreground">≈ <Money amount={inBase} currency={b.settings.base_currency} /></span>
                })()}
              </span>
              <div className={cn('flex', (r.status === 'planned' || r.status === 'pending') && 'basis-full justify-end sm:basis-auto')}>
                {(r.status === 'planned' || r.status === 'pending') && (
                  <Button variant="outline" size="sm" onClick={() => setReceiving(r)}>
                    <Check />{t(type === 'expense' ? 'pay.action' : 'recv.action')}
                  </Button>
                )}
                {/* A fill-up's, car cost's, home bill's or installment's line is changed through it, so the two always agree. */}
                {r.source_type === 'fuel' || r.source_type === 'fuel_tips' ? (
                  <Button variant="ghost" size="icon-sm" aria-label={t('fuel.openFillUp')} onClick={() => navigate(`/life/car?fillup=${r.source_id}`)}><Fuel /></Button>
                ) : r.source_type === 'car' ? (
                  <Button variant="ghost" size="icon-sm" aria-label={t('carCost.open')} onClick={() => navigate(`/life/car?cost=${r.source_id}`)}><CarFront /></Button>
                ) : r.source_type === 'home_bill' ? (
                  <Button variant="ghost" size="icon-sm" aria-label={t('home.open')} onClick={() => navigate(billLink(r.id))}><ReceiptText /></Button>
                ) : isPlanLine(r) && r.source_id ? (
                  <Button variant="ghost" size="icon-sm" aria-label={t('inst.open')} onClick={() => navigate(planLink(r.source_id!))}><CalendarClock /></Button>
                ) : (
                  <>
                    {/* A fee row follows its payment: it is changed through the payment, not on its own. */}
                    {r.source_type !== 'fee' && (
                      <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(r)}><Pencil /></Button>
                    )}
                    <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={() => remove(r)}><Trash2 /></Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {b && wallets.data && shown && (
        <TransactionForm
          type={type}
          tx={shown === 'new' ? null : shown}
          categories={b.categories}
          baseCurrency={b.settings.base_currency}
          rates={b.rates}
          wallets={walletList}
          fee={shown === 'new' ? 0 : Number(shown.fee)}
          paidOutside={shown !== 'new' && shown.off_wallet ? paidOutside(shown) : null}
          people={people}
          personId={params.get('person')}
          onClose={close}
          onSaved={(stillOpen) => { if (stillOpen) close(); list.reload(); receiptRows.reload(); salaries.reload() }}
          onReceiptsChange={() => receiptRows.reload()}
          hasReceipts={shown !== 'new' && (counts.get(shown.id) ?? 0) > 0}
        />
      )}
      {receivingSalary && (
        <PayRecurringDialog item={receivingSalary} onClose={() => setReceivingSalary(null)}
          onPaid={() => { setReceivingSalary(null); list.reload(); salaries.reload(); advances.reload() }} />
      )}
      {advancing && advances.data && (
        <SalaryAdvances salary={advancing} loans={advances.data.loans} payments={advances.data.payments} wallets={walletList}
          onClose={() => setAdvancing(null)} onChanged={() => advances.reload()} />
      )}
      {receiving && (
        <ReceiveDialog tx={receiving} onClose={() => setReceiving(null)} onDone={() => { setReceiving(null); list.reload() }} />
      )}
      {receiptsOf && (
        <ReceiptsDialog txId={receiptsOf} onClose={() => setReceiptsOf(null)} onChange={() => receiptRows.reload()} />
      )}
    </div>
  )
}

function TransactionForm({ type, tx, categories, baseCurrency, rates, wallets, fee, paidOutside, people, personId, onClose, onSaved, onReceiptsChange, hasReceipts }: {
  type: TxType
  tx: Transaction | null
  categories: Category[]
  baseCurrency: Currency
  rates: Rates
  wallets: Wallet[]
  /** The fee row's amount when editing an expense that has one. */
  fee: number
  /** A bill paid outside the wallets: how ("No wallet", or whose loan). It keeps that way, and isn't asked for a wallet. */
  paidOutside: string | null
  people: Person[]
  personId: string | null
  onClose: () => void
  /** stillOpen: false when the form was closed while it saved — then it must not close whatever form is open now. */
  onSaved: (stillOpen: boolean) => void
  onReceiptsChange: () => void
  /** Has receipts: a project or gam3ya payment then can't go back to planned (its rebuild would delete them). */
  hasReceipts: boolean
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  // Saving goes on if the form is closed meanwhile (a slow connection mustn't trap anyone in it).
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => { open.current = false }
  }, [])
  const { session } = useAuth()
  // Receipts picked for a new expense or income: uploaded once it is saved.
  const [pending, setPending] = useState<File[]>([])
  const [status, setStatus] = useState<TxStatus>(tx?.status ?? 'completed')
  const [currency, setCurrency] = useState<Currency>(tx?.currency ?? baseCurrency)
  // "Repeats every month" (a new income): saved as a recurring salary instead, received each month from Coming in
  const [repeats, setRepeats] = useState(false)
  const [pickedDate, setPickedDate] = useState(tx?.date ?? today())  // a repeat dated after this month isn't in Coming in yet
  const offered = choosableWallets(wallets, tx?.wallet_id)
  const walletStart = startWallet({ current: tx?.wallet_id ?? null, remembered: readLastWallet(type), wallets: offered, editing: !!tx })
  const firstOpening = firstOpeningDate(wallets)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const amount = Number(f.get('amount'))
    if (!(amount > 0)) return setError(t('common.amount'))
    if (repeats) {
      const date = String(f.get('date'))
      const categoryId = str(f, 'category_id')
      setSaving(true)
      try {
        await run(db().from('recurring_items').insert({
          type: 'income', kind: 'personal',
          name: str(f, 'description') ?? categories.find((c) => c.id === categoryId)?.name ?? t('nav.income'),
          amount, currency: f.get('currency') as Currency, category_id: categoryId,
          frequency: 'monthly', interval: 1, start_date: date, next_due_date: date, notes: str(f, 'notes'),
          person_id: personForSave((f.get('person_id') as string | null) ?? undefined, rowPerson(null, personId)),
        }))
        onSaved(open.current)
      } catch (err) {
        setError((err as Error).message)
        setSaving(false)
      }
      return
    }
    const walletId = str(f, 'wallet_id')
    const feeAmount = type === 'expense' ? Number(f.get('fee') || 0) : 0
    const date = String(f.get('date'))
    const beforeWallets = firstOpening !== null && date < firstOpening
    const problem = walletProblem({ paid: status === 'completed', walletCount: paidOutside ? 0 : offered.length, walletId, fee: feeAmount, beforeWallets })
    if (problem) return setError(t(WALLET_PROBLEM_KEY[problem]))
    const payload = {
      ...(tx ? { id: tx.id } : {}),
      type,
      amount,
      currency: f.get('currency') as Currency,
      category_id: str(f, 'category_id'),
      date,
      description: str(f, 'description'),
      payment_method: str(f, 'payment_method'),
      status: allowedStatus(tx, hasReceipts, status),
      notes: str(f, 'notes'),
      wallet_id: walletId,
      // money in another currency keeps what it really took from (or put into) the wallet
      wallet_amount: status === 'completed' && !paidOutside ? walletAmountFor(str(f, 'wallet_amount'), amount + feeAmount, currency, baseCurrency, rates) : null,
      // The For field shows only once people have loaded; without it the row keeps whom it is for.
      person_id: personForSave((f.get('person_id') as string | null) ?? undefined, rowPerson(tx, personId)),
    }
    setSaving(true)
    try {
      const id = await run<string>(db().rpc('save_transaction', { p: payload, p_fee: feeAmount }))
      // The row is saved already: a receipt that fails is reported, and the row is never saved twice.
      const uploadNow = !tx && id && session && pending.length
      if (uploadNow) setUploading(true)
      const failure = uploadNow ? await addReceipts(session.user.id, id, pending) : null
      if (failure) alert(t('receipts.notUploaded').replace('{x}', failure))
      if (walletId) writeLastWallet(type, walletId)
      onSaved(open.current)
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tx ? t('tx.edit') : t(type === 'expense' ? 'tx.addExpense' : 'tx.addIncome')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.amount')} htmlFor="amount">
            <Input id="amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus
              defaultValue={tx ? Number(tx.amount) - Number(tx.fee) : undefined} />
          </Field>
          <Field label={t('common.currency')} htmlFor="currency">
            <CurrencySelect id="currency" name="currency" defaultValue={tx?.currency ?? baseCurrency} onChange={setCurrency} />
          </Field>
          <Field label={t('common.description')} htmlFor="description" className="col-span-2">
            <Input id="description" name="description" defaultValue={tx?.description ?? ''} />
          </Field>
          <Field label={t('common.category')} htmlFor="category_id">
            <CategorySelect id="category_id" name="category_id" categories={categories} type={type} defaultValue={tx?.category_id} />
          </Field>
          <Field label={t('common.date')} htmlFor="date" live={type === 'income' && !tx}
            hint={repeats ? t(pickedDate > monthRange(currentMonth()).end ? 'inc.repeatsLater' : 'rec.incomeFirstHint') : undefined}>
            <Input id="date" name="date" type="date" required defaultValue={tx?.date ?? today()} onChange={(e) => setPickedDate(e.target.value)} />
          </Field>
          {type === 'income' && !tx && (
            <label className="col-span-2 flex items-start gap-2 text-sm">
              <input type="checkbox" checked={repeats} onChange={(e) => setRepeats(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
              <span>{t('inc.repeats')}<span className="block text-xs text-muted-foreground">{t('inc.repeatsHint')}</span>
                {repeats && pending.length > 0 && <span role="status" className="block text-xs text-destructive">{t('inc.repeatsNoReceipts')}</span>}</span>
            </label>
          )}
          {!repeats && (
            <>
          <Field label={t('common.status')} htmlFor="status">
            <NativeSelect id="status" name="status" value={status} onChange={(e) => setStatus(e.target.value as TxStatus)} className="w-full">
              {statusChoices(tx, hasReceipts).map((s) => <NativeSelectOption key={s} value={s}>{t(`status.${s}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('tx.paymentMethod')} htmlFor="payment_method">
            <Input id="payment_method" name="payment_method" defaultValue={tx?.payment_method ?? ''} />
          </Field>
            </>
          )}
          {paidOutside && (
            <p className="col-span-2 text-sm"><span className="text-muted-foreground">{t('wallet.paidFrom')}:</span> {paidOutside}</p>
          )}
          {offered.length > 0 && !repeats && !paidOutside && (
            <WalletSelect
              id="wallet_id"
              label={t(type === 'expense' ? 'wallet.paidFrom' : 'wallet.receivedInto')}
              wallets={offered}
              defaultValue={walletStart}
              required={status === 'completed' && !(tx && firstOpening !== null && tx.date < firstOpening)}
              className="col-span-2"
            />
          )}
          {offered.length > 0 && !repeats && !paidOutside && status === 'completed' && currency !== baseCurrency && (
            <WalletAmountField id="wallet_amount" type={type} currency={currency} base={baseCurrency} rates={rates}
              defaultValue={tx?.wallet_amount} className="col-span-2" />
          )}
          {people.length > 0 && (
            <Field label={t('family.for')} htmlFor="person_id" className="col-span-2">
              <PersonSelect id="person_id" name="person_id" people={people} defaultValue={tx ? tx.person_id : personId} />
            </Field>
          )}
          {type === 'expense' && offered.length > 0 && !paidOutside && (
            <Field label={t('wallet.fee')} htmlFor="fee" className="col-span-2" hint={t('tx.feeHint')}>
              <Input id="fee" name="fee" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={fee > 0 ? fee : ''} />
            </Field>
          )}
          <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
            <Textarea id="notes" name="notes" rows={2} defaultValue={tx?.notes ?? ''} />
          </Field>
          {(!tx || takesReceipts(tx)) && !repeats && (
            <div className="col-span-2">
              <Receipts transactionId={tx?.id ?? null} pending={pending} onPendingChange={setPending} onChange={onReceiptsChange} />
            </div>
          )}
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{uploading ? t('receipts.uploading') : t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

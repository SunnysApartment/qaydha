import { useState, type FormEvent } from 'react'
import { Day, ErrorBox, Field, str } from '@/components/common'
import { WalletAmountField } from '@/components/wallets/WalletAmountField'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatDay, formatMoney, isLaterMonth, payOn, round2, today } from '@/lib/calculations'
import { db, run, useBasics, useQuery } from '@/lib/data'
import { advancesOf, loanStatus, takeOffs } from '@/lib/loans'
import { owedOn, useOwed } from '@/lib/owed'
import { usePrefs } from '@/lib/prefs'
import { useWallets } from '@/lib/walletData'
import { choosableWallets, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { readLastWallet, walletAmountFor, writeLastWallet } from '@/lib/wallets'
import { cn } from '@/lib/utils'
import type { Loan, LoanPayment, RecurringItem } from '@/types'
import { billTitle, payTogether } from '@/lib/recurringGroups'

// A bill's "Paid from" choices that aren't a wallet: paid another way, or with money borrowed (no wallet moves for either).
const OFF = 'off-wallet'
const LOAN = 'loan'

/** Pay a recurring bill's next due occurrence, or receive a recurring salary's (records the expense or income and moves
 *  next_due_date on), or skip it (moves on, nothing recorded). `onPaid` runs after either. A salary with advances takes
 *  them off as it's received: paid back from the same wallet, in the same step. A bill with others charged to it (Netflix
 *  on the phone bill) is paid from its total, split between them; tapping one of those opens the bill it's on. What a
 *  service taken off the bill still owes on it is a part of that total too. */
export function PayRecurringDialog({ item: tapped, all = [], onClose, onPaid }: {
  item: RecurringItem
  /** Every recurring item, to find what's charged to what; a salary needs none. */
  all?: RecurringItem[]
  onClose: () => void
  onPaid: () => void
}) {
  const { bill: item, charges } = payTogether(tapped, all)
  const { t, lang } = usePrefs()
  const wallets = useWallets()
  const basics = useBasics()
  const base = basics.data?.settings.base_currency
  const rates = basics.data?.rates ?? {}
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets.data ?? [])
  const income = item.type === 'income'
  const txType = income ? 'income' : 'expense'
  const now = today()
  // a salary whose next date is next month: tapping Receive now takes that one early, not this month's
  const early = income && isLaterMonth(item.next_due_date, now)
  const [date, setDate] = useState(early ? item.next_due_date : now)
  const waiting = useOwed(!income)
  const owed = income ? [] : owedOn(item, waiting.owed)
  // what else is on this bill: the services charged to it, and what's still owed on it
  const parts = [...charges.map((c) => ({ id: c.id, name: billTitle(c), amount: Number(c.amount) })),
    ...owed.map((x) => ({ id: x.id, name: x.description ?? '', amount: Number(x.amount) }))]
  // the usual total and prices, until typed over
  const [typed, setTyped] = useState<string | null>(null)
  const amount = typed ?? String(round2(parts.reduce((n, c) => n + c.amount, payOn(item, item.next_due_date))))
  const [typedPart, setTypedPart] = useState<Record<string, string>>({})
  const partOf = (id: string) => Number(typedPart[id] ?? parts.find((c) => c.id === id)?.amount) || 0
  const ownPart = round2(parts.reduce((n, c) => n - partOf(c.id), Number(amount) || 0))
  // what the advances take off: worked out from the date and amount until typed over
  const [typedOff, setTypedOff] = useState<string | null>(null)
  // what "Paid from" is set to, once changed: a bill paid outside the wallets has no wallet, fee or wallet amount
  const [via, setVia] = useState('')
  const outside = !income && (via === OFF || via === LOAN)
  // money you borrowed, newest first, paid back or not (salary advances live on their salary). A failure only hides the choice.
  const borrowed = useQuery(async () => (income
    ? { data: [], error: null }
    : await db().from('loans').select('*').eq('direction', 'borrowed').is('recurring_item_id', null)
      .order('date', { ascending: false }).order('created_at', { ascending: false })), [income])
  const loans = (borrowed.data ?? []) as Loan[]

  // The salary's advances and their repayments (a salary only: a bill has none).
  const adv = useQuery(async () => {
    if (!income) return { data: { loans: [] as Loan[], payments: [] as LoanPayment[] }, error: null }
    const ln = await db().from('loans').select('*').eq('recurring_item_id', item.id)
    if (ln.error) return { data: null, error: ln.error } // no data: Receive waits (Retry is shown)
    const ids = ln.data.map((l) => l.id as string)
    const lp = ids.length ? await db().from('loan_payments').select('*').in('loan_id', ids) : { data: [], error: null }
    if (lp.error) return { data: null, error: lp.error }
    return { data: { loans: ln.data as Loan[], payments: (lp.data ?? []) as LoanPayment[] }, error: null }
  }, [item.id])
  const A = adv.data
  const left = (l: Loan) => (A ? loanStatus(l, A.payments, now).left : 0)
  const open = A ? advancesOf(item.id, A.loans).filter((l) => left(l) > 0) : []
  const autoOff = A ? takeOffs({ id: item.id, amount: Math.max(0, Number(amount) || 0) }, [date], A.loans, A.payments)[0] : 0
  const takeOff = typedOff ?? String(autoOff)
  // what the advances taken by then still owe: no more can come off
  const owedBy = round2(open.filter((l) => l.date <= date).reduce((n, l) => n + left(l), 0))

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const walletId = outside ? null : str(f, 'wallet_id')
    const loanId = via === LOAN ? str(f, 'loan_id') : null
    if (via === LOAN && !loanId) return setError(t('wallet.chooseLoan'))
    const fee = outside ? 0 : Number(f.get('fee') || 0)  // no box on a salary
    const problem = outside ? null : walletProblem({ paid: true, walletCount: offered.length, walletId, fee })
    if (problem) return setError(t(WALLET_PROBLEM_KEY[problem]))
    const paid = Number(amount)
    const off = open.length ? Number(takeOff || 0) : 0
    if (!Number.isFinite(off) || off < 0 || off > paid + 0.005 || off > owedBy + 0.005) return setError(t('rec.problem.takeOff'))
    if (parts.length && ownPart <= 0) return setError(t('rec.problem.charges'))
    setSaving(true)
    try {
      await run(db().rpc(parts.length ? 'pay_bill_with_charges' : 'pay_recurring', {
        ...(parts.length ? { charges: Object.fromEntries(charges.map((c) => [c.id, partOf(c.id)])) } : {}),
        ...(owed.length ? { p_owed: Object.fromEntries(owed.map((x) => [x.id, partOf(x.id)])) } : {}),
        item_id: item.id, paid_amount: paid, paid_on: date, p_wallet_id: walletId,
        p_wallet_amount: base && !outside ? walletAmountFor(str(f, 'wallet_amount'), paid + fee, item.currency, base, rates) : null,
        ...(off > 0 ? { p_take_off: off } : {}),
        ...(fee > 0 ? { p_fee: fee } : {}),
        ...(outside ? { p_off_wallet: true, p_loan_id: loanId } : {}),
      }))
      if (walletId) writeLastWallet(txType, walletId)
      onPaid()
    } catch (err) {
      const message = (err as Error).message
      setError(/more than the (salary|advances owe)/.test(message) ? t('rec.problem.takeOff') : message)
      setSaving(false)
    }
  }

  // The due date goes along, so a second tap (or a retried request) doesn't skip the following one too.
  const skip = async () => {
    setError(null)
    setSaving(true)
    try {
      await run(db().rpc('skip_recurring', { item_id: item.id, due: item.next_due_date }))
      onPaid()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t(income ? 'rec.receiveTitle' : 'rec.payTitle')}: {billTitle(item)}</DialogTitle>
        </DialogHeader>
        <div className="text-sm text-muted-foreground">
          <p>{t('rec.nextDue')}: <Day date={item.next_due_date} /></p>
          <p className="text-xs">{t(income ? 'rec.skipHintIncome' : 'rec.skipHint')}</p>
          {early && (
            <p className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-400">
              {t('rec.receiveEarly').replace('{x}', formatDay(item.next_due_date, lang, now))}
            </p>
          )}
        </div>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          {/* side by side, except on the smallest phones, where the date would be cut off */}
          <Field label={`${t(parts.length ? 'rec.billTotal' : 'common.amount')} (${item.currency})`} htmlFor="pay-amount" className="col-span-2 min-[360px]:col-span-1">
            <Input id="pay-amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required
              value={amount} onChange={(e) => setTyped(e.target.value)} />
          </Field>
          <Field label={t('common.date')} htmlFor="pay-date" className="col-span-2 min-[360px]:col-span-1">
            <Input id="pay-date" name="date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {parts.length > 0 && (
            <fieldset className="col-span-2 flex flex-col gap-2 rounded-lg border p-3">
              <legend className="px-1 text-sm font-medium">{t('rec.onThisBill')}</legend>
              <p className="text-xs text-muted-foreground">{t('rec.chargesHint')}</p>
              {parts.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-3">
                  <label htmlFor={`charge-${c.id}`} className="min-w-0 truncate text-sm">{c.name}</label>
                  <Input id={`charge-${c.id}`} type="number" inputMode="decimal" step="0.01" min="0" className="w-28 shrink-0"
                    value={typedPart[c.id] ?? String(c.amount)} onChange={(e) => setTypedPart({ ...typedPart, [c.id]: e.target.value })} />
                </div>
              ))}
              <p aria-live="polite" className={cn('flex justify-between gap-3 border-t pt-2 text-sm', ownPart <= 0 && 'text-destructive')}>
                <span className="min-w-0 truncate">{t('rec.ownPart').replace('{x}', billTitle(item))}</span>
                <span className="whitespace-nowrap font-medium">{formatMoney(ownPart, item.currency, lang)}</span>
              </p>
            </fieldset>
          )}
          {wallets.error && <div className="col-span-2"><ErrorBox message={wallets.error} onRetry={wallets.reload} /></div>}
          {waiting.error && <div className="col-span-2"><ErrorBox message={waiting.error} onRetry={waiting.reload} /></div>}
          {adv.error && <div className="col-span-2"><ErrorBox message={adv.error} onRetry={adv.reload} /></div>}
          {open.length > 0 && (
            <Field label={t('rec.takeOff')} htmlFor="pay-take-off" className="col-span-2" live
              hint={t('rec.intoWallet').replace('{x}', formatMoney(round2((Number(amount) || 0) - (Number(takeOff) || 0)), item.currency, lang))}>
              <Input id="pay-take-off" type="number" inputMode="decimal" step="0.01" min="0" value={takeOff}
                onChange={(e) => setTypedOff(e.target.value)} />
            </Field>
          )}
          {wallets.data && offered.length > 0 && (
            <WalletSelect
              id="pay-wallet"
              label={t(income ? 'wallet.receivedInto' : 'wallet.paidFrom')}
              wallets={offered}
              defaultValue={startWallet({ current: null, remembered: readLastWallet(txType), wallets: offered })}
              required
              className="col-span-2"
              extra={income ? undefined : [
                { value: OFF, label: t('wallet.offWallet') },
                ...(loans.length ? [{ value: LOAN, label: t('wallet.withLoan') }] : []),
              ]}
              onChange={setVia}
              hint={outside ? t('wallet.offWalletHint') : undefined}
            />
          )}
          {via === LOAN && !income && (
            <Field label={t('wallet.whichLoan')} htmlFor="pay-loan" className="col-span-2">
              <NativeSelect id="pay-loan" name="loan_id" required defaultValue="" className="w-full">
                <NativeSelectOption value="" disabled>{t('wallet.chooseLoan')}</NativeSelectOption>
                {loans.map((l) => (
                  <NativeSelectOption key={l.id} value={l.id}>
                    {`${l.person} · ${formatMoney(Number(l.amount), base ?? 'EGP', lang)} · ${formatDay(l.date, lang, now)}`}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {wallets.data && offered.length > 0 && base && item.currency !== base && !outside && (
            <WalletAmountField id="pay-wallet-amount" type={txType} currency={item.currency} base={base} rates={rates} className="col-span-2" />
          )}
          {wallets.data && offered.length > 0 && !income && !outside && (
            <Field label={item.currency === base ? t('wallet.fee') : `${t('wallet.fee')} (${item.currency})`} htmlFor="pay-fee" className="col-span-2" hint={t('tx.feeHint')}>
              <Input id="pay-fee" name="fee" type="number" inputMode="decimal" step="0.01" min="0" />
            </Field>
          )}
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="ghost" className="sm:me-auto" disabled={saving} onClick={skip}>{t('rec.skip')}</Button>
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            {/* a salary waits for its advances, so it's never received without taking them off; a bill for what's still owed on it */}
            <Button type="submit" disabled={saving || !wallets.data || !adv.data || !waiting.data}>{t(income ? 'rec.receive' : 'rec.pay')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

import { useState, type FormEvent } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { Day, Field, Money, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { round2, today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { advancesOf, loanProblem, loanStatus } from '@/lib/loans'
import { usePrefs } from '@/lib/prefs'
import { billTitle } from '@/lib/recurringGroups'
import { choosableWallets } from '@/lib/walletRules'
import { cn } from '@/lib/utils'
import type { Currency, Loan, LoanPayment, RecurringItem, Wallet } from '@/types'

/** Under a salary: what its advances take off the next payday, and what reaches you. Amounts never break apart. */
export function AdvanceLine({ off, amount, currency }: { off: number; amount: number; currency: Currency }) {
  const { t } = usePrefs()
  if (off <= 0) return null
  return (
    <div className="text-xs text-muted-foreground">
      {t('inc.advanceOff')} <Money amount={off} currency={currency} className="whitespace-nowrap" /> · {t('inc.toYou')}{' '}
      <Money amount={round2(amount - off)} currency={currency} className="whitespace-nowrap font-medium text-foreground" />
    </div>
  )
}

/**
 * A salary's window for its advances, opened from Income and Recurring: money from that salary paid early (cut, all of it
 * off the next payday) or lent by work (a set amount off each payday). Each is a borrowed loan tied to the salary, kept off
 * the Loans page; Receive takes it off (takeOffs, pay_recurring).
 */
export function SalaryAdvances({ salary, loans, payments, wallets, onClose, onChanged }: {
  salary: RecurringItem
  loans: Loan[]
  payments: LoanPayment[]
  wallets: Wallet[]
  onClose: () => void
  onChanged: () => void
}) {
  const { t } = usePrefs()
  const now = today()
  const open = advancesOf(salary.id, loans).filter((l) => !loanStatus(l, payments, now).closed)
  // with none yet, the window opens straight on the form
  const [editing, setEditing] = useState<Loan | 'new' | null>(open.length ? null : 'new')
  const [error, setError] = useState<string | null>(null)

  const remove = async (l: Loan) => {
    if (!confirm(t('adv.confirmDelete'))) return
    setError(null)
    try {
      await run(db().from('loans').delete().eq('id', l.id))
      onChanged()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle className="break-words">{t('adv.title').replace('{x}', billTitle(salary))}</DialogTitle></DialogHeader>
        {editing ? (
          <AdvanceForm key={editing === 'new' ? 'new' : editing.id} salary={salary} loan={editing === 'new' ? null : editing}
            payments={payments} wallets={wallets}
            onCancel={open.length ? () => setEditing(null) : onClose}
            onSaved={() => { setEditing(null); onChanged() }} />
        ) : (
          <div className="flex flex-col gap-3">
            {open.length > 0 && (
              <ul className="divide-y rounded-lg border">
                {open.map((l) => {
                  const s = loanStatus(l, payments, now)
                  return (
                    <li key={l.id} className="flex items-center gap-2 p-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium">
                          <Money amount={Number(l.amount)} currency={salary.currency} className="whitespace-nowrap" />
                          <span className="font-normal text-muted-foreground"> · <Day date={l.date} /></span>
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {l.take_off == null ? t('adv.cut') : (
                            <>{t('adv.loan')} · <Money amount={Number(l.take_off)} currency={salary.currency} className="whitespace-nowrap" /> {t('loans.eachPayday')}</>
                          )}
                          {s.paid > 0 && <> · <Money amount={s.left} currency={salary.currency} className="whitespace-nowrap" /> {t('loans.left')}</>}
                        </div>
                      </div>
                      <Button variant="ghost" size="icon-sm" aria-label={t('common.edit')} onClick={() => setEditing(l)}><Pencil /></Button>
                      <Button variant="ghost" size="icon-sm" aria-label={t('common.delete')} onClick={() => void remove(l)}><Trash2 /></Button>
                    </li>
                  )
                })}
              </ul>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>{t('common.close')}</Button>
              <Button type="button" onClick={() => setEditing('new')}><Plus />{t('adv.add')}</Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function AdvanceForm({ salary, loan, payments, wallets, onCancel, onSaved }: {
  salary: RecurringItem
  loan: Loan | null
  payments: LoanPayment[]
  wallets: Wallet[]
  onCancel: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  // cut: all of it off the next payday (take_off null); loan: a set amount off each payday
  const [kind, setKind] = useState<'cut' | 'loan'>(loan?.take_off != null ? 'loan' : 'cut')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets, loan?.wallet_id)
  // what came off already: the amount can't go below it, nor the date after the first time it came off
  const paidSoFar = loan ? loanStatus(loan, payments, '').paid : 0
  const firstRepayment = loan
    ? payments.filter((p) => p.loan_id === loan.id).reduce<string | null>((d, p) => (d === null || p.date < d ? p.date : d), null)
    : null

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const amount = Number(f.get('amount'))
    const date = String(f.get('date'))
    const problem = loanProblem({ amount, paidSoFar, date, firstRepayment })
    if (problem) return setError(t(`loans.problem.${problem}`))
    const row = {
      direction: 'borrowed' as const, person: loan?.person ?? billTitle(salary), amount, date, wallet_id: str(f, 'wallet_id'),
      due_date: null, note: str(f, 'note'), recurring_item_id: salary.id,
      take_off: kind === 'loan' ? Number(f.get('take_off')) : null,
    }
    setError(null)
    setSaving(true)
    try {
      await run(loan ? db().from('loans').update(row).eq('id', loan.id) : db().from('loans').insert(row))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-3">
      <div role="radiogroup" aria-label={t('adv.kind')} className="col-span-2 grid grid-cols-2 gap-2">
        {(['cut', 'loan'] as const).map((k) => (
          <Button key={k} type="button" role="radio" aria-checked={kind === k} variant={kind === k ? 'default' : 'outline'}
            className={cn('h-auto min-h-9 whitespace-normal', kind === k && 'shadow-sm')} onClick={() => setKind(k)}>
            {t(k === 'cut' ? 'adv.cut' : 'adv.loan')}
          </Button>
        ))}
        <p aria-live="polite" className="col-span-2 text-xs text-muted-foreground">{t(kind === 'cut' ? 'adv.cutHint' : 'adv.loanHint')}</p>
      </div>
      {/* side by side, except on the smallest phones, where the date would be cut off */}
      <Field label={t('common.amount')} htmlFor="amount" className="col-span-2 min-[360px]:col-span-1">
        <Input id="amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus
          defaultValue={loan?.amount} />
      </Field>
      <Field label={t('common.date')} htmlFor="date" className="col-span-2 min-[360px]:col-span-1">
        <Input id="date" name="date" type="date" required defaultValue={loan?.date ?? today()} />
      </Field>
      {kind === 'loan' && (
        <Field label={t('loans.takeOff')} htmlFor="take_off" className="col-span-2">
          <Input id="take_off" name="take_off" type="number" inputMode="decimal" step="0.01" min="0.01" required
            defaultValue={loan?.take_off ?? ''} />
        </Field>
      )}
      {offered.length > 0 && (
        <WalletSelect id="wallet" label={t('loans.receivedInto')} wallets={offered} defaultValue={loan?.wallet_id ?? null}
          required={false} className="col-span-2" />
      )}
      <Field label={t('common.notes')} htmlFor="note" className="col-span-2">
        <Textarea id="note" name="note" rows={2} defaultValue={loan?.note ?? ''} />
      </Field>
      {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
      <DialogFooter className="col-span-2">
        <Button type="button" variant="outline" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button type="submit" disabled={saving}>{t('common.save')}</Button>
      </DialogFooter>
    </form>
  )
}

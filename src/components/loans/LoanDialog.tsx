import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { loanProblem } from '@/lib/loans'
import { usePrefs } from '@/lib/prefs'
import { choosableWallets, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { firstOpeningDate } from '@/lib/wallets'
import { cn } from '@/lib/utils'
import type { Loan, LoanDirection, Wallet } from '@/types'

/** Add or edit a loan: money lent to someone (out of a wallet) or borrowed from someone (into a wallet, or none).
 *  Salary advances have their own window on the salary (SalaryAdvances). */
export function LoanDialog({ loan, preset, wallets, paidSoFar, firstRepayment, names, onClose, onSaved }: {
  loan: Loan | null
  /** "Add more" on a person: a new loan starts with their name and direction. */
  preset?: { person: string; direction: LoanDirection }
  wallets: Wallet[]
  /** What has already been paid back on this loan (0 for a new one): the amount can't go below it. */
  paidSoFar: number
  /** The date of this loan's earliest repayment (null for none): the loan can't be dated after it. */
  firstRepayment: string | null
  /** Names already used, offered as suggestions. */
  names: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [direction, setDirection] = useState<LoanDirection>(loan?.direction ?? preset?.direction ?? 'lent')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets, loan?.wallet_id)
  const firstOpening = firstOpeningDate(wallets)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const amount = Number(f.get('amount'))
    const date = String(f.get('date'))
    const walletId = str(f, 'wallet_id')
    const problem = loanProblem({ amount, paidSoFar, date, dueDate: str(f, 'due_date'), firstRepayment })
    if (problem) return setError(t(`loans.problem.${problem}`))
    // borrowed money can stay out of the wallets (spent straight away): the loan is still kept, to remember paying it back
    const walletIssue = direction === 'borrowed' ? null : walletProblem({
      paid: true, walletCount: offered.length, walletId, beforeWallets: firstOpening !== null && date < firstOpening,
    })
    if (walletIssue) return setError(t(WALLET_PROBLEM_KEY[walletIssue]))
    const row = {
      direction, person: String(f.get('person')).trim(), amount, date, wallet_id: walletId,
      due_date: str(f, 'due_date'), note: str(f, 'note'),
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
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{t(loan ? 'loans.edit' : 'loans.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <div role="radiogroup" aria-label={t('loans.title')} className="col-span-2 grid grid-cols-2 gap-2">
            {(['lent', 'borrowed'] as const).map((d) => (
              <Button key={d} type="button" role="radio" aria-checked={direction === d}
                variant={direction === d ? 'default' : 'outline'} className={cn(direction === d && 'shadow-sm')}
                onClick={() => { setDirection(d); setError(null) }}>
                {t(`loans.${d}`)}
              </Button>
            ))}
          </div>
          <Field label={t(direction === 'lent' ? 'loans.lentTo' : 'loans.borrowedFrom')} htmlFor="person" className="col-span-2">
            <Input id="person" name="person" required autoFocus={!loan && !preset} defaultValue={loan?.person ?? preset?.person} list="loan-people" />
            <datalist id="loan-people">{names.map((n) => <option key={n} value={n} />)}</datalist>
          </Field>
          <Field label={t('common.amount')} htmlFor="amount">
            <Input id="amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required
              autoFocus={!loan && !!preset} defaultValue={loan?.amount} />
          </Field>
          <Field label={t('common.date')} htmlFor="date">
            <Input id="date" name="date" type="date" required defaultValue={loan?.date ?? today()} />
          </Field>
          {offered.length > 0 && (
            <WalletSelect id="wallet" label={t(direction === 'lent' ? 'wallet.paidFrom' : 'loans.receivedInto')} wallets={offered}
              defaultValue={loan?.wallet_id ?? null} required={false} className="col-span-2" />
          )}
          <Field label={t('loans.dueDate')} htmlFor="due_date" className="col-span-2">
            <Input id="due_date" name="due_date" type="date" defaultValue={loan?.due_date ?? ''} />
          </Field>
          <Field label={t('common.notes')} htmlFor="note" className="col-span-2">
            <Textarea id="note" name="note" rows={2} defaultValue={loan?.note ?? ''} />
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

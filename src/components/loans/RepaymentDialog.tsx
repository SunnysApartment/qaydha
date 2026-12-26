import { useState, type FormEvent } from 'react'
import { Field, Money, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { paymentProblem } from '@/lib/loans'
import { usePrefs } from '@/lib/prefs'
import { choosableWallets, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { firstOpeningDate } from '@/lib/wallets'
import type { Currency, Loan, LoanPayment, Wallet } from '@/types'

/** Record part (or all) of a loan paid back, or edit / delete one repayment. */
export function RepaymentDialog({ loan, payment, left, wallets, base, onClose, onSaved }: {
  loan: Loan
  payment: LoanPayment | null
  /** What is still left on the loan, not counting this repayment. */
  left: number
  wallets: Wallet[]
  base: Currency
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets, payment?.wallet_id, loan.wallet_id)
  const firstOpening = firstOpeningDate(wallets)

  const act = async (send: () => Parameters<typeof run>[0]) => {
    setError(null)
    setSaving(true)
    try {
      await run(send())
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const amount = Number(f.get('amount'))
    const date = String(f.get('date'))
    const walletId = str(f, 'wallet_id')
    const problem = paymentProblem({ amount, left, date, loanDate: loan.date })
    if (problem) return setError(t(`loans.problem.${problem}`))
    const walletIssue = walletProblem({
      paid: true, walletCount: offered.length, walletId, beforeWallets: firstOpening !== null && date < firstOpening,
    })
    if (walletIssue) return setError(t(WALLET_PROBLEM_KEY[walletIssue]))
    const row = { loan_id: loan.id, amount, date, wallet_id: walletId, note: str(f, 'note') }
    void act(() => (payment ? db().from('loan_payments').update(row).eq('id', payment.id) : db().from('loan_payments').insert(row)))
  }

  const remove = () => {
    if (payment && confirm(t('common.confirmDelete'))) void act(() => db().from('loan_payments').delete().eq('id', payment.id))
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(payment ? 'loans.editPayment' : 'loans.recordPayment')} · {loan.person}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t('loans.leftNow')} <Money amount={left} currency={base} /></p>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.amount')} htmlFor="amount">
            <Input id="amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus
              defaultValue={payment?.amount ?? left} />
          </Field>
          <Field label={t('common.date')} htmlFor="date">
            <Input id="date" name="date" type="date" required defaultValue={payment?.date ?? today()} />
          </Field>
          {offered.length > 0 && (
            <WalletSelect id="wallet" label={t(loan.direction === 'lent' ? 'wallet.receivedInto' : 'wallet.paidFrom')} wallets={offered}
              defaultValue={startWallet({ current: payment?.wallet_id ?? null, remembered: loan.wallet_id, wallets: offered, editing: !!payment })}
              required={false} className="col-span-2" />
          )}
          <Field label={t('common.notes')} htmlFor="note" className="col-span-2">
            <Textarea id="note" name="note" rows={2} defaultValue={payment?.note ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            {payment && <Button type="button" variant="destructive" className="sm:me-auto" disabled={saving} onClick={remove}>{t('common.delete')}</Button>}
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

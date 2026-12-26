import { useState, type FormEvent } from 'react'
import { Field, Money, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { splitPayment, type PersonGroup } from '@/lib/loans'
import { usePrefs } from '@/lib/prefs'
import { choosableWallets, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { firstOpeningDate } from '@/lib/wallets'
import type { Currency, LoanPayment, Wallet } from '@/types'

/** One payment toward everything a person owes you (or you owe them): saved as repayments on their oldest loans first. */
export function PersonPaymentDialog({ group, payments, wallets, base, onClose, onSaved }: {
  group: PersonGroup
  payments: LoanPayment[]
  wallets: Wallet[]
  base: Currency
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets)
  const firstOpening = firstOpeningDate(wallets)
  const newest = [...group.loans].sort((a, b) => b.date.localeCompare(a.date))[0]

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const amount = Number(f.get('amount'))
    const date = String(f.get('date'))
    const walletId = str(f, 'wallet_id')
    const split = splitPayment({ loans: group.loans, payments, amount, date })
    if (split.problem) return setError(t(`loans.problem.${split.problem}`))
    const walletIssue = walletProblem({
      paid: true, walletCount: offered.length, walletId, beforeWallets: firstOpening !== null && date < firstOpening,
    })
    if (walletIssue) return setError(t(WALLET_PROBLEM_KEY[walletIssue]))
    setError(null)
    setSaving(true)
    try {
      // One request, so the parts are saved together or not at all.
      await run(db().from('loan_payments').insert(split.portions.map((p) => ({
        loan_id: p.loanId, amount: p.amount, date, wallet_id: walletId, note: str(f, 'note'),
      }))))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t(group.direction === 'lent' ? 'loans.paidMe' : 'loans.iPaid').replace('{x}', group.person)}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {t('loans.leftNow')} <Money amount={group.left} currency={base} /> · {t('loans.oldestFirst')}
        </p>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.amount')} htmlFor="amount">
            <Input id="amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus
              defaultValue={group.left} />
          </Field>
          <Field label={t('common.date')} htmlFor="date">
            <Input id="date" name="date" type="date" required defaultValue={today()} />
          </Field>
          {offered.length > 0 && (
            <WalletSelect id="wallet" label={t(group.direction === 'lent' ? 'wallet.receivedInto' : 'wallet.paidFrom')} wallets={offered}
              defaultValue={startWallet({ current: null, remembered: newest?.wallet_id ?? null, wallets: offered })}
              required={false} className="col-span-2" />
          )}
          <Field label={t('common.notes')} htmlFor="note" className="col-span-2">
            <Textarea id="note" name="note" rows={2} />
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

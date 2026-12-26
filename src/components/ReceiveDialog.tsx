import { useState, type FormEvent } from 'react'
import { ErrorBox, Field, str } from '@/components/common'
import { WalletAmountField } from '@/components/wallets/WalletAmountField'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { today } from '@/lib/calculations'
import { db, run, useBasics } from '@/lib/data'
import { isPlanLine } from '@/lib/installments'
import { usePrefs } from '@/lib/prefs'
import { useWallets } from '@/lib/walletData'
import { choosableWallets, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { readLastWallet, walletAmountFor, writeLastWallet } from '@/lib/wallets'
import type { Transaction } from '@/types'

/** Mark a planned/pending transaction received or paid; the last row of a project or gam3ya closes it. With `save`, the
 *  same form does another job (an installment's "Pay the rest", or editing a paid payment), starting on `amount`/`date`. */
export function ReceiveDialog({ tx, onClose, onDone, title, action, amount: startAmount, date: startDate, save }: {
  tx: Transaction; onClose: () => void; onDone: () => void
  title?: string; action?: string; amount?: number; date?: string
  save?: (v: { amount: number; date: string; walletId: string | null; walletAmount: number | null }) => Promise<unknown>
}) {
  const { t } = usePrefs()
  const wallets = useWallets()
  const basics = useBasics()
  const base = basics.data?.settings.base_currency
  const rates = basics.data?.rates ?? {}
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets.data ?? [], tx.wallet_id)
  // a gam3ya's or an installment's payment keeps its own amount: no fee there
  const withFee = tx.type === 'expense' && !save && tx.source_type !== 'gam3ya' && !isPlanLine(tx) && offered.length > 0

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const walletId = str(f, 'wallet_id')
    const fee = withFee ? Number(f.get('fee') || 0) : 0
    const problem = walletProblem({ paid: true, walletCount: offered.length, walletId, fee })
    if (problem) return setError(t(WALLET_PROBLEM_KEY[problem]))
    setSaving(true)
    try {
      const amount = Number(f.get('amount'))
      const date = String(f.get('date'))
      const walletAmount = base ? walletAmountFor(str(f, 'wallet_amount'), amount + fee, tx.currency, base, rates) : null
      if (save) await save({ amount, date, walletId, walletAmount })
      else await run(db().rpc('receive_transaction', {
        tx_id: tx.id, paid_amount: amount, paid_on: date, p_wallet_id: walletId, p_wallet_amount: walletAmount, ...(fee > 0 ? { p_fee: fee } : {}),
      }))
      if (walletId) writeLastWallet(tx.type, walletId)
      onDone()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>{title ?? `${t('recv.title')}: ${tx.description}`}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={`${t('common.amount')} (${tx.currency})`} htmlFor="recv-amount">
            <Input id="recv-amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus defaultValue={startAmount ?? tx.amount} />
          </Field>
          <Field label={t('common.date')} htmlFor="recv-date">
            <Input id="recv-date" name="date" type="date" required defaultValue={startDate ?? today()} />
          </Field>
          {wallets.error && <div className="col-span-2"><ErrorBox message={wallets.error} onRetry={wallets.reload} /></div>}
          {wallets.data && offered.length > 0 && (
            <WalletSelect
              id="recv-wallet"
              label={t(tx.type === 'expense' ? 'wallet.paidFrom' : 'wallet.receivedInto')}
              wallets={offered}
              defaultValue={startWallet({ current: tx.wallet_id, remembered: readLastWallet(tx.type), wallets: offered })}
              required
              className="col-span-2"
            />
          )}
          {wallets.data && offered.length > 0 && base && tx.currency !== base && (
            <WalletAmountField id="recv-wallet-amount" type={tx.type} currency={tx.currency} base={base} rates={rates} defaultValue={tx.wallet_amount} className="col-span-2" />
          )}
          {wallets.data && withFee && (
            <Field label={tx.currency === base ? t('wallet.fee') : `${t('wallet.fee')} (${tx.currency})`} htmlFor="recv-fee" className="col-span-2" hint={t('tx.feeHint')}>
              <Input id="recv-fee" name="fee" type="number" inputMode="decimal" step="0.01" min="0" />
            </Field>
          )}
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving || !wallets.data}>{action ?? t(tx.type === 'expense' ? 'pay.action' : 'recv.action')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

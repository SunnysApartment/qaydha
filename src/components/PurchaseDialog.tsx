import { useState, type FormEvent } from 'react'
import { Field, str } from '@/components/common'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { boughtRow } from '@/lib/rows'
import { save } from '@/lib/sync'
import { choosableWallets, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { readLastWallet, writeLastWallet } from '@/lib/wallets'
import type { Currency, Wallet } from '@/types'

/** Mark a shopping/pharmacy item bought, optionally creating the expense (one RPC, atomic). `wallets` comes from the
 *  page's basics, so buying works offline wherever the page itself does; when they couldn't load, no wallet is asked
 *  for and the expense counts under "Not in a wallet". */
export function PurchaseDialog({ rpc, item, wallets, onClose, onDone }: {
  rpc: 'purchase_shopping_item' | 'purchase_pharmacy_item'
  item: { id: string; name: string; currency: Currency; estimated_price: number | null; quantity: number }
  wallets: Wallet[] | undefined
  onClose: () => void
  onDone: () => void
}) {
  const { t } = usePrefs()
  const [createExpense, setCreateExpense] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const estimate = item.estimated_price == null ? '' : Number(item.estimated_price) * Number(item.quantity)
  const offered = choosableWallets(wallets ?? [])

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    // Only an expense moves money, so only then does a wallet count.
    const walletId = createExpense ? str(f, 'wallet_id') : null
    const problem = walletProblem({ paid: createExpense, walletCount: offered.length, walletId })
    if (problem) return setError(t(WALLET_PROBLEM_KEY[problem]))
    setSaving(true)
    try {
      const values = {
        item_id: item.id,
        price: Number(f.get('price') || 0),
        bought_on: String(f.get('date')),
        create_expense: createExpense,
        p_wallet_id: walletId,
      }
      // Shopping can be bought offline (sent later; the database refuses a second purchase, so no double expense).
      await (rpc === 'purchase_shopping_item'
        ? save({
            table: 'shopping_items', op: 'purchase', rowId: item.id, values,
            row: boughtRow(item, values.bought_on, values.price),
          })
        : run(db().rpc(rpc, values)))
      if (walletId) writeLastWallet('expense', walletId)
      onDone()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>{t('shop.buy')}: {item.name}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={`${t('shop.actual')} (${item.currency})`} htmlFor="buy-price">
            <Input id="buy-price" name="price" type="number" inputMode="decimal" step="0.01" min="0" autoFocus defaultValue={estimate} />
          </Field>
          <Field label={t('common.date')} htmlFor="buy-date">
            <Input id="buy-date" name="date" type="date" required defaultValue={today()} />
          </Field>
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={createExpense} onChange={(e) => setCreateExpense(e.target.checked)} className="size-4 accent-primary" />
            {t('shop.createExpense')}
          </label>
          {createExpense && offered.length > 0 && (
            <WalletSelect
              id="buy-wallet"
              label={t('wallet.paidFrom')}
              wallets={offered}
              defaultValue={startWallet({ current: null, remembered: readLastWallet('expense'), wallets: offered })}
              required
              className="col-span-2"
            />
          )}
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('shop.buy')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

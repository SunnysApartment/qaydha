import { Field } from '@/components/common'
import { Input } from '@/components/ui/input'
import type { Rates } from '@/lib/calculations'
import { formatNumber } from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'
import type { Currency, TxType } from '@/types'

/** For money in another currency paid from (or into) a wallet: what really left or reached the wallet, in the base currency,
 *  from the bank or InstaPay message. Left empty, today's rate is saved (walletAmountFor), so the wallet never drifts. */
export function WalletAmountField({ id, type, currency, base, rates, defaultValue, className }: {
  id: string
  type: TxType
  currency: Currency
  base: Currency
  rates: Rates
  defaultValue?: number | null
  className?: string
}) {
  const { t, lang } = usePrefs()
  const rate = rates[currency]
  return (
    <Field label={t(type === 'income' ? 'wallet.amountIn' : 'wallet.amountOut').replace('{x}', base)} htmlFor={id} className={className}
      hint={rate ? t('wallet.amountHint').replace('{c}', currency).replace('{r}', formatNumber(rate, lang, 2)).replace('{x}', base) : undefined}>
      <Input id={id} name="wallet_amount" type="number" inputMode="decimal" step="0.01" min="0.01" defaultValue={defaultValue ?? undefined} />
    </Field>
  )
}

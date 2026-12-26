import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Trash2 } from 'lucide-react'
import { CurrencyOptions, Field, str } from '@/components/common'
import { WalletAmountField } from '@/components/wallets/WalletAmountField'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { today, type Rates } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { installmentProblem, installmentsCategoryId, type InstallmentProblem } from '@/lib/installments'
import { usePrefs } from '@/lib/prefs'
import { choosableWallets } from '@/lib/walletRules'
import { walletAmountFor } from '@/lib/wallets'
import { INSTALLMENT_KINDS, type Category, type Currency, type InstallmentKind, type InstallmentPlan, type Transaction, type Wallet } from '@/types'

const PROBLEM_KEY = {
  name: 'inst.problem.name', amount: 'inst.problem.amount', payments: 'inst.problem.payments', alreadyPaid: 'inst.problem.alreadyPaid',
  belowPaid: 'inst.problem.belowPaid', loanRequired: 'inst.problem.loanRequired', money: 'inst.problem.money',
} as const satisfies Record<InstallmentProblem, string>

const num = (v: string) => (v.trim() === '' ? null : Number(v))

/** Add or edit an installment. Saving makes or changes its unpaid payments; paid ones keep their money, date and wallet. */
export function InstallmentForm({ plan, lines, categories, wallets, base, rates, onClose, onSaved }: {
  plan: InstallmentPlan | null
  /** This installment's lines (payments and down payment). */
  lines: Transaction[]
  categories: Category[]
  wallets: Wallet[]
  base: Currency
  rates: Rates
  onClose: () => void
  onSaved: () => void
}) {
  const { t } = usePrefs()
  // Saving goes on if the form is closed meanwhile (a slow connection mustn't trap anyone in it).
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => { open.current = false }
  }, [])
  // Fixed when the form opens: a retry or a second tap saves the same installment, not another one.
  const [id] = useState(() => plan?.id ?? crypto.randomUUID())
  const downLine = lines.find((l) => l.source_type === 'installment_down') ?? null
  const paidLines = lines.filter((l) => l.source_type === 'installment_payment' && l.status === 'completed').length
  const [kind, setKind] = useState<InstallmentKind>(plan?.kind ?? 'shop')
  const [currency, setCurrency] = useState<Currency>(plan?.currency ?? base)
  const [alreadyPaid, setAlreadyPaid] = useState(String(plan?.already_paid ?? 0))
  const [down, setDown] = useState(plan?.down_payment != null ? String(plan.down_payment) : '')
  const [price, setPrice] = useState(String((plan?.cash_price ?? plan?.loan_amount) ?? ''))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const offered = choosableWallets(wallets, downLine?.wallet_id, plan?.loan_wallet_id)
  const borrowed = kind === 'bank' || kind === 'person'
  const showDownWallet = Number(down) > 0 && offered.length > 0
  const showLoanWallet = borrowed && Number(price) > 0 && currency === base && offered.length > 0
  const ownCategory = installmentsCategoryId(categories)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const name = String(f.get('name') ?? '').trim()
    const monthly = Number(f.get('monthly_amount'))
    const payments = Number(f.get('payments'))
    const downN = num(down)
    const priceN = num(price)
    const problem = installmentProblem({ name, kind, monthly, payments, alreadyPaid: Number(alreadyPaid), paidLines, down: downN, price: priceN })
    if (problem) return setError(t(PROBLEM_KEY[problem]).replace('{n}', String(Number(alreadyPaid) + paidLines)))
    setError(null)
    setSaving(true)
    const downWallet = showDownWallet ? str(f, 'down_wallet_id') : null
    try {
      await run(db().rpc('save_installment', {
        p: {
          id, new: !plan, name, kind, paid_to: str(f, 'paid_to'), monthly_amount: monthly, currency, payments, first_date: String(f.get('first_date')),
          already_paid: Number(alreadyPaid), down_payment: downN, down_wallet_id: downWallet, down_label: t('inst.down'),
          // in another currency: what it took from the wallet, fixed now so the wallet doesn't move with the rate
          down_wallet_amount: downWallet && downN && currency !== base ? walletAmountFor(str(f, 'wallet_amount'), downN, currency, base, rates) : null,
          cash_price: borrowed ? null : priceN, loan_amount: borrowed ? priceN : null,
          loan_wallet_id: showLoanWallet ? str(f, 'loan_wallet_id') : null,
          started_on: str(f, 'date') ?? plan?.started_on ?? today(), category_id: str(f, 'category_id'), notes: str(f, 'notes'),
        },
      }))
      if (open.current) onSaved()
    } catch (err) {
      const message = (err as Error).message
      setError(message.includes('loan money needs the base currency') ? t('inst.problem.loanCurrency').replace('{x}', base)
        : message.includes('fewer payments than paid') ? t('inst.problem.belowPaid').replace('{n}', String(Number(alreadyPaid) + paidLines))
        : message)
      setSaving(false)
    }
  }

  const remove = async () => {
    // the longer question only when deleting moves money back
    const movedMoney = paidLines > 0 || !!downLine || !!plan?.loan_wallet_id
    if (!plan || !confirm(t(movedMoney ? 'inst.deleteConfirm' : 'inst.deleteSimple').replace('{x}', plan.name))) return
    setSaving(true)
    try {
      await run(db().from('installments').delete().eq('id', plan.id))
      if (open.current) onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{t(plan ? 'inst.edit' : 'inst.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('inst.name')} htmlFor="inst-name" className="col-span-2">
            <Input id="inst-name" name="name" required autoFocus defaultValue={plan?.name ?? ''} />
          </Field>
          <Field label={t('inst.kind')} htmlFor="inst-kind">
            <NativeSelect id="inst-kind" value={kind} className="w-full" onChange={(e) => setKind(e.target.value as InstallmentKind)}>
              {INSTALLMENT_KINDS.map((k) => <NativeSelectOption key={k} value={k}>{t(`inst.kind.${k}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('inst.paidTo')} htmlFor="inst-paid-to">
            <Input id="inst-paid-to" name="paid_to" defaultValue={plan?.paid_to ?? ''} />
          </Field>
          <Field label={t('inst.monthly')} htmlFor="inst-monthly">
            <Input id="inst-monthly" name="monthly_amount" type="number" inputMode="decimal" step="0.01" min="0.01" required
              defaultValue={plan?.monthly_amount} />
          </Field>
          <Field label={t('common.currency')} htmlFor="inst-currency">
            <NativeSelect id="inst-currency" value={currency} className="w-full" onChange={(e) => setCurrency(e.target.value as Currency)}>
              <CurrencyOptions current={currency} />
            </NativeSelect>
          </Field>
          <Field label={t('inst.count')} htmlFor="inst-count">
            <Input id="inst-count" name="payments" type="number" inputMode="numeric" step="1" min="1" max="600" required
              defaultValue={plan?.payments ?? 12} />
          </Field>
          <Field label={t('inst.alreadyPaid')} htmlFor="inst-already" hint={t('inst.alreadyPaidHint')}>
            <Input id="inst-already" type="number" inputMode="numeric" step="1" min="0" value={alreadyPaid}
              onChange={(e) => setAlreadyPaid(e.target.value)} />
          </Field>
          {/* the date of the first payment after the ones paid before the app (paid ones in the app don't move it) */}
          <Field label={Number(alreadyPaid) > 0 ? t('inst.dateOf').replace('{n}', String(Number(alreadyPaid) + 1)) : t('inst.firstDate')}
            htmlFor="inst-first" className="col-span-2">
            <Input id="inst-first" name="first_date" type="date" required defaultValue={plan?.first_date ?? today()} />
          </Field>
          <Field label={t(kind === 'bank' ? 'inst.loanAmount' : kind === 'person' ? 'inst.lentAmount' : 'inst.cashPrice')} htmlFor="inst-price">
            <Input id="inst-price" type="number" inputMode="decimal" step="0.01" min="0.01" required={kind === 'bank'} value={price}
              onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Field label={t('inst.downAmount')} htmlFor="inst-down">
            <Input id="inst-down" type="number" inputMode="decimal" step="0.01" min="0.01" value={down} onChange={(e) => setDown(e.target.value)} />
          </Field>
          {(showDownWallet || showLoanWallet) && (
            <Field label={t('inst.startedOn')} htmlFor="inst-started" className="col-span-2">
              {/* named "date" so the wallet menus can say when it's before a wallet started */}
              <Input id="inst-started" name="date" type="date" required defaultValue={plan?.started_on ?? today()} />
            </Field>
          )}
          {showLoanWallet && (
            <WalletSelect id="inst-loan-wallet" name="loan_wallet_id" label={t('inst.loanWallet')} wallets={offered}
              defaultValue={plan?.loan_wallet_id ?? null} required={false} className="col-span-2" />
          )}
          {showDownWallet && (
            <WalletSelect id="inst-down-wallet" name="down_wallet_id" label={t('inst.downWallet')} wallets={offered}
              defaultValue={downLine?.wallet_id ?? null}
              required={false} className="col-span-2" />
          )}
          {showDownWallet && currency !== base && (
            <WalletAmountField id="inst-down-wallet-amount" type="expense" currency={currency} base={base} rates={rates}
              defaultValue={downLine?.wallet_amount} className="col-span-2" />
          )}
          <Field label={t('common.category')} htmlFor="inst-category" className="col-span-2" hint={plan ? t('inst.renameNote') : undefined}>
            <NativeSelect id="inst-category" name="category_id" defaultValue={plan ? plan.category_id ?? '' : ownCategory ?? ''} className="w-full">
              {/* a new installment with no category picked goes in "Installments", made for it */}
              {(!ownCategory || plan) && <NativeSelectOption value="">{plan ? t('common.none') : t('inst.newCategory')}</NativeSelectOption>}
              {/* the list may not have it yet (made by the first save): keep it, so saving doesn't clear it */}
              {plan?.category_id && !categories.some((c) => c.id === plan.category_id) && (
                <NativeSelectOption value={plan.category_id}>{t('inst.newCategory')}</NativeSelectOption>
              )}
              {categories.filter((c) => c.type === 'expense').map((c) => <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('common.notes')} htmlFor="inst-notes" className="col-span-2">
            <Textarea id="inst-notes" name="notes" rows={2} defaultValue={plan?.notes ?? ''} />
          </Field>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            {plan && <Button type="button" variant="ghost" className="sm:me-auto" disabled={saving} onClick={remove}><Trash2 />{t('common.delete')}</Button>}
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

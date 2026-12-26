import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Trash2 } from 'lucide-react'
import { Field, str } from '@/components/common'
import { Receipts } from '@/components/Receipts'
import { WalletSelect } from '@/components/wallets/WalletSelect'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/lib/auth'
import { currentMonth, formatMonth, round2, today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { billDate, billMonths, dateForPaid, type HomeBill } from '@/lib/homeBills'
import { usePrefs } from '@/lib/prefs'
import { addReceipts } from '@/lib/receiptFiles'
import { choosableWallets, startWallet, WALLET_PROBLEM_KEY, walletProblem } from '@/lib/walletRules'
import { firstOpeningDate, readLastWallet, writeLastWallet } from '@/lib/wallets'
import { HOME_BILL_KINDS, type HomeBillKind, type Wallet } from '@/types'

const MONTHS_OFFERED = 36

/** Add or edit a home bill. New bills start on this month; older ones are added by picking an older month. */
export function HomeBillDialog({ bill, kind, wallets, onClose, onSaved, onDelete, onReceiptsChange }: {
  bill: HomeBill | null
  /** The kind a new bill starts on. */
  kind: HomeBillKind
  wallets: Wallet[]
  onClose: () => void
  /** `stillOpen` is false when the form was closed during the save: another one may be open by then. */
  onSaved: (stillOpen: boolean) => void
  /** For a saved bill: shown as Delete. */
  onDelete?: () => void
  onReceiptsChange: () => void
}) {
  const { t, lang } = usePrefs()
  const { session } = useAuth()
  // Saving goes on if the form is closed meanwhile (a slow connection mustn't trap anyone in it).
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => { open.current = false }
  }, [])
  // Fixed when the form opens: a retry or a second tap saves the same bill, not another one.
  const [id] = useState(() => bill?.id ?? crypto.randomUUID())
  const [billKind, setBillKind] = useState(bill?.bill_kind ?? kind)
  const [paid, setPaid] = useState(bill ? bill.status === 'completed' : true)
  const [month, setMonth] = useState(bill?.bill_month.slice(0, 7) ?? currentMonth())
  const [date, setDate] = useState(bill?.date ?? today())
  // The date follows the month until it's typed over, so an old bill's money doesn't land today.
  const [dateTyped, setDateTyped] = useState(!!bill)
  const [pending, setPending] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const offered = choosableWallets(wallets, bill?.wallet_id)
  const walletStart = startWallet({ current: bill?.wallet_id ?? null, remembered: readLastWallet('expense'), wallets: offered, editing: !!bill })
  const firstOpening = firstOpeningDate(wallets)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const walletId = paid ? str(f, 'wallet_id') : null
    const fee = Number(f.get('fee') || 0)  // no box: not paid yet, or no wallets
    const beforeWallets = firstOpening !== null && date < firstOpening
    const problem = walletProblem({ paid, walletCount: offered.length, walletId, fee, beforeWallets })
    if (problem) return setError(t(WALLET_PROBLEM_KEY[problem]))
    setError(null)
    setSaving(true)
    try {
      await run(db().rpc('save_home_bill', {
        b: {
          id, bill_kind: billKind, bill_month: `${month}-01`, amount: Number(f.get('amount')), fee, date, paid, wallet_id: walletId,
          meter_reading: str(f, 'meter_reading'), notes: str(f, 'notes'),
          label: `${t(`home.${billKind}`)} · ${formatMonth(`${month}-01`, lang)}`,
        },
      }))
      // The bill is saved already: a receipt that fails is reported, and the bill is never saved twice.
      const uploadNow = !bill && session && pending.length
      if (uploadNow) setUploading(true)
      const failure = uploadNow ? await addReceipts(session.user.id, id, pending) : null
      if (failure) alert(t('receipts.notUploaded').replace('{x}', failure))
      if (walletId) writeLastWallet('expense', walletId)
      onSaved(open.current)
    } catch (err) {
      const message = (err as Error).message
      // the second name is the same refusal when two saves race
      const taken = message.includes('a bill for this month already exists') || message.includes('transactions_one_home_bill')
      setError(taken ? t('home.duplicate').replace('{x}', t(`home.${billKind}`)).replace('{m}', formatMonth(`${month}-01`, lang)) : message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{t(bill ? 'home.edit' : 'home.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('home.bill')} htmlFor="bill_kind">
            <NativeSelect id="bill_kind" value={billKind} onChange={(e) => setBillKind(e.target.value as HomeBillKind)} className="w-full">
              {HOME_BILL_KINDS.map((k) => <NativeSelectOption key={k} value={k}>{t(`home.${k}`)}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label={t('home.month')} htmlFor="bill_month">
            <NativeSelect id="bill_month" value={month} className="w-full"
              onChange={(e) => { setMonth(e.target.value); if (!dateTyped) setDate(billDate(e.target.value, today())) }}>
              {billMonths(currentMonth(), MONTHS_OFFERED, bill?.bill_month.slice(0, 7)).map((m) => (
                <NativeSelectOption key={m} value={m}>{formatMonth(`${m}-01`, lang)}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label={t('common.amount')} htmlFor="bill_amount">
            <Input id="bill_amount" name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required autoFocus
              defaultValue={bill ? round2(Number(bill.amount) - Number(bill.fee)) : undefined} />
          </Field>
          <Field label={t('home.paidQuestion')} htmlFor="bill_paid">
            <NativeSelect id="bill_paid" value={paid ? 'paid' : 'unpaid'} className="w-full"
              onChange={(e) => { const next = e.target.value === 'paid'; setPaid(next); setDate(dateForPaid(bill, next, date, today())) }}>
              <NativeSelectOption value="paid">{t('home.paid')}</NativeSelectOption>
              <NativeSelectOption value="unpaid">{t('home.notPaidYet')}</NativeSelectOption>
            </NativeSelect>
          </Field>
          <Field label={t(paid ? 'home.datePaid' : 'home.dateCame')} htmlFor="bill_date">
            <Input id="bill_date" name="date" type="date" required value={date} onChange={(e) => { setDate(e.target.value); setDateTyped(true) }} />
          </Field>
          {billKind !== 'internet' && (
            <Field label={t('home.reading')} htmlFor="bill_reading">
              <Input id="bill_reading" name="meter_reading" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={bill?.meter_reading ?? undefined} />
            </Field>
          )}
          {paid && offered.length > 0 && (
            // Remade with the month: it reads the date when it opens, for its "before this wallet started" note.
            <WalletSelect key={month} id="bill_wallet" label={t('wallet.paidFrom')} wallets={offered} defaultValue={walletStart} required={false} className="col-span-2" />
          )}
          {paid && offered.length > 0 && (
            <Field label={t('wallet.fee')} htmlFor="bill_fee" className="col-span-2" hint={t('tx.feeHint')}>
              <Input id="bill_fee" name="fee" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={bill && Number(bill.fee) > 0 ? bill.fee : ''} />
            </Field>
          )}
          <Field label={t('common.notes')} htmlFor="bill_notes" className="col-span-2">
            <Textarea id="bill_notes" name="notes" rows={2} defaultValue={bill?.notes ?? ''} />
          </Field>
          <div className="col-span-2">
            <Receipts transactionId={bill?.id ?? null} pending={pending} onPendingChange={setPending} onChange={onReceiptsChange} />
          </div>
          {error && <p role="alert" className="col-span-2 text-sm text-destructive">{error}</p>}
          <DialogFooter className="col-span-2">
            {onDelete && <Button type="button" variant="ghost" className="sm:me-auto" disabled={saving} onClick={onDelete}><Trash2 />{t('common.delete')}</Button>}
            <Button type="button" variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
            <Button type="submit" disabled={saving}>{uploading ? t('receipts.uploading') : t('common.save')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

import { useState, type FormEvent } from 'react'
import { CurrencyOptions, Field, Money, str } from '@/components/common'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { countText } from '@/i18n/count'
import { defaultPayout, effectiveTurn, formatMonth, gam3yaSchedule, round2, today } from '@/lib/calculations'
import { db, run } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import type { Currency, Gam3ya, Transaction } from '@/types'

/** Add or edit a gam3ya. Saving rebuilds its unpaid months and payout; paid ones are never touched. */
export function Gam3yaForm({ gam3ya, transactions, baseCurrency, onClose, onSaved }: {
  gam3ya: Gam3ya | null
  transactions: Transaction[]
  baseCurrency: Currency
  onClose: () => void
  onSaved: () => void
}) {
  const { t, lang } = usePrefs()
  const now = today()
  const anyPaid = transactions.some((x) => x.status === 'completed')
  const [monthly, setMonthly] = useState(gam3ya ? String(gam3ya.monthly_amount) : '')
  const [currency, setCurrency] = useState<Currency>(gam3ya?.currency ?? baseCurrency)
  const [start, setStart] = useState(gam3ya?.start_date ?? now)
  const [months, setMonths] = useState(gam3ya ? String(gam3ya.number_of_months) : '10')
  const [turn, setTurn] = useState(gam3ya ? String(gam3ya.receiving_month) : '1')
  const [paysInTurn, setPaysInTurn] = useState(gam3ya?.pays_in_turn ?? true)
  const [payout, setPayout] = useState(gam3ya ? String(gam3ya.expected_payout) : '')
  // A saved custom payout (e.g. after the organizer's fee) stays put; otherwise it follows the fields.
  const [payoutTouched, setPayoutTouched] = useState(!!gam3ya && Number(gam3ya.expected_payout)
    !== defaultPayout(Number(gam3ya.monthly_amount), gam3ya.number_of_months, gam3ya.pays_in_turn))
  const [paidMonths, setPaidMonths] = useState<string | null>(null)
  const [payoutReceived, setPayoutReceived] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const n = Number(months)
  // The chosen turn stays in state while months is retyped ("1" on the way to "12"); only its use is capped.
  const turnN = effectiveTurn(Number(turn), n)
  const sched = gam3yaSchedule({ start_date: start, number_of_months: n, receiving_month: turnN, pays_in_turn: paysInTurn }, now)
  const autoPayout = defaultPayout(Number(monthly) || 0, sched.months.length, paysInTurn)
  const shownPayout = payoutTouched ? payout : autoPayout > 0 ? String(autoPayout) : ''
  const shownPaid = paidMonths ?? String(sched.dueBefore)
  const totalPay = round2((Number(monthly) || 0) * sched.contributions.length)

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setError(null)
    setSaving(true)
    try {
      await run(db().rpc('save_gam3ya', {
        g: {
          id: gam3ya?.id ?? '', name: String(f.get('name')).trim(), monthly_amount: Number(monthly), currency,
          start_date: start, number_of_months: n, receiving_month: turnN, pays_in_turn: paysInTurn,
          expected_payout: Number(shownPayout), status: gam3ya?.status ?? 'active', notes: str(f, 'notes') ?? '',
          month_label: t('gam.month'), payout_label: t('gam.payout'),
        },
        paid_months: gam3ya ? 0 : Number(shownPaid),
        payout_received: !gam3ya && sched.payoutPast && payoutReceived,
      }))
      onSaved()
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{t(gam3ya ? 'gam.edit' : 'gam.add')}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="grid grid-cols-2 gap-3">
          <Field label={t('common.name')} htmlFor="name" className="col-span-2">
            <Input id="name" name="name" required autoFocus defaultValue={gam3ya?.name} />
          </Field>
          <Field label={`${t('gam.monthly')} (${currency})`} htmlFor="monthly">
            <Input id="monthly" type="number" inputMode="decimal" step="0.01" min="0.01" required
              value={monthly} onChange={(e) => setMonthly(e.target.value)} />
          </Field>
          <Field label={t('common.currency')} htmlFor="currency">
            <NativeSelect id="currency" value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}
              disabled={anyPaid} className="w-full">
              <CurrencyOptions current={currency} />
            </NativeSelect>
          </Field>
          <Field label={t('gam.startDate')} htmlFor="start_date">
            <Input id="start_date" type="date" required value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label={t('gam.months')} htmlFor="months">
            <Input id="months" type="number" inputMode="numeric" step="1" min="2" max="60" required
              value={months} onChange={(e) => setMonths(e.target.value)} />
          </Field>
          <Field label={t('gam.turn')} htmlFor="turn" className="col-span-2">
            <NativeSelect id="turn" value={String(turnN)} onChange={(e) => setTurn(e.target.value)} required className="w-full">
              {sched.months.map((m) => (
                <NativeSelectOption key={m.month} value={String(m.month)}>
                  {`${countText(t('gam.monthN'), m.month, lang)} · ${formatMonth(m.due_date, lang)}`}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <label className="col-span-2 flex items-center gap-2 text-sm">
            <input type="checkbox" checked={paysInTurn} onChange={(e) => setPaysInTurn(e.target.checked)} className="size-4 accent-primary" />
            {t('gam.paysInTurn')}
          </label>
          <Field label={`${t('gam.expectedPayout')} (${currency})`} htmlFor="payout" className="col-span-2">
            <Input id="payout" type="number" inputMode="decimal" step="0.01" min="0.01" required value={shownPayout}
              onChange={(e) => { setPayout(e.target.value); setPayoutTouched(true) }} />
          </Field>
          {!gam3ya && (
            <>
              <Field label={t('gam.paidMonths')} htmlFor="paid_months">
                <Input id="paid_months" type="number" inputMode="numeric" step="1" min="0" max={sched.contributions.length} required
                  value={shownPaid} onChange={(e) => setPaidMonths(e.target.value)} />
              </Field>
              {sched.payoutPast && (
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <input type="checkbox" checked={payoutReceived} onChange={(e) => setPayoutReceived(e.target.checked)}
                    className="size-4 accent-primary" />
                  {t('gam.payoutReceived')}
                </label>
              )}
            </>
          )}
          <Field label={t('common.notes')} htmlFor="notes" className="col-span-2">
            <Textarea id="notes" name="notes" rows={2} defaultValue={gam3ya?.notes ?? ''} />
          </Field>
          {sched.payout_date && totalPay > 0 && (
            <div className="col-span-2 flex flex-col gap-0.5 rounded-md bg-muted p-2 text-xs text-muted-foreground">
              <span>{t('gam.totalPay')}: <Money amount={totalPay} currency={currency} className="font-medium text-foreground" /></span>
              <span>
                {t('gam.payout')}: <Money amount={Number(shownPayout) || 0} currency={currency} className="font-medium text-foreground" />
                {' · '}{formatMonth(sched.payout_date, lang)}
              </span>
            </div>
          )}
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

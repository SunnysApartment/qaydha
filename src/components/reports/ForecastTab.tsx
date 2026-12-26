import { ErrorBox, Loading, Money } from '@/components/common'
import { RatesWarning } from '@/components/reports/parts'
import { currentMonth, formatMonth, monthRange, shiftMonth, today } from '@/lib/calculations'
import { db, fetchAll, useQuery, type Basics } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { forecast } from '@/lib/reports'
import { installmentMoves } from '@/lib/installments'
import { countedMoves, loanMoves, takeOffs } from '@/lib/loans'
import { balanceFromDate, walletBalances } from '@/lib/wallets'
import { cn } from '@/lib/utils'
import type { InstallmentPlan, Loan, LoanPayment, RecurringItem, Transaction, Transfer } from '@/types'

const MONTHS = 3

/** Balance today, then expected in / out and the month-end balance for this month and the next two (the dashboard's math). */
export function ForecastTab({ basics }: { basics: Basics }) {
  const { t, lang } = usePrefs()
  const { settings, wallets } = basics
  const balanceFrom = balanceFromDate(settings.starting_balance_date, wallets)
  const q = useQuery(async () => {
    const monthStart = `${currentMonth()}-01`
    const from = balanceFrom < monthStart ? balanceFrom : monthStart
    const until = monthRange(shiftMonth(currentMonth(), MONTHS - 1)).end
    const [done, open, rec, trf, ln, lp, bills, inst] = await Promise.all([
      fetchAll(() => db().from('transactions').select('*').eq('status', 'completed').gte('date', from).lte('date', until)),
      fetchAll(() => db().from('transactions').select('*').in('status', ['planned', 'pending'])),
      db().from('recurring_items').select('*'),
      fetchAll(() => db().from('transfers').select('*').gte('date', from).lte('date', until)),
      fetchAll(() => db().from('loans').select('*')),
      fetchAll(() => db().from('loan_payments').select('*')),
      fetchAll(() => db().from('transactions').select('*').eq('source_type', 'home_bill')),
      fetchAll(() => db().from('installments').select('*')),
    ])
    const error = done.error ?? open.error ?? rec.error ?? trf.error ?? ln.error ?? lp.error ?? bills.error ?? inst.error
    if (error) return { data: null, error }
    return {
      data: {
        transactions: [...(done.data ?? []), ...(open.data ?? [])] as Transaction[],
        transfers: (trf.data ?? []) as Transfer[],
        recurring: (rec.data ?? []) as RecurringItem[],
        homeBills: (bills.data ?? []) as Transaction[],
        moves: [...loanMoves((ln.data ?? []) as Loan[], (lp.data ?? []) as LoanPayment[]), ...installmentMoves((inst.data ?? []) as InstallmentPlan[])],
        loans: (ln.data ?? []) as Loan[],
        loanPayments: (lp.data ?? []) as LoanPayment[],
      },
      error: null,
    }
  }, [balanceFrom])

  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />
  if (!q.data) return <Loading />
  const base = settings.base_currency
  // With wallets, their total is today's balance (the Dashboard's rule); with none, the starting-balance rule applies.
  const walletTotal = wallets.length > 0
    ? {
      ...walletBalances({
        wallets, transactions: q.data.transactions, transfers: q.data.transfers, moves: q.data.moves, base, rates: basics.rates, today: today(),
      }),
      moves: countedMoves(q.data.moves, wallets), // later loan moves land in their month
    }
    : undefined
  const { transactions, recurring, homeBills, loans, loanPayments } = q.data // transfers and loan moves reach the forecast only through the wallet total
  const f = forecast({
    today: today(), months: MONTHS, settings, rates: basics.rates, wallets: walletTotal, transactions, recurring, homeBills,
    takeOff: (r, dates) => takeOffs(r, dates, loans, loanPayments, today()),
  })
  const max = Math.max(1, ...f.months.flatMap((m) => [m.expectedIn, m.expectedOut]))
  const red = (n: number) => (n < 0 ? 'text-destructive' : undefined)

  return (
    <div className="flex flex-col gap-4">
      <RatesWarning missing={f.missingRates} />
      <div className="rounded-lg border bg-card p-3">
        <div className="text-xs text-muted-foreground">{t('rep.balanceToday')}</div>
        <Money amount={f.balanceToday} currency={base} className={cn('mt-1 block text-lg font-semibold', red(f.balanceToday))} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {f.months.map((m) => (
          <section key={m.month} className="rounded-lg border bg-card p-4">
            <h2 className="text-sm font-medium">{formatMonth(`${m.month}-01`, lang)}</h2>
            <dl className="mt-2 flex flex-col gap-1.5 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{t('rep.expectedIn')}</dt>
                <dd className="text-emerald-600 dark:text-emerald-400"><span>+<Money amount={m.expectedIn} currency={base} /></span></dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">{t('rep.expectedOut')}</dt>
                <dd><span>−<Money amount={m.expectedOut} currency={base} /></span></dd>
              </div>
              <div className="flex justify-between gap-3 border-t pt-1.5 font-medium">
                <dt>{t('rep.endBalance')}</dt>
                <dd className={red(m.endBalance)}><Money amount={m.endBalance} currency={base} /></dd>
              </div>
            </dl>
            <div className="mt-2 flex flex-col gap-0.5" aria-hidden>
              <div className="h-1.5 rounded-full bg-emerald-500" style={{ width: `${(m.expectedIn / max) * 100}%` }} />
              <div className="h-1.5 rounded-full bg-red-500" style={{ width: `${(m.expectedOut / max) * 100}%` }} />
            </div>
          </section>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t('rep.forecastNote')}</p>
    </div>
  )
}

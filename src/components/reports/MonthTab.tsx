import { ErrorBox, Loading } from '@/components/common'
import { BreakdownList, RatesWarning, StatGrid } from '@/components/reports/parts'
import { currentMonth, monthRange, today } from '@/lib/calculations'
import { db, fetchAll, useQuery, type Basics } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { takeOffs } from '@/lib/loans'
import { monthReport } from '@/lib/reports'
import type { Loan, LoanPayment, RecurringItem, Transaction } from '@/types'

/** One month: what came in and went out, what is still pending, and where the money went. */
export function MonthTab({ month, basics }: { month: string; basics: Basics }) {
  const { t } = usePrefs()
  const q = useQuery(async () => {
    const { start, end } = monthRange(month)
    const [tx, old, rec, bills, ln, lp] = await Promise.all([
      fetchAll(() => db().from('transactions').select('*').gte('date', start).lte('date', end).neq('status', 'cancelled')),
      // The current month also counts what is still unpaid or unreceived from earlier months (the Dashboard's "To pay"
      // and "To receive").
      month === currentMonth()
        ? fetchAll(() => db().from('transactions').select('*').in('status', ['planned', 'pending']).lt('date', start))
        : null,
      db().from('recurring_items').select('*'),
      fetchAll(() => db().from('transactions').select('*').eq('source_type', 'home_bill')),
      // salary advances and the repayments that make what's left on them
      fetchAll(() => db().from('loans').select('*').not('recurring_item_id', 'is', null)),
      fetchAll(() => db().from('loan_payments').select('*')),
    ])
    const error = tx.error ?? old?.error ?? rec.error ?? bills.error ?? ln.error ?? lp.error
    if (error) return { data: null, error }
    const transactions = [...(tx.data ?? []), ...(old?.data ?? [])] as Transaction[]
    return {
      data: {
        month, transactions, recurring: (rec.data ?? []) as RecurringItem[], homeBills: (bills.data ?? []) as Transaction[],
        loans: (ln.data ?? []) as Loan[], loanPayments: (lp.data ?? []) as LoanPayment[],
      },
      error: null,
    }
  }, [month])

  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />
  // Never show the previous month's numbers under the new month's name while it loads.
  if (!q.data || q.data.month !== month) return <Loading />
  const base = basics.settings.base_currency
  const { loans, loanPayments } = q.data
  const r = monthReport({
    month, today: today(), transactions: q.data.transactions, recurring: q.data.recurring, categories: basics.categories,
    base, rates: basics.rates, otherLabel: t('rep.other'), homeBills: q.data.homeBills,
    takeOff: (s, dates) => takeOffs(s, dates, loans, loanPayments, today()),
  })
  return (
    <div className="flex flex-col gap-4">
      <RatesWarning missing={r.missingRates} />
      <StatGrid base={base} items={[
        { label: 'dashboard.income', value: r.income },
        { label: 'dashboard.expenses', value: r.expenses },
        { label: 'dashboard.net', value: r.net, tone: r.net < 0 ? 'text-destructive' : undefined },
        { label: 'rep.pendingIncome', value: r.pendingIncome },
        { label: 'rep.pendingExpenses', value: r.pendingExpenses },
        { label: 'dashboard.recurring', value: r.recurringMonthly },
      ]} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <BreakdownList title={t('rep.whereWent')} data={r.expensesBy} kind="expense" base={base} empty={t('rep.noExpenses')} />
        <BreakdownList title={t('rep.whereFrom')} data={r.incomeBy} kind="income" base={base} empty={t('rep.noIncome')} />
      </div>
    </div>
  )
}

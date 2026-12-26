import { ErrorBox, Loading } from '@/components/common'
import { BreakdownList, RatesWarning, StatGrid } from '@/components/reports/parts'
import { today } from '@/lib/calculations'
import { dateLocale } from '@/lib/display'
import { db, fetchAll, useQuery, type Basics } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { formatWhole, yearReport } from '@/lib/reports'
import { cn } from '@/lib/utils'
import type { RecurringItem, Transaction } from '@/types'

/** A year month by month (tap a month to open it), then the year's totals and categories. */
export function YearTab({ year, basics, onPickMonth }: { year: number; basics: Basics; onPickMonth: (month: string) => void }) {
  const { t, lang } = usePrefs()
  const q = useQuery(async () => {
    const [tx, rec] = await Promise.all([
      fetchAll(() => db().from('transactions').select('*').eq('status', 'completed').gte('date', `${year}-01-01`).lte('date', `${year}-12-31`)),
      db().from('recurring_items').select('*'),
    ])
    const error = tx.error ?? rec.error
    if (error) return { data: null, error }
    return { data: { year, transactions: (tx.data ?? []) as Transaction[], recurring: (rec.data ?? []) as RecurringItem[] }, error: null }
  }, [year])

  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />
  if (!q.data || q.data.year !== year) return <Loading />
  const base = basics.settings.base_currency
  const r = yearReport({
    year, today: today(), transactions: q.data.transactions, recurring: q.data.recurring, categories: basics.categories,
    base, rates: basics.rates, otherLabel: t('rep.other'),
  })
  const max = Math.max(1, ...r.months.map((m) => (m ? Math.max(m.income, m.expenses) : 0)))
  const monthName = new Intl.DateTimeFormat(dateLocale(lang), { month: 'short', timeZone: 'UTC' })
  const n = (v: number) => formatWhole(v, lang)
  // Coloured by the whole number shown, so a tiny loss that rounds to 0 isn't red.
  const netTone = (v: number) => (v <= -0.5 ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-400') // Intl rounds -0.5 to -1

  return (
    <div className="flex flex-col gap-4">
      <RatesWarning missing={r.missingRates} />
      <section className="rounded-lg border bg-card p-3">
        <p className="mb-1 text-xs text-muted-foreground">{t('rep.amountsIn').replace('{x}', base)}</p>
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="py-1 text-start font-normal">{t('rep.tabMonth')}</th>
              <th className="text-end font-normal">{t('dashboard.income')}</th>
              <th className="text-end font-normal">{t('dashboard.expenses')}</th>
              <th className="text-end font-normal">{t('dashboard.net')}</th>
            </tr>
          </thead>
          <tbody>
            {r.months.map((m, i) => {
              const key = `${year}-${String(i + 1).padStart(2, '0')}`
              const label = monthName.format(new Date(`${key}-01T00:00:00Z`))
              // A tap anywhere on the row opens the month (a click handler, not a stretched ::after: iPhone Safari doesn't
              // treat a table row as a positioned box); the button keeps it reachable by keyboard and screen readers.
              return (
                <tr key={key} className={cn('border-t align-top', m && 'cursor-pointer hover:bg-muted/50')} onClick={m ? () => onPickMonth(key) : undefined}>
                  <td className="py-1.5">
                    {m ? (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); onPickMonth(key) }}
                        className="rounded-sm text-start hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {label}
                      </button>
                    ) : (
                      <span className="text-muted-foreground">{label}</span>
                    )}
                    {m && (
                      <div className="mt-1 flex w-16 flex-col gap-0.5" aria-hidden>
                        <div className="h-1 rounded-full bg-emerald-500" style={{ width: `${(m.income / max) * 100}%` }} />
                        <div className="h-1 rounded-full bg-red-500" style={{ width: `${(m.expenses / max) * 100}%` }} />
                      </div>
                    )}
                  </td>
                  <td className="py-1.5 text-end">{m ? n(m.income) : '—'}</td>
                  <td className="py-1.5 text-end">{m ? n(m.expenses) : '—'}</td>
                  <td className={cn('py-1.5 text-end', m && netTone(m.net))}>{m ? n(m.net) : '—'}</td>
                </tr>
              )
            })}
            <tr className="border-t font-medium">
              <td className="py-1.5">{t('common.total')}</td>
              <td className="py-1.5 text-end">{n(r.income)}</td>
              <td className="py-1.5 text-end">{n(r.expenses)}</td>
              <td className={cn('py-1.5 text-end', netTone(r.net))}>{n(r.net)}</td>
            </tr>
          </tbody>
        </table>
      </section>
      <StatGrid base={base} items={[
        { label: 'dashboard.income', value: r.income },
        { label: 'dashboard.expenses', value: r.expenses },
        { label: 'dashboard.net', value: r.net, tone: r.net < 0 ? 'text-destructive' : undefined },
        { label: 'rep.gam3yaPaid', value: r.gam3yaPaid },
        { label: 'rep.gam3yaReceived', value: r.gam3yaReceived },
        { label: 'rep.personalBillsPaid', value: r.subscriptionsSpent },
        { label: 'rep.workBillsPaid', value: r.toolsSpent },
        { label: 'rep.homeBillsPaid', value: r.homeSpent },
      ]} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <BreakdownList title={t('rep.whereWent')} data={r.expensesBy} kind="expense" base={base} empty={t('rep.noExpenses')} />
        <BreakdownList title={t('rep.whereFrom')} data={r.incomeBy} kind="income" base={base} empty={t('rep.noIncome')} />
      </div>
    </div>
  )
}

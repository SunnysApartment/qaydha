import { ErrorBox, Loading, Money } from '@/components/common'
import { RatesWarning } from '@/components/reports/parts'
import { db, fetchAll, useQuery, type Basics } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import { commitments, formatWhole, type BillRow } from '@/lib/reports'
import { cn } from '@/lib/utils'
import type { Currency, Gam3ya, InstallmentPlan, RecurringItem, Transaction } from '@/types'

/** What bills, gam3yas and installments cost each month and each year. */
export function CommitmentsTab({ basics }: { basics: Basics }) {
  const { t, lang } = usePrefs()
  const q = useQuery(async () => {
    const [rec, gam, gtx, inst, itx] = await Promise.all([
      db().from('recurring_items').select('*'),
      db().from('gam3ya').select('*').eq('status', 'active'),
      // Cancelled rows too: only so a payout cancelled by hand reads "Cancelled" rather than "Received".
      fetchAll(() => db().from('transactions').select('*').eq('source_type', 'gam3ya').in('status', ['planned', 'pending', 'cancelled'])),
      fetchAll(() => db().from('installments').select('*').is('paid_off_on', null)),
      fetchAll(() => db().from('transactions').select('*').eq('source_type', 'installment_payment').eq('status', 'planned')),
    ])
    const error = rec.error ?? gam.error ?? gtx.error ?? inst.error ?? itx.error
    if (error) return { data: null, error }
    return {
      data: {
        recurring: (rec.data ?? []) as RecurringItem[], gam3yas: (gam.data ?? []) as Gam3ya[], gam3yaTx: (gtx.data ?? []) as Transaction[],
        plans: (inst.data ?? []) as InstallmentPlan[], planTx: (itx.data ?? []) as Transaction[],
      },
      error: null,
    }
  })

  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />
  if (!q.data) return <Loading />
  const base = basics.settings.base_currency
  const c = commitments({ ...q.data, base, rates: basics.rates })

  return (
    <div className="flex flex-col gap-4">
      <RatesWarning missing={c.missingRates} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Bills title={t('rec.kind.personal')} rows={c.subscriptions} total={c.subscriptionsMonthly} yearly={c.subscriptionsYearly} base={base} />
        <Bills title={t('rec.kind.work')} rows={c.tools} total={c.toolsMonthly} yearly={c.toolsYearly} base={base} />
        <Bills title={t('rec.kind.home')} rows={c.home} total={c.homeMonthly} yearly={c.homeYearly} base={base} />
      </div>
      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-medium">{t('nav.gam3ya')}</h2>
        {c.gam3yas.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t('rep.noGam3ya')}</p>
        ) : (
          <ul className="mt-2 divide-y text-sm">
            {c.gam3yas.map((g) => (
              <li key={g.id} className="flex flex-col gap-0.5 py-2">
                <div className="flex justify-between gap-3">
                  <span className="truncate font-medium">{g.name}</span>
                  <span className="shrink-0"><Money amount={g.monthly} currency={base} /> {t('rep.aMonth')}</span>
                </div>
                <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>{t('rep.monthsLeft')}: {formatWhole(g.monthsLeft, lang)}</span>
                  <span>{t('rep.leftToPay')}: <Money amount={g.leftToPay} currency={base} /></span>
                  <span>{t('gam.payout')}: {g.payoutCancelled ? t('gstatus.cancelled') : g.payout === null ? t('gam.received') : <Money amount={g.payout} currency={base} />}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="rounded-lg border bg-card p-4">
        <h2 className="text-sm font-medium">{t('nav.installments')}</h2>
        {c.installments.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t('rep.noInstallments')}</p>
        ) : (
          <ul className="mt-2 divide-y text-sm">
            {c.installments.map((p) => (
              <li key={p.id} className="flex flex-col gap-0.5 py-2">
                <div className="flex justify-between gap-3">
                  <span className="truncate font-medium">{p.name}</span>
                  <span className="shrink-0"><Money amount={p.monthly} currency={base} /> {t('rep.aMonth')}</span>
                </div>
                <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>{t('rep.paymentsLeft')}: {formatWhole(p.paymentsLeft, lang)}</span>
                  <span>{t('rep.leftToPay')}: <Money amount={p.left} currency={base} /></span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="rounded-lg border bg-card p-4">
        <dl className="flex flex-col gap-1.5 text-sm">
          <div className="flex justify-between gap-3 font-medium">
            <dt>{t('rep.fixedMonthly')}</dt>
            <dd><Money amount={c.fixedMonthly} currency={base} /></dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{t('rep.billsYearly')}</dt>
            <dd><Money amount={c.billsYearly} currency={base} /></dd>
          </div>
        </dl>
      </section>
    </div>
  )
}

function Bills({ title, rows, total, yearly, base }: { title: string; rows: BillRow[]; total: number; yearly: number; base: Currency }) {
  const { t } = usePrefs()
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="text-sm font-medium">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('rep.noBills')}</p>
      ) : (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className="py-1 text-start font-normal">{t('common.name')}</th>
              <th className="text-end font-normal">{t('rep.perMonth')}</th>
              <th className="text-end font-normal">{t('rep.perYear')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={cn('border-t', !r.active && 'opacity-50')}>
                <td className="py-1.5">
                  {r.name}
                  {!r.active && <span className="text-xs text-muted-foreground"> · {t('rstatus.paused')}</span>}
                </td>
                <td className="py-1.5 text-end"><Money amount={r.monthly} currency={base} /></td>
                <td className="py-1.5 text-end"><Money amount={r.yearly} currency={base} /></td>
              </tr>
            ))}
            <tr className="border-t font-medium">
              <td className="py-1.5">{t('common.total')}</td>
              <td className="py-1.5 text-end"><Money amount={total} currency={base} /></td>
              <td className="py-1.5 text-end"><Money amount={yearly} currency={base} /></td>
            </tr>
          </tbody>
        </table>
      )}
    </section>
  )
}

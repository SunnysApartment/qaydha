import { Link } from 'react-router'
import { AlertTriangle } from 'lucide-react'
import { Money } from '@/components/common'
import type { TranslationKey } from '@/i18n/en'
import { usePrefs } from '@/lib/prefs'
import type { Breakdown } from '@/lib/reports'
import { cn } from '@/lib/utils'
import type { Currency } from '@/types'

export type Stat = { label: TranslationKey; value: number; tone?: string }

/** Small figure cards, two per row on a phone. */
export function StatGrid({ items, base }: { items: Stat[]; base: Currency }) {
  const { t } = usePrefs()
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map(({ label, value, tone }) => (
        <div key={label} className="rounded-lg border bg-card p-3">
          <div className="text-xs text-muted-foreground">{t(label)}</div>
          <Money amount={value} currency={base} className={cn('mt-1 block text-base font-semibold', tone)} />
        </div>
      ))}
    </div>
  )
}

/** One category list: amount, share and a thin bar per category (red for spending, green for income). */
export function BreakdownList({ title, data, kind, base, empty, more }: {
  title: string
  data: Breakdown
  kind: 'income' | 'expense'
  base: Currency
  empty: string
  /** A "See all" link beside the title, for a shortened list (the Dashboard's top 5). */
  more?: { to: string; label: string }
}) {
  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {more && <Link to={more.to} className="text-xs font-medium text-primary hover:underline">{more.label}</Link>}
      </div>
      {data.rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-2 text-sm">
          {data.rows.map((r) => {
            const pct = Math.round(r.share * 100)
            return (
              <li key={r.name}>
                <div className="flex justify-between gap-3">
                  <span className="truncate">{r.name}</span>
                  <span className="shrink-0">
                    <Money amount={r.amount} currency={base} />{' '}
                    <span className="text-xs tabular-nums text-muted-foreground">{pct}%</span>
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div className={cn('h-full rounded-full', kind === 'expense' ? 'bg-red-500' : 'bg-emerald-500')} style={{ width: `${pct}%` }} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/** Same warning as the dashboard when a currency has no exchange rate. */
export function RatesWarning({ missing }: { missing: Currency[] }) {
  const { t } = usePrefs()
  if (missing.length === 0) return null
  return (
    <Link to="/settings" className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
      <AlertTriangle className="size-4 shrink-0" />
      {t('dashboard.missingRates').replace('{x}', missing.join(', '))}
    </Link>
  )
}

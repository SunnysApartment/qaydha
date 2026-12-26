import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Bounds, Period } from '@/lib/carCare'
import { usePrefs } from '@/lib/prefs'

/** A total on a car tab: label, value and an optional line under it. */
export function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border bg-card p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <strong className="text-lg tabular-nums">{value}</strong>
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
    </div>
  )
}

/** This month, this year, all time, or from … to …: the period a car tab's totals and history cover. */
export function PeriodPicker({ period, setPeriod, range, setRange }: {
  period: Period
  setPeriod: (p: Period) => void
  range: Bounds
  setRange: (r: Bounds) => void
}) {
  const { t } = usePrefs()
  return (
    <>
      <div role="radiogroup" aria-label={t('fuel.range')} className="flex flex-wrap gap-2">
        {(['month', 'year', 'all', 'range'] as const).map((p) => (
          <Button key={p} size="sm" role="radio" aria-checked={period === p} variant={period === p ? 'default' : 'outline'} onClick={() => setPeriod(p)}>
            {t(p === 'month' ? 'fuel.thisMonth' : p === 'year' ? 'fuel.thisYear' : p === 'all' ? 'fuel.allTime' : 'fuel.range')}
          </Button>
        ))}
      </div>
      {period === 'range' && (
        <div className="flex flex-wrap gap-2">
          <Input type="date" aria-label={t('fuel.rangeFrom')} className="w-auto" value={range[0] ?? ''} onChange={(e) => setRange([e.target.value || null, range[1]])} />
          <Input type="date" aria-label={t('fuel.rangeTo')} className="w-auto" value={range[1] ?? ''} onChange={(e) => setRange([range[0], e.target.value || null])} />
        </div>
      )}
    </>
  )
}

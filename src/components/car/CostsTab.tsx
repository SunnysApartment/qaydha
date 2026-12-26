import { useState } from 'react'
import { Plus } from 'lucide-react'
import { PeriodPicker, Tile } from '@/components/car/parts'
import { Day, Empty, Money } from '@/components/common'
import { Button } from '@/components/ui/button'
import { countText } from '@/i18n/count'
import { formatMoney, today } from '@/lib/calculations'
import { costStats, periodBounds, type Bounds, type Period } from '@/lib/carCare'
import { formatNumber } from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'
import type { CarCost } from '@/types'

/** The Costs tab of a car: totals and amounts by type for a period, and the costs themselves (tap one to edit). */
export function CostsTab({ costs, onAdd, onOpen }: { costs: CarCost[]; onAdd: () => void; onOpen: (c: CarCost) => void }) {
  const { t, lang } = usePrefs()
  const [period, setPeriod] = useState<Period>('month')
  const [range, setRange] = useState<Bounds>([null, null])
  const { cur } = periodBounds(period, range, today())
  const s = costStats(costs, cur[0], cur[1])
  const max = Math.max(1, ...s.byType.map((x) => x.amount))
  const shown = costs.filter((c) => (!cur[0] || c.day >= cur[0]) && (!cur[1] || c.day <= cur[1])).sort((a, b) => b.day.localeCompare(a.day))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-2">
          <PeriodPicker period={period} setPeriod={setPeriod} range={range} setRange={setRange} />
        </div>
        <Button data-tour="car-costs" onClick={onAdd}><Plus />{t('carCost.add')}</Button>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Tile label={t('carCost.total')} value={<Money amount={s.total} currency="EGP" />} sub={countText(t('carCost.count'), s.count, lang)} />
      </div>

      {s.byType.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t('carCost.byType')}</h3>
          <ul className="divide-y rounded-lg border bg-card text-sm">
            {s.byType.map((x) => (
              <li key={x.type} className="flex flex-col gap-1 p-3">
                <div className="flex justify-between gap-3"><span>{t(`carCost.type.${x.type}`)}</span><Money amount={x.amount} currency="EGP" /></div>
                <div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${(x.amount / max) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t('fuel.history')}</h3>
        {shown.length === 0 ? <Empty>{t('carCost.none')}</Empty> : (
          <ul className="divide-y rounded-lg border bg-card text-sm">
            {shown.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onOpen(c)}
                  className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3 text-start hover:bg-muted/50">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <strong><Day date={c.day} /></strong>
                    <span>{t(`carCost.type.${c.type}`)}</span>
                    <span className="text-muted-foreground">
                      {c.odometer !== null && <>· {t('car.km').replace('{x}', formatNumber(c.odometer, lang, 0))} </>}
                      {c.notes && <>· {c.notes}</>}
                    </span>
                  </span>
                  <span className="tabular-nums">{formatMoney(c.amount, 'EGP', lang)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

import { useState } from 'react'
import { Day, Empty, Money, PendingMark } from '@/components/common'
import { PeriodPicker, Tile } from '@/components/car/parts'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { countText } from '@/i18n/count'
import { formatMoney, formatMonth, today } from '@/lib/calculations'
import { periodBounds, type Bounds, type Period } from '@/lib/carCare'
import { byPeriod, formatNumber, FUEL_TYPES, fuelStats, segments, tipsOf, type FuelType } from '@/lib/fuel'
import type { Pending } from '@/lib/outbox'
import { numberLocale } from '@/lib/display'
import { usePrefs } from '@/lib/prefs'
import type { FillUp } from '@/types'

/** The Fuel tab of a car: totals for a period, km per liter, by month and year, and the fill-ups (tap one to edit). */
export function FuelTab({ fills, onOpen }: { fills: (FillUp & Pending)[]; onOpen: (f: FillUp) => void }) {
  const { t, lang } = usePrefs()
  const now = today()
  const [period, setPeriod] = useState<Period>('month')
  const [range, setRange] = useState<Bounds>([null, null])
  const [type, setType] = useState<FuelType | ''>('')
  const segs = segments(fills)
  const { cur, prev } = periodBounds(period, range, now)
  const s = fuelStats(fills, segs, cur[0], cur[1])
  const was = prev ? fuelStats(fills, segs, prev[0], prev[1]).kmPerLiter : null
  const money = (n: number) => formatMoney(n, 'EGP', lang)
  const months = byPeriod(fills, segs, 'month')
  const years = byPeriod(fills, segs, 'year')
  const shown = fills
    .filter((f) => (!cur[0] || f.day >= cur[0]) && (!cur[1] || f.day <= cur[1]) && (!type || f.fuel_type === type))
    .sort((a, b) => b.filled_at.localeCompare(a.filled_at))

  const periodRows = (title: string, rows: typeof months, label: (key: string) => string) => {
    const max = Math.max(1, ...rows.map((r) => r.fuel))
    return (
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{title}</h3>
        <ul className="divide-y rounded-lg border bg-card text-sm">
          {rows.map((r) => (
            <li key={r.key} className="flex flex-col gap-1 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-medium">{label(r.key)}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {t('fuel.litersShort').replace('{x}', formatNumber(r.liters, lang))}
                  {r.kmPerLiter !== null && <> · {formatNumber(r.kmPerLiter, lang, 1)} {t('fuel.kmPerLiter')}</>}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${(r.fuel / max) * 100}%` }} /></div>
              <span className="text-xs text-muted-foreground">{t('fuel.breakdown').replace('{x}', money(r.fuel)).replace('{y}', money(r.tips))}</span>
            </li>
          ))}
        </ul>
      </section>
    )
  }
  // a year is shown in the user's digits, without a thousands separator
  const dateName = (key: string, month: boolean) => (month ? formatMonth(`${key}-01`, lang)
    : new Intl.NumberFormat(numberLocale(lang), { useGrouping: false }).format(Number(key)))

  return (
    <div className="flex flex-col gap-4">
      <PeriodPicker period={period} setPeriod={setPeriod} range={range} setRange={setRange} />

      <div data-tour="fuel-stats" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Tile label={t('fuel.spent')} value={<Money amount={s.fuel} currency="EGP" />}
          sub={t('fuel.withTips').replace('{x}', money(s.tips)).replace('{y}', money(s.total))} />
        <Tile label={t('fuel.liters')} value={formatNumber(s.liters, lang)} sub={countText(t('fuel.fillCount'), s.count, lang)} />
        <Tile label={t('fuel.tips')} value={<Money amount={s.tips} currency="EGP" />}
          sub={t('fuel.tipsSplit').replace('{x}', money(s.attendant)).replace('{y}', money(s.windshield))} />
        <Tile label={t('fuel.perFill')} value={s.perFill === null ? '—' : <Money amount={s.perFill} currency="EGP" />} sub={t('fuel.perFillHint')} />
        <Tile label={t('fuel.pricePerLiter')} value={s.pricePerLiter === null ? '—' : formatNumber(s.pricePerLiter, lang)} sub={t('fuel.avgPriceHint')} />
        <Tile label={t('fuel.kmPerLiter')} value={s.kmPerLiter === null ? '—' : formatNumber(s.kmPerLiter, lang, 1)}
          sub={s.kmPerLiter === null ? t('fuel.kmNeeds') : [
            s.costPerKm !== null && t('fuel.costPerKm').replace('{x}', formatNumber(s.costPerKm, lang)),
            was !== null && t('fuel.was').replace('{x}', formatNumber(was, lang, 1)),
          ].filter(Boolean).join(' · ')} />
      </div>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-medium">{t('fuel.history')}</h3>
          <NativeSelect aria-label={t('fuel.type')} value={type} onChange={(e) => setType(e.target.value as FuelType | '')}>
            <NativeSelectOption value="">{t('fuel.allTypes')}</NativeSelectOption>
            {FUEL_TYPES.map((ft) => <NativeSelectOption key={ft} value={ft}>{ft}</NativeSelectOption>)}
          </NativeSelect>
        </div>
        {shown.length === 0 ? <Empty>{t('fuel.noFills')}</Empty> : (
          <ul className="divide-y rounded-lg border bg-card text-sm">
            {shown.map((f) => (
              <li key={f.id}>
                {/* a fill-up still waiting to be sent opens once it has arrived */}
                <button type="button" disabled={!!f.pending} onClick={() => onOpen(f)}
                  className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 p-3 text-start hover:bg-muted/50 disabled:hover:bg-transparent">
                  <span className="flex flex-wrap items-center gap-x-2">
                    <strong><Day date={f.day} /></strong>
                    <span className="text-muted-foreground tabular-nums">
                      {f.fuel_type} · {t('fuel.litersShort').replace('{x}', formatNumber(f.liters, lang))} × {formatNumber(f.price_per_liter, lang)}
                      {f.full_tank && <> · {t('fuel.fullMark')} ✓</>}
                      {f.odometer !== null && <> · {t('car.km').replace('{x}', formatNumber(f.odometer, lang, 0))}</>}
                    </span>
                    <PendingMark row={f} />
                  </span>
                  <span className="tabular-nums">
                    {money(f.fuel_cost)}{tipsOf(f) > 0 && <> + {money(tipsOf(f))}</>} = <strong>{money(f.fuel_cost + tipsOf(f))}</strong>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {months.length > 0 && periodRows(t('fuel.byMonth'), months, (key) => dateName(key, true))}
      {years.length > 1 && periodRows(t('fuel.byYear'), years, (key) => dateName(key, false))}
    </div>
  )
}

import { useEffect } from 'react'
import { useNavigate } from 'react-router'
import { Bell } from 'lucide-react'
import { Day, Money } from '@/components/common'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { countText } from '@/i18n/count'
import { addDays, formatDay, today } from '@/lib/calculations'
import { calendarItems } from '@/lib/calendar'
import { BELL_HEARD, BELL_SOUND, heardAfter, playChime, unheard } from '@/lib/chime'
import { carReminders, currentKm, reminderText } from '@/lib/carCare'
import { loadCarCare } from '@/lib/carData'
import { loadCalendar } from '@/lib/calendarData'
import { db, useBasics, useQuery } from '@/lib/data'
import { changedPrices, formatNumber, PRICES_SEEN, pricesNotice, type OfficialPrice, type PriceRow } from '@/lib/fuel'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

// How far back an unpaid or undone item still counts as needing attention.
const LOOK_BACK_DAYS = 60

/** In the top bar, when in-app notifications are on (Settings): what is overdue or due today. */
export function AttentionBell() {
  const { notifyInApp } = usePrefs()
  return notifyInApp ? <BellMenu /> : null
}

function BellMenu() {
  const { t, lang } = usePrefs()
  const navigate = useNavigate()
  const basics = useBasics()
  const now = today()
  const range = { start: addDays(now, -LOOK_BACK_DAYS), end: now }
  const data = useQuery(() => loadCalendar(range), [now])
  const fuel = useFuelNotice(now)

  const b = basics.data
  const d = data.data
  const items = b && d ? calendarItems({
    ...d, categories: b.categories, deadlineLabel: t('cal.deadline'), birthdayLabel: t('cal.birthdayLabel'), feeWord: t('wallet.feeWord'),
    loans: { items: d.loans, payments: d.loanPayments, currency: b.settings.base_currency },
  }, range, now).filter((i) => i.source !== 'car' && (i.state === 'overdue' || (i.date === now && i.state === 'open')))
    .sort((x, y) => x.date.localeCompare(y.date)) : []
  // car papers and service remind ahead of time (30 days, 500 km), so they come from carReminders, not the calendar
  const care = useQuery(loadCarCare, [now])
  const carItems = (care.data?.cars ?? []).flatMap((car) =>
    carReminders(car, currentKm(car.id, care.data!.fills, care.data!.costs), now).map((r) => ({
      key: `car-${car.id}-${r.kind}`, state: r.state, link: `/life/car/${car.id}`,
      title: `${car.name}: ${reminderText(r, t, (x) => formatDay(x, lang, now), (n) => formatNumber(n, lang, 0))}`,
    })))
  const fuelText = fuel && t('fuel.pricesChanged').replace('{x}', fuel.changed
    .map((type) => `${type}: ${formatNumber(fuel.official.find((o) => o.fuel_type === type)!.price, lang)}`).join(', '))
  const count = items.length + carItems.length + (fuel ? 1 : 0)
  const label = countText(t('bell.count'), count, lang)
  // waits for every source, so the first list saved on a phone isn't missing one that then rings
  useChime(b && d && !care.loading && fuel !== undefined ? [...items.map((i) => i.key), ...carItems.map((i) => i.key), ...(fuel ? ['fuel'] : [])] : null)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-tour="bell" variant="ghost" size="icon" aria-label={label} className="relative">
          <Bell />
          {count > 0 && (
            <span aria-hidden className="absolute end-0.5 top-0.5 min-w-4 rounded-full bg-destructive px-1 text-[10px] font-semibold leading-4 text-white">
              {count > 9 ? '9+' : count}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[70dvh] w-80 overflow-y-auto">
        <DropdownMenuLabel>{t('bell.title')}</DropdownMenuLabel>
        {carItems.map((i) => (
          <DropdownMenuItem key={i.key} onSelect={() => navigate(i.link)} className={cn('text-sm', i.state === 'due' && 'font-medium text-destructive')}>
            {i.title}
          </DropdownMenuItem>
        ))}
        {fuel && (
          <DropdownMenuItem onSelect={() => navigate('/life/car?prices=1')} className="text-sm">{fuelText}</DropdownMenuItem>
        )}
        {count === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">{t('bell.empty')}</p>
        ) : items.slice(0, 20).map((i) => (
          <DropdownMenuItem key={i.key} onSelect={() => navigate(i.link)} className="flex-col items-start gap-0.5">
            <span className={cn('line-clamp-2 text-sm', i.state === 'overdue' && 'font-medium text-destructive')}>{i.title}</span>
            <span className="text-xs text-muted-foreground">
              {/* status is never colour alone */}
              {i.state === 'overdue' ? t('dashboard.overdue') : t('cal.today')} · <Day date={i.date} />
              {/* signed as the Calendar does, so a late salary reads as money in */}
              {i.amount !== undefined && i.currency && <> · {i.direction === 'in' ? '+' : '−'}<Money amount={i.amount} currency={i.currency} /></>}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate('/calendar')}>{t('bell.openCalendar')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Rings once when the bell gets an item it hasn't rung for on this phone, unless the sound is off in Settings. */
function useChime(keys: string[] | null) {
  const list = keys && JSON.stringify(keys)
  useEffect(() => {
    if (list === null) return
    try {
      const saved = localStorage.getItem(BELL_HEARD)
      const heard = saved === null ? null : JSON.parse(saved) as string[]
      const now = JSON.parse(list) as string[]
      if (unheard(now, heard).length && localStorage.getItem(BELL_SOUND) !== 'off') playChime()
      localStorage.setItem(BELL_HEARD, JSON.stringify(heardAfter(now, heard)))
    } catch { /* blocked storage: no chime */ }
  }, [list])
}

/** Official fuel prices that differ from the account's (and weren't kept with "Keep mine"), once there is a car.
 *  undefined while it first loads. */
function useFuelNotice(now: string): { changed: ReturnType<typeof changedPrices>; official: OfficialPrice[] } | null | undefined {
  const q = useQuery(async () => {
    const [c, p, o] = await Promise.all([
      db().from('cars').select('id').limit(1),
      db().from('fuel_prices').select('fuel_type, price, effective_from'),
      db().from('official_fuel_prices').select('fuel_type, price, fetched_at'),
    ])
    // a bonus: if any of these can't be read, the bell simply has no fuel notice
    if (c.error || p.error || o.error || !(c.data ?? []).length) return { data: null, error: null }
    return {
      data: {
        prices: (p.data ?? []).map((x) => ({ ...x, price: Number(x.price) }) as PriceRow),
        official: (o.data ?? []).map((x) => ({ ...x, price: Number(x.price) }) as OfficialPrice),
      },
      error: null,
    }
  }, [now])
  if (!q.data) return q.loading ? undefined : null
  const changed = changedPrices(q.data.prices, q.data.official, now)
  let seen: string | null = null
  try {
    seen = localStorage.getItem(PRICES_SEEN)
  } catch { /* blocked storage: the notice shows */ }
  return pricesNotice(changed, q.data.official, seen) ? { changed, official: q.data.official } : null
}

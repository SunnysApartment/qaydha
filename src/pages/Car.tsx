import { useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router'
import { Pencil, Plus } from 'lucide-react'
import { CarCostDialog } from '@/components/car/CarCostDialog'
import { CarDialog, CarPhoto } from '@/components/car/CarDialog'
import { CostsTab } from '@/components/car/CostsTab'
import { FillUpSheet } from '@/components/car/FillUpSheet'
import { FuelPricesDialog } from '@/components/car/FuelPricesDialog'
import { FuelTab } from '@/components/car/FuelTab'
import { Empty, ErrorBox, Loading, PageHeader } from '@/components/common'
import { Button } from '@/components/ui/button'
import { carReminders, currentKm, reminderText } from '@/lib/carCare'
import { useCarData } from '@/lib/carData'
import { notifyDataChanged, useBasics } from '@/lib/data'
import { formatNumber, linkedFill } from '@/lib/fuel'
import { applyPending } from '@/lib/outbox'
import { usePeople } from '@/lib/people'
import { usePrefs } from '@/lib/prefs'
import { useOutbox } from '@/lib/sync'
import { withParam } from '@/lib/urlView'
import { cn } from '@/lib/utils'
import { formatDay, today } from '@/lib/calculations'
import type { Car, CarCost, FillUp } from '@/types'

/**
 * "السيارة": each car with its profile, fill-ups and other costs. ?fill=1 opens a new fill-up (the + menu), ?fillup=<id>
 * and ?cost=<id> open that fill-up or cost (from Expenses), ?prices=1 the fuel prices (from the bell).
 */
export default function CarPage() {
  const { t, lang } = usePrefs()
  const { id } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const basics = useBasics()
  const data = useCarData()
  const { people } = usePeople()
  const outbox = useOutbox()
  const [tab, setTab] = useState<'fuel' | 'costs' | 'profile'>('fuel')
  const [costOpen, setCostOpen] = useState<CarCost | 'new' | null>(null)
  const [editingCar, setEditingCar] = useState<Car | 'new' | null>(null)
  const [fill, setFill] = useState<FillUp | 'new' | null>(null)
  const [pricesOpen, setPricesOpen] = useState(false)

  const loadError = basics.error ?? data.error
  if (loadError) return <ErrorBox message={loadError} onRetry={() => { basics.reload(); data.reload() }} />
  const b = basics.data
  const d = data.data
  if (!b || !d) return <Loading />

  const fills = applyPending(d.fills, outbox, 'fill_ups', () => true)
  const { fill: linked, waiting } = linkedFill(fills, params.get('fillup'))
  const latest = [...fills].sort((x, y) => y.filled_at.localeCompare(x.filled_at))[0]
  const linkedCost = d.costs.find((c) => c.id === params.get('cost'))
  const car = d.cars.find((c) => c.id === (linked?.car_id ?? linkedCost?.car_id ?? id))
    ?? d.cars.find((c) => c.id === latest?.car_id) ?? d.cars[0]
  const carFills = car ? fills.filter((f) => f.car_id === car.id) : []
  const carCosts = car ? d.costs.filter((c) => c.car_id === car.id) : []
  const km = car ? currentKm(car.id, fills, d.costs) ?? 0 : 0
  const reminders = car ? carReminders(car, km || null, today()) : []
  const day = (x: string) => formatDay(x, lang, today())
  const driver = people.find((p) => p.id === car?.person_id)

  // The + menu and links open things through the address, so they work even when this page is already open.
  const shownFill = fill ?? (linked ?? (params.get('fill') && car ? 'new' : null))
  const shownCar = editingCar ?? (params.get('fill') && !car ? 'new' : null)
  const shownPrices = pricesOpen || !!params.get('prices')
  const shownCost = costOpen ?? linkedCost ?? null
  const clearParams = () => {
    if (params.get('fill') || params.get('fillup') || params.get('prices') || params.get('cost')) {
      setParams((p) => withParam(withParam(withParam(withParam(p, 'fill', '', ''), 'fillup', '', ''), 'prices', '', ''), 'cost', '', ''),
        { replace: true })
    }
  }
  const closeAll = () => {
    setFill(null)
    setCostOpen(null)
    setEditingCar(null)
    setPricesOpen(false)
    clearParams()
  }
  const saved = () => {
    closeAll()
    notifyDataChanged() // the bell's car reminders too, not only this page
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('nav.car')}>
        {car && <Button variant="outline" data-tour="fuel-prices" onClick={() => setPricesOpen(true)}>{t('fuel.prices')}</Button>}
        {car && <Button data-tour="fill-up" onClick={() => setFill('new')}><Plus />{t('add.fillUp')}</Button>}
      </PageHeader>

      {waiting && <p role="status" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">{t('fuel.waiting')}</p>}

      {!car ? (
        <Empty>
          <span className="flex flex-col items-center gap-3">
            {t('car.empty')}
            <Button onClick={() => setEditingCar('new')}><Plus />{t('car.add')}</Button>
          </span>
        </Empty>
      ) : (
        <>
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-3">
            <div className="flex items-center gap-3">
              <CarPhoto car={car} />
              <div>
                <h2 className="font-semibold">{car.name}{car.year && <span className="text-muted-foreground"> {car.year}</span>}</h2>
                <p className="text-sm text-muted-foreground">
                  {[car.plate, car.fuel_type, km > 0 && t('car.km').replace('{x}', formatNumber(km, lang, 0)), driver && `${driver.emoji} ${driver.name}`]
                    .filter(Boolean).join(' · ')}
                </p>
              </div>
            </div>
            <div data-tour="car-switch" className="flex flex-wrap items-center gap-2">
              {d.cars.length > 1 && d.cars.map((c) => (
                <Button key={c.id} size="sm" variant={c.id === car.id ? 'default' : 'outline'} aria-pressed={c.id === car.id}
                  onClick={() => navigate(`/life/car/${c.id}`)}>{c.name}</Button>
              ))}
              <Button size="sm" variant="ghost" onClick={() => setEditingCar('new')}><Plus />{t('car.add')}</Button>
              <Button size="icon-sm" variant="ghost" aria-label={t('car.edit')} onClick={() => setEditingCar(car)}><Pencil /></Button>
            </div>
          </section>

          <div role="tablist" className="flex gap-4 border-b">
            {(['fuel', 'costs', 'profile'] as const).map((x) => (
              <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}
                className={cn('-mb-px border-b-2 px-1 pb-2 text-sm', tab === x ? 'border-primary font-medium' : 'border-transparent text-muted-foreground')}>
                {t(x === 'fuel' ? 'car.tabFuel' : x === 'costs' ? 'car.tabCosts' : 'car.tabProfile')}
              </button>
            ))}
          </div>

          {tab === 'fuel' ? <FuelTab fills={carFills} onOpen={(f) => setFill(f)} />
            : tab === 'costs' ? <CostsTab costs={carCosts} onAdd={() => setCostOpen('new')} onOpen={(c) => setCostOpen(c)} /> : (
            <div className="flex flex-col gap-4">
            <section className="flex flex-col gap-1 rounded-lg border bg-card p-4 text-sm">
              <h3 className="font-medium">{t('car.reminders')}</h3>
              {reminders.length === 0 ? <p className="text-muted-foreground">{t('car.noReminders')}</p> : reminders.map((r) => (
                <p key={r.kind} className={cn(r.state === 'due' && 'font-medium text-destructive')}>
                  {reminderText(r, t, day, (n) => formatNumber(n, lang, 0))}
                </p>
              ))}
            </section>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-card p-4 text-sm sm:grid-cols-3">
              {([
                ['car.make', car.make], ['car.model', car.model], ['car.year', car.year], ['car.plate', car.plate],
                ['car.color', car.color], ['car.fuel', car.fuel_type],
                ['car.tank', car.tank_liters && formatNumber(car.tank_liters, lang, 1)],
                ['car.driver', driver && `${driver.emoji} ${driver.name}`],
                ['car.licenseEnds', car.license_ends && day(car.license_ends)],
                ['car.insuranceEnds', car.insurance_ends && day(car.insurance_ends)],
                ['car.serviceEveryKm', car.service_every_km && formatNumber(car.service_every_km, lang, 0)],
                ['car.serviceEveryMonths', car.service_every_months && formatNumber(car.service_every_months, lang, 0)],
                ['car.lastService', car.last_service_date && day(car.last_service_date)],
                ['car.lastServiceKm', car.last_service_km !== null && formatNumber(car.last_service_km, lang, 0)],
              ] as const).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{t(label)}</dt>
                  <dd>{(value as ReactNode) || '—'}</dd>
                </div>
              ))}
            </dl>
            </div>
          )}
        </>
      )}

      {shownFill && car && (
        <FillUpSheet fill={shownFill === 'new' ? null : shownFill} cars={d.cars} carId={car.id} fills={fills} prices={d.prices}
          wallets={b.wallets} baseCurrency={b.settings.base_currency} onClose={closeAll} onSaved={saved} />
      )}
      {shownCar && (
        <CarDialog car={shownCar === 'new' ? null : shownCar} people={people} onClose={closeAll}
          onSaved={(newId) => { saved(); if (newId !== car?.id) navigate(`/life/car/${newId}`) }}
          onDeleted={() => { saved(); navigate('/life/car') }} />
      )}
      {shownCost && car && (
        <CarCostDialog cost={shownCost === 'new' ? null : shownCost} car={car} wallets={b.wallets}
          baseCurrency={b.settings.base_currency} onClose={closeAll} onSaved={saved} />
      )}
      {shownPrices && <FuelPricesDialog prices={d.prices} official={d.official} onClose={closeAll} onSaved={saved} />}
    </div>
  )
}

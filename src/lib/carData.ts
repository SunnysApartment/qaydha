import { translate } from '@/i18n/translate'
import { db, fetchAll, run, useQuery } from '@/lib/data'
import type { OfficialPrice, PriceRow } from '@/lib/fuel'
import { removePicture, uploadPicture } from '@/lib/profile'
import { save } from '@/lib/sync'
import type { Car, CarCost, FillUp } from '@/types'

// Cars, fill-ups, fuel prices and (stage 2) other car costs. Only adding a fill-up can wait offline; the rest needs internet.

export type CarData = { cars: Car[]; fills: FillUp[]; prices: PriceRow[]; official: OfficialPrice[]; costs: CarCost[] }
/** A car cost as the form saves it: its expense line's wording, and the new end date a papers or insurance cost sets. */
export type CarCostInput = CarCost & { label: string; new_end: string | null }
/** A fill-up as the sheet saves it: the expense lines' wording comes along, in the user's language. */
export type FillUpInput = FillUp & { fuel_label: string; tips_label: string }
export type CarInput = Omit<Car, 'id' | 'sort_order' | 'photo_path'> & { id?: string }

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v))

export const useCarData = () => useQuery<CarData>(async () => {
  const [c, f, p, o, k] = await Promise.all([
    db().from('cars').select('*').order('sort_order').order('created_at'),
    fetchAll<FillUp>(() => db().from('fill_ups').select('*')),
    db().from('fuel_prices').select('fuel_type, price, effective_from'),
    db().from('official_fuel_prices').select('fuel_type, price, fetched_at'),
    fetchAll<CarCost>(() => db().from('car_costs').select('*')),
  ])
  const error = c.error ?? f.error ?? p.error ?? k.error
  if (error) return { data: null, error }
  const cars = (c.data ?? []).map(carRow)
  const fills = (f.data ?? []).map((x) => ({
    ...x, liters: Number(x.liters), price_per_liter: Number(x.price_per_liter), fuel_cost: Number(x.fuel_cost),
    odometer: num(x.odometer), attendant_tip: Number(x.attendant_tip), windshield_tip: Number(x.windshield_tip),
  }))
  const prices = (p.data ?? []).map((x) => ({ ...x, price: Number(x.price) }) as PriceRow)
  // The official prices are a bonus: if they can't be read, the user's own prices still work.
  const official = (o.error ? [] : o.data ?? []).map((x) => ({ ...x, price: Number(x.price) }) as OfficialPrice)
  const costs = (k.data ?? []).map((x) => ({ ...x, amount: Number(x.amount), odometer: num(x.odometer) }))
  return { data: { cars, fills, prices, official, costs }, error: null }
})

const carRow = (x: Car): Car => ({
  ...x, tank_liters: num(x.tank_liters), service_every_km: num(x.service_every_km),
  service_every_months: num(x.service_every_months), last_service_km: num(x.last_service_km),
})

/** What the bell and the Dashboard need for car reminders: the cars and every km reading. */
export async function loadCarCare() {
  const [c, f, k] = await Promise.all([
    db().from('cars').select('*').order('sort_order').order('created_at'),
    fetchAll<{ car_id: string; odometer: number | null }>(() => db().from('fill_ups').select('id, car_id, odometer')),
    fetchAll<{ car_id: string; odometer: number | null }>(() => db().from('car_costs').select('id, car_id, odometer')),
  ])
  const error = c.error ?? f.error ?? k.error
  if (error) return { data: null, error }
  return { data: { cars: (c.data ?? []).map(carRow), fills: f.data ?? [], costs: k.data ?? [] }, error: null }
}
export type CarCare = NonNullable<Awaited<ReturnType<typeof loadCarCare>>['data']>

/** Saved with its "Car" expense line, and what it changes on the car (last service, papers). Needs internet. */
export async function saveCarCost(c: CarCostInput): Promise<void> {
  await run(db().rpc('save_car_cost', { c }))
}

/** Its expense line goes with it, so the wallet goes back. */
export async function deleteCarCost(id: string): Promise<void> {
  await run(db().from('car_costs').delete().eq('id', id))
}

/** A new fill-up is sent now or kept and sent later (saved by id, so twice changes nothing); a change needs internet. */
export async function saveFillUp(f: FillUpInput, isNew: boolean): Promise<'sent' | 'queued'> {
  if (!isNew) {
    await run(db().rpc('save_fill_up', { f }))
    return 'sent'
  }
  const { fuel_label: _fuel, tips_label: _tips, ...row } = f
  return save({ table: 'fill_ups', op: 'fillup', rowId: f.id, values: { f }, row })
}

/** Its fuel and tips lines go with it, so the wallets go back. */
export async function deleteFillUp(id: string): Promise<void> {
  await run(db().from('fill_ups').delete().eq('id', id))
}

export async function saveCar(car: CarInput): Promise<string> {
  const { id, ...values } = car
  if (id) {
    await run(db().from('cars').update(values).eq('id', id))
    return id
  }
  const row = await run<{ id: string }>(db().from('cars').insert(values).select('id').single())
  return row!.id
}

/** Refused while the car has fill-ups (they hold its history and expense lines). */
export async function deleteCar(car: Car): Promise<void> {
  try {
    await run(db().from('cars').delete().eq('id', car.id))
  } catch (e) {
    throw /foreign key/.test((e as Error).message) ? new Error(translate('car.hasFillUps')) : e
  }
  if (car.photo_path) await removePicture(car.photo_path)
}

/** New prices from a date; one row per fuel type and date, so saving the same day again replaces it. */
export async function addFuelPrices(rows: PriceRow[]): Promise<void> {
  await run(db().from('fuel_prices').upsert(rows, { onConflict: 'user_id,fuel_type,effective_from' }))
}

export async function setCarPhoto(car: Car, userId: string, file: File): Promise<void> {
  const path = await uploadPicture(userId, file)
  await run(db().from('cars').update({ photo_path: path }).eq('id', car.id))
  if (car.photo_path) await removePicture(car.photo_path)
}

export async function removeCarPhoto(car: Car): Promise<void> {
  if (!car.photo_path) return
  await run(db().from('cars').update({ photo_path: null }).eq('id', car.id))
  await removePicture(car.photo_path)
}

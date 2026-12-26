import { test } from 'node:test'
import assert from 'node:assert/strict'
import { carReminders, costStats, currentKm, firstReminder, reminderText, type CarReminder } from './carCare.ts'
import type { Car, CarCost } from '../types.ts'

const TODAY = '2026-11-03'
const car = (over: Partial<Car>): Car => ({
  id: 'c1', name: 'Kia', make: null, model: null, year: null, plate: null, color: null, fuel_type: '92', tank_liters: null,
  person_id: null, photo_path: null, sort_order: 0, license_ends: null, insurance_ends: null, service_every_km: null,
  service_every_months: null, last_service_date: null, last_service_km: null, ...over,
})
const cost = (over: Partial<CarCost>): CarCost => ({
  id: 'k', car_id: 'c1', type: 'wash', amount: 100, day: '2026-11-01', odometer: null, wallet_id: null, notes: null, ...over,
})

test('carReminders: license from 30 days before it ends, due on the day and after, nothing earlier', () => {
  assert.deepEqual(carReminders(car({ license_ends: '2026-12-03' }), null, TODAY),
    [{ car_id: 'c1', kind: 'license', state: 'soon', date: '2026-12-03', kmLeft: null }])
  assert.deepEqual(carReminders(car({ license_ends: '2026-12-04' }), null, TODAY), [])
  assert.equal(carReminders(car({ license_ends: '2026-11-03' }), null, TODAY)[0].state, 'due')
  assert.equal(carReminders(car({ license_ends: '2026-10-01' }), null, TODAY)[0].state, 'due')
})

test('carReminders: insurance works the same way', () => {
  assert.deepEqual(carReminders(car({ insurance_ends: '2026-11-20' }), null, TODAY),
    [{ car_id: 'c1', kind: 'insurance', state: 'soon', date: '2026-11-20', kmLeft: null }])
})

test('carReminders: service by km — soon within 500 km, due once reached', () => {
  const c = car({ last_service_km: 40000, last_service_date: '2026-06-01', service_every_km: 10000 })
  assert.deepEqual(carReminders(c, 49400, TODAY), [])
  assert.deepEqual(carReminders(c, 49600, TODAY), [{ car_id: 'c1', kind: 'service', state: 'soon', date: null, kmLeft: 400 }])
  assert.deepEqual(carReminders(c, 50100, TODAY), [{ car_id: 'c1', kind: 'service', state: 'due', date: null, kmLeft: -100 }])
})

test('carReminders: service by months — due once the months have passed', () => {
  assert.deepEqual(carReminders(car({ last_service_date: '2026-05-03', service_every_months: 6 }), null, TODAY),
    [{ car_id: 'c1', kind: 'service', state: 'due', date: '2026-11-03', kmLeft: null }])
  assert.deepEqual(carReminders(car({ last_service_date: '2026-05-04', service_every_months: 6 }), null, TODAY), [])
})

test('carReminders: a car with no papers, interval or last service has none', () => {
  assert.deepEqual(carReminders(car({}), 50000, TODAY), [])
  assert.deepEqual(carReminders(car({ service_every_km: 10000 }), 50000, TODAY), [], 'an interval without a last service')
})

test('currentKm: the highest reading among the car\'s fill-ups and costs', () => {
  const fills = [{ car_id: 'c1', odometer: 41000 }, { car_id: 'c1', odometer: null }, { car_id: 'c2', odometer: 99000 }]
  assert.equal(currentKm('c1', fills, [{ car_id: 'c1', odometer: 41500 }]), 41500)
  assert.equal(currentKm('c1', fills, []), 41000)
  assert.equal(currentKm('c3', fills, []), null)
})

test('costStats: total, count and amounts by type (biggest first) for a period', () => {
  const costs = [
    cost({ id: 'a', type: 'wash', amount: 100, day: '2026-11-01' }),
    cost({ id: 'b', type: 'service', amount: 1500, day: '2026-11-02' }),
    cost({ id: 'c', type: 'wash', amount: 50, day: '2026-10-20' }),
  ]
  assert.deepEqual(costStats(costs, '2026-11-01', '2026-11-30'),
    { total: 1600, count: 2, byType: [{ type: 'service', amount: 1500 }, { type: 'wash', amount: 100 }] })
  assert.equal(costStats(costs, null, null).total, 1650)
})

test('firstReminder: a due one before a soon one; none when there are none', () => {
  const soon: CarReminder = { car_id: 'c1', kind: 'license', state: 'soon', date: '2026-11-20', kmLeft: null }
  const due: CarReminder = { car_id: 'c1', kind: 'service', state: 'due', date: null, kmLeft: -100 }
  assert.equal(firstReminder([soon, due]), due)
  assert.equal(firstReminder([]), null)
})

test('reminderText: the reminder\'s words, with its date or the km left', () => {
  const t = (k: string) => `${k} {d} {x}`
  const day = (d: string) => `day(${d})`
  const km = (n: number) => `km(${n})`
  assert.equal(reminderText({ car_id: 'c1', kind: 'license', state: 'soon', date: '2026-11-20', kmLeft: null }, t, day, km),
    'reminder.licenseSoon day(2026-11-20) {x}')
  assert.equal(reminderText({ car_id: 'c1', kind: 'service', state: 'due', date: null, kmLeft: -100 }, t, day, km),
    'reminder.serviceDue {d} km(-100)')
})

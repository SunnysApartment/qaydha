import type { Currency } from '@/types'

// The currencies the live rates know, remembered on the phone so currency menus list them before the rates load.
const KEY = 'raqib.currencies'
let known: Currency[] = (() => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string' && /^[A-Z]{3}$/.test(c)) : []
  } catch {
    return []
  }
})()

export const knownCurrencies = () => known

export function rememberCurrencies(list: Currency[]) {
  if (!list.length || list.join() === known.join()) return
  known = [...list].sort()
  try {
    localStorage.setItem(KEY, JSON.stringify(known))
  } catch { /* blocked storage: menus show the main four until the rates load */ }
}

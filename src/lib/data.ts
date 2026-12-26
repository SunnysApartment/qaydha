import { useCallback, useEffect, useState } from 'react'
import { translate } from '@/i18n/translate'
import { isNetworkError } from '@/lib/outbox'
import { createLoads } from '@/lib/loads'
import { supabase } from '@/lib/supabase'
import type { Rates } from '@/lib/calculations'
import { rememberCurrencies } from '@/lib/currencies'
import { combinedRates, liveUpdatedAt, type LiveRate } from '@/lib/fx'
import type { Category, ExchangeRate, Settings, Wallet } from '@/types'

type Result<T> = { data: T | null; error: { message: string } | null }

const reloaders = new Set<() => void>()
const loads = createLoads({
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (id) => window.clearTimeout(id as number),
})
/** Resolves true once no page load has run for a short while (false after `maxMs`). Used by "Save for offline". */
export const waitForIdle = (maxMs: number) => loads.waitForIdle(maxMs)
/** Page loads that failed since the last call. */
export const takeLoadFailures = () => loads.takeFailures()
/** Every mounted useQuery loads again (after waiting changes were sent). */
export const notifyDataChanged = () => reloaders.forEach((r) => r())

/** Minimal fetch hook: loading / error / data / reload. Also reloads when back online or after changes are sent. */
export function useQuery<T>(fn: () => PromiseLike<Result<T>>, deps: unknown[] = []) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({
    data: null, error: null, loading: true,
  })
  const [tick, setTick] = useState(0)
  const reload = useCallback(() => setTick((n) => n + 1), [])

  useEffect(() => {
    reloaders.add(reload)
    window.addEventListener('online', reload)
    return () => {
      reloaders.delete(reload)
      window.removeEventListener('online', reload)
    }
  }, [reload])

  useEffect(() => {
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    loads.track(fn()).then(
      ({ data, error }) => {
        if (error) loads.fail()
        if (alive) setState({ data, error: error ? errorText(error) : null, loading: false })
      },
      (e: Error) => {
        loads.fail()
        if (alive) setState({ data: null, error: errorText(e), loading: false })
      },
    )
    return () => { alive = false }
  }, [...deps, tick])

  return { ...state, reload }
}

// A load that failed for lack of network shows ErrorBox's "isn't saved on this phone yet" text.
const errorText = (e: { message: string }) => (isNetworkError(e) ? 'RAQIB_OFFLINE' : e.message)

/** "You're offline — this needs internet." in the current language. */
export const offlineMessage = () => translate('offline.needsInternet')

/** Throws the Supabase error so callers can surface it; returns data otherwise. Offline, it fails at once: money changes need internet. */
export async function run<T>(q: PromiseLike<Result<T>>): Promise<T | null> {
  if (navigator.onLine === false) throw new Error(offlineMessage())
  let result: Result<T>
  try {
    result = await q
  } catch (e) {
    throw isNetworkError(e) ? new Error(offlineMessage()) : e
  }
  if (result.error) throw new Error(isNetworkError(result.error) ? offlineMessage() : result.error.message)
  return result.data
}

export { fetchAll } from '@/lib/paging'

export const db = () => {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

/** Settings, rates, categories and wallets: needed by almost every money page. */
export function useBasics() {
  return useQuery(async () => {
    const [s, r, c, w, fx] = await Promise.all([
      db().from('settings').select('*').single(),
      db().from('exchange_rates').select('id, currency, rate'),
      db().from('categories').select('id, name, label, type, sort_order').order('sort_order'),
      db().from('wallets').select('*').order('sort_order'),
      db().from('fx_rates').select('currency, per_usd, rate_date, fetched_at'),
    ])
    const error = s.error ?? r.error ?? c.error ?? w.error
    if (error) return { data: null, error }
    const settings = s.data as Settings
    const own: Rates = {}
    for (const x of (r.data ?? []) as ExchangeRate[]) own[x.currency] = Number(x.rate)
    // Live rates are a bonus: if they can't be read, the user's own rates still work.
    const live = (fx.error ? [] : fx.data ?? []) as LiveRate[]
    rememberCurrencies(live.map((x) => x.currency))
    const { rates, source } = combinedRates({ base: settings.base_currency, own, live, auto: settings.auto_rates !== false })
    return {
      data: {
        settings,
        /** What amounts are converted with: your own rate, else the live one (Settings → automatic rates). */
        rates,
        rateSource: source,
        ownRates: own,
        live,
        liveUpdated: liveUpdatedAt(live),
        rateRows: (r.data ?? []) as ExchangeRate[],
        categories: ((c.data ?? []) as (Category & { label: string | null })[]).map(({ label, ...x }): Category => ({ ...x, name: label ?? x.name, app_name: x.name })),
        wallets: (w.data ?? []) as Wallet[],
      },
      error: null,
    }
  })
}


/** Settings, rates and categories once loaded (what `useBasics()` returns as data). */
export type Basics = NonNullable<ReturnType<typeof useBasics>['data']>

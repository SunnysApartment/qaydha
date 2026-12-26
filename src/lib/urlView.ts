import { useSearchParams } from 'react-router'

/** The params with `key` set to `value` (removed when it is the default), without a one-off `new=1` and the `person=`
 *  it was opened for (so the next form doesn't start as someone else's). */
export function withParam(params: URLSearchParams, key: string, value: string, fallback: string): URLSearchParams {
  const next = new URLSearchParams(params)
  if (value === fallback) next.delete(key)
  else next.set(key, value)
  next.delete('new')
  next.delete('person')
  return next
}

/** A page view kept in the address (e.g. ?view=done), so opening that address always shows it — even when the page
 *  is already open — and "Save for offline" can open each view directly. */
export function useUrlView<T extends string>(values: readonly T[], fallback: T, key = 'view'): [T, (v: T) => void] {
  const [params, setParams] = useSearchParams()
  const current = params.get(key)
  const view = values.find((v) => v === current) ?? fallback
  return [view, (v) => setParams((p) => withParam(p, key, v, fallback), { replace: true })]
}

import { useSyncExternalStore } from 'react'
import { translate } from '@/i18n/translate'
import { db, notifyDataChanged } from '@/lib/data'
import { OUTBOX_KEY, type Change, type ErrorLike } from '@/lib/outbox'
import { clearSavedData } from '@/lib/pwa'
import { supabase } from '@/lib/supabase'
import { createSync, type NewChange } from '@/lib/syncCore'
import { withTimeout } from '@/lib/timeout'

const TIMEOUT_MS = 10_000 // a line that hangs: give up, keep the change, try again later

function storage(): Storage | null {
  try {
    return localStorage
  } catch {
    return null
  }
}

/** One request per change (spec §4 "Sending"); every request can be repeated safely. */
async function send(c: Change): Promise<ErrorLike> {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  const table = () => db().from(c.table)
  const query = {
    insert: () => table().insert({ ...c.values, id: c.rowId }),
    update: () => table().update(c.values ?? {}).eq('id', c.rowId),
    delete: () => table().delete().eq('id', c.rowId),
    complete: () => db().rpc('complete_task', { task_id: c.rowId, done_at: c.at }),
    purchase: () => db().rpc('purchase_shopping_item', c.values ?? {}),
    // a new fill-up: saved by id, so sending it again changes nothing
    fillup: () => db().rpc('save_fill_up', c.values ?? {}),
  }[c.op]
  try {
    // The race also covers supabase-js waiting on a token refresh before the request (not reached by the signal).
    const timedOut = { message: 'TimeoutError: signal timed out', status: 0 }
    const result = await withTimeout<Awaited<ReturnType<typeof query>> | typeof timedOut>(
      Promise.resolve(query().abortSignal(signal)), TIMEOUT_MS, () => timedOut)
    if (result === timedOut) return timedOut
    const { error, status } = result as Awaited<ReturnType<typeof query>>
    return error ? { message: error.message, code: error.code, status } : null
  } catch (e) {
    const err = e as { name?: string; message?: string }
    return { message: `${err.name ?? 'Error'}: ${err.message ?? ''}`, status: 0 }
  }
}

const sync = createSync({
  send,
  sessionUser: async () => (await supabase?.auth.getSession())?.data.session?.user.id ?? null,
  online: () => navigator.onLine,
  storage: storage(),
  clearSavedData,
  dataChanged: notifyDataChanged,
  uuid: () => crypto.randomUUID(),
  now: () => new Date().toISOString(),
})

/** The one way tasks, shopping items and new fill-ups are written: sent now when possible, otherwise kept and sent later. */
export async function save(c: NewChange): Promise<'sent' | 'queued'> {
  try {
    return await sync.save(c)
  } catch (e) {
    if ((e as Error).message === 'RAQIB_CANT_STORE') throw new Error(translate('offline.cantStore'))
    throw e
  }
}

export const { flush, setOwner, discardChange, retryChange, clearOutbox } = sync
// Another tab (or the installed app beside the browser) changed the outbox.
window.addEventListener('storage', (e) => { if (e.key === OUTBOX_KEY) sync.refresh() })
export const useOutbox = () => useSyncExternalStore(sync.subscribe, sync.getOutbox)

/** Sends when the browser comes back online or the app becomes visible. Call once from App. */
export function startSync(): () => void {
  const onOnline = () => void flush()
  const onVisible = () => { if (document.visibilityState === 'visible') void flush() }
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

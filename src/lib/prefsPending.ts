// Preference changes made on this phone that an account hasn't got yet (offline), kept per account: at the next start
// they go on top of the account's own and are sent again. Relative imports only so `node --test` runs it.

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
type Patch = Record<string, unknown>
const key = (userId: string) => `prefs.pending.${userId}`

export function readPending(store: () => Store, userId: string): Patch | null {
  try {
    const p = JSON.parse(store().getItem(key(userId)) ?? 'null') as Patch | null
    return p && typeof p === 'object' ? p : null
  } catch {
    return null
  }
}

/** Adds a change to what is waiting and returns everything waiting, to send together. */
export function addPending(store: () => Store, userId: string, patch: Patch): Patch {
  const waiting = { ...readPending(store, userId), ...patch }
  try { store().setItem(key(userId), JSON.stringify(waiting)) } catch { /* blocked storage: sent once, not kept */ }
  return waiting
}

/** A send landed: what it carried is no longer waiting, unless a newer change came in meanwhile. */
export function sentPending(store: () => Store, userId: string, sent: Patch) {
  if (JSON.stringify(readPending(store, userId)) !== JSON.stringify(sent)) return
  try { store().removeItem(key(userId)) } catch { /* blocked storage */ }
}

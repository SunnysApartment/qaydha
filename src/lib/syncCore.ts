// Sending the outbox: one send at a time, in order, never under another user. Pure apart from its deps (tested in node).
import { classify, mergeAfterRun, readOutbox, refusalText, runQueue, writeOutbox, type Change, type ErrorLike, type Op, type Table } from './outbox.ts'

export type SyncDeps = {
  send: (c: Change) => Promise<ErrorLike>
  sessionUser: () => Promise<string | null>
  online: () => boolean
  storage: Pick<Storage, 'getItem' | 'setItem'> | null
  clearSavedData: () => Promise<void>
  dataChanged: () => void
  uuid: () => string
  now: () => string
}

export type NewChange = { table: Table; op: Op; rowId: string; values?: Record<string, unknown>; row?: Record<string, unknown> }

const OWNER_KEY = 'raqib.owner'

export function createSync(deps: SyncDeps) {
  let outbox = readOutbox(deps.storage)
  let owner: string | null = null
  let running: Promise<void> | null = null
  let again = false
  let directSends = 0
  const listeners = new Set<() => void>()

  // Another tab may have changed the stored outbox: every change starts from what is stored now.
  const latest = () => (deps.storage ? readOutbox(deps.storage) : outbox)
  const notify = () => listeners.forEach((l) => l())
  const update = (change: (current: Change[]) => Change[]) => {
    outbox = change(latest())
    writeOutbox(outbox, deps.storage)
    notify()
  }
  /** Queues a change; throws if the phone can't store it, so nothing is reported as queued and then lost. */
  const enqueue = (c: Change) => {
    const next = [...latest(), c]
    if (!writeOutbox(next, deps.storage)) throw new Error('RAQIB_CANT_STORE')
    outbox = next
    notify()
  }
  const storedOwner = () => {
    try { return deps.storage?.getItem(OWNER_KEY) ?? null } catch { return null }
  }

  async function pass(): Promise<void> {
    const me = owner
    if (!me || !deps.online() || directSends > 0) return
    if (!latest().some((c) => c.owner === me && !c.failed)) return
    if ((await deps.sessionUser()) !== me || directSends > 0) return
    const snapshot = latest()
    const { remaining, sent } = await runQueue(snapshot, me, async (c) => {
      if (owner !== me) return { message: 'Signed out', status: 401 } // stop: never send under another session
      if (!latest().some((x) => x.id === c.id)) return null // discarded or cleared meanwhile: don't send
      return deps.send(c)
    })
    update((current) => mergeAfterRun(current, snapshot, remaining))
    if (sent > 0) deps.dataChanged()
  }

  /** Sends what it can now. One run at a time; a flush asked for during a run runs once more after it. */
  function flush(): Promise<void> {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      try {
        do {
          again = false
          await pass()
        } while (again)
      } finally {
        running = null
      }
    })()
    return running
  }

  async function save(c: NewChange): Promise<'sent' | 'queued'> {
    if (!owner) throw new Error('Not signed in')
    const change: Change = { id: deps.uuid(), owner, ...c, at: deps.now() }
    // Anything already waiting goes first, so a new change queues behind it.
    if (!deps.online() || latest().length > 0 || directSends > 0) {
      enqueue(change)
      if (deps.online()) void flush()
      return 'queued'
    }
    directSends++
    let error: ErrorLike
    try {
      error = await deps.send(change)
    } finally {
      directSends--
    }
    const result = classify(change.op, error)
    if (result === 'retry') enqueue(change)
    if (latest().length > 0) void flush()
    if (result === 'failed') throw new Error(refusalText(error))
    return result === 'done' ? 'sent' : 'queued'
  }

  /** The signed-in user. Null (signed out, also by the server) deletes the saved data but keeps the outbox for the same user's return. */
  async function setOwner(userId: string | null): Promise<void> {
    owner = userId
    if (!userId) return deps.clearSavedData()
    const stored = storedOwner()
    if (stored && stored !== userId) {
      update(() => [])
      await deps.clearSavedData()
    }
    try { deps.storage?.setItem(OWNER_KEY, userId) } catch { /* blocked storage: the check above is skipped next time */ }
    void flush()
  }

  return {
    save,
    flush,
    setOwner,
    getOutbox: () => outbox,
    subscribe: (l: () => void) => {
      listeners.add(l)
      return () => { listeners.delete(l) }
    },
    discardChange: (id: string) => update((current) => current.filter((c) => c.id !== id)),
    retryChange: (id: string) => {
      update((current) => current.map((c) => (c.id === id ? { ...c, failed: undefined } : c)))
      void flush()
    },
    clearOutbox: () => update(() => []),
    /** Picks up what another tab stored (call on the window 'storage' event). */
    refresh: () => {
      outbox = latest()
      notify()
    },
  }
}

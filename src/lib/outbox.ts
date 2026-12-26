// Task, shopping and new fill-up changes made offline, waiting to be sent. Pure: no imports, so node --test can run it.

export type Table = 'tasks' | 'shopping_items' | 'fill_ups'
export type Op = 'insert' | 'update' | 'delete' | 'complete' | 'purchase' | 'fillup'
export type Change = {
  id: string                       // the change's own id
  owner: string                    // user id that made it
  table: Table
  op: Op
  rowId: string                    // the task/item id; inserts generate it and send it
  values?: Record<string, unknown> // insert/update payload, or purchase arguments
  row?: Record<string, unknown>    // how the row looks after the change, for the lists (absent on delete)
  at: string                       // ISO time the change was made on the phone
  failed?: string                  // the server's refusal message, if refused
}
export type Pending = { pending?: true; failed?: string }
export type ErrorLike = { message?: string; code?: string; status?: number } | null
export type SendResult = 'done' | 'retry' | 'failed'

export const OUTBOX_KEY = 'raqib.outbox'

function local(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null // blocked storage
  }
}

const isChange = (c: unknown): c is Change => {
  const x = c as Record<string, unknown> | null
  return !!x && typeof x === 'object' && ['id', 'owner', 'table', 'op', 'rowId', 'at'].every((k) => typeof x[k] === 'string')
}

export function readOutbox(storage: Pick<Storage, 'getItem'> | null = local()): Change[] {
  try {
    const list: unknown = JSON.parse(storage?.getItem(OUTBOX_KEY) ?? '[]')
    return Array.isArray(list) ? list.filter(isChange) : []
  } catch {
    return []
  }
}

/** False when the phone refused to store it (private mode, full disk): the caller must not report it as queued. */
export function writeOutbox(changes: Change[], storage: Pick<Storage, 'setItem'> | null = local()): boolean {
  if (!storage) return false
  try {
    storage.setItem(OUTBOX_KEY, JSON.stringify(changes))
    return true
  } catch {
    return false
  }
}

/** The loaded rows with this table's waiting changes applied, for showing in a list. */
export function applyPending<T extends { id: string }>(rows: T[], changes: Change[], table: Table, keep: (row: T) => boolean): (T & Pending)[] {
  const placed: (T & Pending)[] = rows.slice()
  const added: (T & Pending)[] = []
  for (const c of changes) {
    if (c.table !== table) continue
    const at = placed.findIndex((r) => r.id === c.rowId)
    const extra = added.findIndex((r) => r.id === c.rowId)
    // Merged into the row it changes: a change may carry only some fields (a tick from the Calendar).
    const { pending: _pending, failed: _failed, ...base } = (at >= 0 ? placed[at] : extra >= 0 ? added[extra] : {}) as T & Pending
    const next = c.op === 'delete' || !c.row
      ? null
      : ({ ...base, ...(c.row as T), pending: true as const, ...(c.failed ? { failed: c.failed } : {}) } as T & Pending)
    if (at >= 0) {
      if (next) placed[at] = next
      else placed.splice(at, 1)
    } else if (extra >= 0) {
      if (next) added[extra] = next
      else added.splice(extra, 1)
    } else if (next) {
      added.push(next)
    }
  }
  return [...added, ...placed].filter(keep)
}

const errorText = (e: unknown) => {
  if (!e || typeof e !== 'object') return ''
  const x = e as { name?: unknown; message?: unknown; code?: unknown }
  return [x.name, x.message, x.code].filter((v) => typeof v === 'string').join(' ')
}

/** Message-based on purpose: a TypeError from a bug must not be retried forever. */
export function isNetworkError(error: unknown): boolean {
  return /Failed to fetch|NetworkError|Load failed|network connection was lost|TimeoutError|AbortError|signal timed out|RAQIB_OFFLINE/
    .test(errorText(error))
}

export const refusalText = (error: ErrorLike) => error?.message || 'Refused by the server'

export function classify(op: Op, error: ErrorLike): SendResult {
  if (!error) return 'done'
  const message = error.message ?? ''
  if (op === 'insert' && error.code === '23505') return 'done' // it already arrived
  if (op === 'complete' && message.includes('task not found')) return 'done' // deleted elsewhere
  if (op === 'purchase' && message.includes('item already purchased')) return 'done'
  if (isNetworkError(error) || (error.status ?? 0) >= 500 || error.status === 401 || error.code === 'PGRST301' || message.includes('JWT expired')) {
    return 'retry'
  }
  return 'failed'
}

/** Sends the owner's unfailed changes oldest first; stops at the first one worth retrying later. */
export async function runQueue(changes: Change[], owner: string, send: (c: Change) => Promise<ErrorLike>): Promise<{ remaining: Change[]; sent: number }> {
  const remaining: Change[] = []
  let sent = 0
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i]
    if (c.owner !== owner || c.failed) {
      remaining.push(c)
      continue
    }
    let error = await send(c)
    // Someone removed on another device before this synced: the item lands for "Me", as their other rows did.
    if (error?.message?.includes('person not found') && c.values?.person_id) {
      error = await send({ ...c, values: { ...c.values, person_id: null }, ...(c.row ? { row: { ...c.row, person_id: null } } : {}) })
    }
    const result = classify(c.op, error)
    if (result === 'done') sent++
    else if (result === 'failed') remaining.push({ ...c, failed: refusalText(error) })
    else return { remaining: [...remaining, ...changes.slice(i)], sent }
  }
  return { remaining, sent }
}

/** The outbox after a run: sent changes go, refusals are marked, and changes added, discarded or cleared meanwhile stay that way. */
export function mergeAfterRun(current: Change[], snapshot: Change[], remaining: Change[]): Change[] {
  const before = new Set(snapshot.map((c) => c.id))
  const after = new Map(remaining.map((c) => [c.id, c] as const))
  return current.flatMap((c) => {
    if (!before.has(c.id)) return [c]
    const now = after.get(c.id)
    if (!now) return []
    return [now.failed && !c.failed ? { ...c, failed: now.failed } : c]
  })
}

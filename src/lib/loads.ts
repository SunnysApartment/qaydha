// Data loads in flight, and a wait until they have all settled. Pure: the clock is passed in, so node --test can drive it.

export type Clock = {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
}

export const QUIET_MS = 400

export function createLoads(clock: Clock, quietMs = QUIET_MS) {
  let inFlight = 0
  let failures = 0
  let armed = false
  let timer: unknown
  let waiters: ((idle: boolean) => void)[] = []

  const disarm = () => {
    if (armed) clock.clearTimeout(timer)
    armed = false
  }
  // The quiet time counts only while nothing is loading and someone is waiting.
  const arm = () => {
    if (armed || inFlight > 0 || waiters.length === 0) return
    armed = true
    timer = clock.setTimeout(() => {
      armed = false
      const done = waiters
      waiters = []
      done.forEach((resolve) => resolve(true))
    }, quietMs)
  }
  const settle = () => {
    inFlight--
    arm()
  }

  return {
    /** Counts `p` as in flight until it settles; the caller gets its answer as before. */
    track<T>(p: PromiseLike<T>): Promise<T> {
      inFlight++
      disarm()
      const out = Promise.resolve(p)
      out.then(settle, settle)
      return out
    },
    /** A load ended in an error the page shows. */
    fail() {
      failures++
    },
    /** Failed loads since the last call. */
    takeFailures() {
      const n = failures
      failures = 0
      return n
    },
    count: () => inFlight,
    /** Resolves true once no load has run for the quiet time, false if `maxMs` passes first. */
    waitForIdle(maxMs: number): Promise<boolean> {
      return new Promise((resolve) => {
        const waiter = (idle: boolean) => {
          clock.clearTimeout(limit)
          resolve(idle)
        }
        const limit = clock.setTimeout(() => {
          waiters = waiters.filter((w) => w !== waiter)
          if (waiters.length === 0) disarm()
          resolve(false)
        }, maxMs)
        waiters.push(waiter)
        arm()
      })
    },
  }
}

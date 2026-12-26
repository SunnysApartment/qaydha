// The "Save for offline" walk: opens each page in turn and waits for its loads. Pure: the router and loads are passed in.

export type WalkStep = { path: string; name: string; preload?: () => Promise<unknown> }
export type WalkDeps = {
  navigate: (path: string) => void
  waitForIdle: (maxMs: number) => Promise<boolean>
  takeFailures: () => number
  onStep: (index: number, step: WalkStep) => void
  cancelled: () => boolean
}
export type WalkResult = 'ok' | 'failed' | 'cancelled'

export const MAX_WAIT_MS = 15_000

/** Visits every step and waits for its loads. A failed load doesn't stop the walk; a page that never settles does
 *  (the connection has stalled, so every later page would wait the full time too). Pages follow their view from the URL. */
export async function walkPages(steps: WalkStep[], deps: WalkDeps): Promise<WalkResult> {
  let result: WalkResult = 'ok'
  for (let i = 0; i < steps.length; i++) {
    if (deps.cancelled()) return 'cancelled'
    const step = steps[i]
    deps.onStep(i, step)
    try {
      deps.takeFailures()
      await step.preload?.()
      deps.navigate(step.path)
      if (!(await deps.waitForIdle(MAX_WAIT_MS))) return 'failed'
      if (deps.takeFailures() > 0) result = 'failed'
    } catch {
      result = 'failed'
    }
  }
  return result
}

/**
 * A `lazy()` loader that resolves to `fallback` instead of rejecting, so a page file that can't be fetched
 * (an old tab after a deploy replaced it, or a dropped connection) shows a reload prompt, not a blank app.
 */
export const withFallback = <T>(load: () => Promise<{ default: T }>, fallback: T) => () =>
  load().catch(() => ({ default: fallback }))

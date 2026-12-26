/** The promise's answer, or `fallback()` if it takes longer than `ms`. */
export function withTimeout<T>(p: Promise<T>, ms: number, fallback: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback()), ms) })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

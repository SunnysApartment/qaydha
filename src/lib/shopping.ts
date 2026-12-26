// Shopping list helpers. Pure, so `node --test` runs them directly.

/**
 * The to-buy list in sections by category, so it reads aisle by aisle. Categories match ignoring case and spaces
 * around them (the first spelling seen names the section); a section sits where its first item is; no category goes last.
 */
export function groupByCategory<T extends { category: string | null }>(items: T[]): { category: string | null; items: T[] }[] {
  const groups = new Map<string, { category: string | null; items: T[] }>()
  const loose: T[] = []
  for (const item of items) {
    const name = item.category?.trim()
    if (!name) {
      loose.push(item)
      continue
    }
    const key = name.toLowerCase()
    if (!groups.has(key)) groups.set(key, { category: name, items: [] })
    groups.get(key)!.items.push(item)
  }
  return [...groups.values(), ...(loose.length ? [{ category: null, items: loose }] : [])]
}

/** Suggestions with one entry per name: matched ignoring case and spaces around it, the first spelling kept. */
export function uniqueNames(names: (string | null | undefined)[]): string[] {
  const seen = new Map<string, string>()
  for (const raw of names) {
    const name = raw?.trim()
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name)
  }
  return [...seen.values()]
}

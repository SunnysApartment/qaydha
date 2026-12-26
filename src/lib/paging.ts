// No imports so `node --test` can run it directly.
const PAGE = 1000

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>

/**
 * Every row a query matches. Hosted Supabase returns at most 1,000 rows per request and cuts the rest
 * without an error, so totals built from one request silently undercount. `query` must build a fresh
 * query each call (a builder can't be re-ranged); pages are ordered by the table's key (`id` unless told) so none
 * overlap or skip.
 */
export async function fetchAll<T>(query: () => { order(column: string): { range(from: number, to: number): Page<T> } }, key = 'id') {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().order(key).range(from, from + PAGE - 1)
    if (error) return { data: null, error }
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) return { data: rows, error: null }
  }
}

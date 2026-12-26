import { db, useQuery } from '@/lib/data'
import type { RecurringItem, Transaction } from '@/types'

/** What services taken off a bill still owe on it (ChatGPT, off the phone bill, with one more charge coming): planned
 *  expenses of the service, each waiting for the bill in its `on_bill`. */
export function useOwed(enabled = true) {
  const q = useQuery(async () => (enabled
    ? await db().from('transactions').select('*').eq('status', 'planned').not('on_bill', 'is', null)
    : { data: [], error: null }), [enabled])
  return { ...q, owed: (q.data ?? []) as Transaction[] }
}

/** The ones waiting for this bill, in its currency (they're paid out of its total). */
export const owedOn = (bill: Pick<RecurringItem, 'id' | 'currency'>, owed: Transaction[]) =>
  owed.filter((x) => x.on_bill === bill.id && x.currency === bill.currency)

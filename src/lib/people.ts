import { db, useQuery } from '@/lib/data'
import { usePrefs } from '@/lib/prefs'
import type { Person } from '@/types'

/** Home first, then everyone in the family, in the order they were added. Loaded with the app, so the menu and the forms show them offline too. */
export function usePeople() {
  const { t } = usePrefs()
  const q = useQuery(() => db().from('people').select('*').order('sort_order').order('created_at'))
  return { ...q, people: ((q.data ?? []) as Person[]).map((p) => (p.is_home ? { ...p, name: t('family.home') } : p)) }
}

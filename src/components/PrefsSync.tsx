import { useEffect, useRef } from 'react'
import { readPin } from '@/lib/appLock'
import { db, run } from '@/lib/data'
import { usePrefs, type AccountPrefs } from '@/lib/prefs'
import { addPending, readPending, sentPending } from '@/lib/prefsPending'

const COLUMNS = 'language, theme, time_zone, date_format, time_format, number_format, digits, currency_display, landing_page, notify_in_app, pin_lock'
const store = () => localStorage

/** Keeps this phone's preferences and the account's in step while signed in: the account's are shown when it loads,
 *  and every change is saved to it. */
export function PrefsSync({ userId }: { userId: string }) {
  const prefs = usePrefs()
  const latest = useRef(prefs)
  useEffect(() => { latest.current = prefs })

  useEffect(() => {
    let alive = true
    // Everything this account hasn't got yet goes in each send (offline, it waits for the next start).
    const save = (patch: Partial<AccountPrefs>) => {
      const waiting = addPending(store, userId, patch)
      void run(db().from('settings').update(waiting).eq('user_id', userId)).then(() => sentPending(store, userId, waiting), () => {})
    }
    latest.current.bindAccount(save)
    void (async () => {
      const row = await run(db().from('settings').select(COLUMNS).eq('user_id', userId).maybeSingle()).catch(() => null) as AccountPrefs | null
      if (!alive || !row) return
      // Changes made here that didn't reach the account (offline) go on top of its own, and are sent again.
      const waiting = readPending(store, userId) as Partial<AccountPrefs> | null
      const prefs = { ...row, ...waiting }
      latest.current.applyAccount(prefs)
      if (waiting) save({})
      // A PIN set here before the account kept track, or turned off on another phone only: this phone still uses it.
      if (!prefs.pin_lock && readPin(userId)) latest.current.setPinLock(true)
      // Language and theme start empty on an account: this phone's become the account's.
      if (!prefs.language || !prefs.theme) save({ language: prefs.language ?? latest.current.lang, theme: prefs.theme ?? latest.current.theme })
    })()
    return () => {
      alive = false
      latest.current.bindAccount(null)
    }
  }, [userId])

  return null
}

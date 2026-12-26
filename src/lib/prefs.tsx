import { useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Direction } from 'radix-ui'
import { en, type TranslationKey } from '@/i18n/en'
import { ar } from '@/i18n/ar'
import { DEFAULT_DISPLAY, setDisplay as applyDisplay, withDigits, type Display } from '@/lib/display'
import { PrefsContext, type AccountPrefs, type Lang, type Theme } from '@/lib/prefs-context'

export type { AccountPrefs, Lang, Theme }

const dictionaries = { en, ar }

function read<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const v = localStorage.getItem(key) as T | null
    return v && allowed.includes(v) ? v : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // storage unavailable (private mode) — preference just won't persist
  }
}

// The rest of the preferences, kept on the phone too so the app opens in the right shape before the account loads.
const MORE = 'prefs'
type More = { display: Display; landing: string; notifyInApp: boolean }
function readMore(): More {
  try {
    const m = JSON.parse(localStorage.getItem(MORE) ?? '{}') as Partial<More>
    return { display: { ...DEFAULT_DISPLAY, ...m.display }, landing: m.landing ?? '/', notifyInApp: m.notifyInApp ?? true }
  } catch {
    return { display: DEFAULT_DISPLAY, landing: '/', notifyInApp: true }
  }
}

// Follows the phone's light/dark setting, for theme "system".
const darkQuery = () => matchMedia('(prefers-color-scheme: dark)')
const subscribeDark = (on: () => void) => {
  const q = darkQuery()
  q.addEventListener('change', on)
  return () => q.removeEventListener('change', on)
}

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => read('lang', ['en', 'ar'], 'en'))
  const [theme, setThemeState] = useState<Theme>(() => read('theme', ['light', 'dark', 'system'], 'system'))
  // Applied before the first render, so dates and money come out right from the start.
  const [more, setMore] = useState<More>(() => {
    const m = readMore()
    applyDisplay(m.display)
    return m
  })
  // Not kept on the phone: one account's answer must never show for another.
  const [pinLock, setPinLockState] = useState(false)
  const systemDark = useSyncExternalStore(subscribeDark, () => darkQuery().matches)
  const dark = theme === 'system' ? systemDark : theme === 'dark'
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const save = useRef<((patch: Partial<AccountPrefs>) => void) | null>(null)

  useEffect(() => {
    document.documentElement.lang = lang
    document.documentElement.dir = dir
    write('lang', lang)
  }, [lang, dir])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    write('theme', theme)
  }, [theme, dark])

  useEffect(() => {
    applyDisplay(more.display)
    write(MORE, JSON.stringify(more))
  }, [more])

  const t = (key: TranslationKey) => withDigits(dictionaries[lang][key], lang, more.display)
  const display = more.display

  return (
    <PrefsContext.Provider value={{
      lang, dir, theme, dark, display, landing: more.landing, notifyInApp: more.notifyInApp, pinLock, t,
      setLang: (l) => { setLangState(l); save.current?.({ language: l }) },
      setTheme: (th) => { setThemeState(th); save.current?.({ theme: th }) },
      setDisplay: (d) => {
        const next = { ...display, ...d }
        setMore((m) => ({ ...m, display: next }))
        save.current?.({
          time_zone: next.timeZone, date_format: next.dateFormat, time_format: next.timeFormat, number_format: next.numberFormat,
          digits: next.digits, currency_display: next.currencyDisplay,
        })
      },
      setLanding: (path) => { setMore((m) => ({ ...m, landing: path })); save.current?.({ landing_page: path }) },
      setNotifyInApp: (on) => { setMore((m) => ({ ...m, notifyInApp: on })); save.current?.({ notify_in_app: on }) },
      setPinLock: (on) => { setPinLockState(on); save.current?.({ pin_lock: on }) },
      bindAccount: (fn) => {
        save.current = fn
        if (!fn) setPinLockState(false)
      },
      applyAccount: (row) => {
        if (row.language) setLangState(row.language)
        if (row.theme) setThemeState(row.theme)
        setPinLockState(row.pin_lock)
        setMore({
          display: {
            dateFormat: row.date_format, timeFormat: row.time_format, numberFormat: row.number_format, digits: row.digits,
            currencyDisplay: row.currency_display, timeZone: row.time_zone,
          },
          landing: row.landing_page,
          notifyInApp: row.notify_in_app,
        })
      },
    }}>
      <Direction.Provider dir={dir}>{children}</Direction.Provider>
    </PrefsContext.Provider>
  )
}

export function usePrefs() {
  const ctx = useContext(PrefsContext)
  if (!ctx) throw new Error('usePrefs must be used inside PrefsProvider')
  return ctx
}

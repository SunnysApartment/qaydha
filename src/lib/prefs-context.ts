import { createContext } from 'react'
import type { TranslationKey } from '@/i18n/en'
import type { Display } from '@/lib/display'

export type Lang = 'en' | 'ar'
/** system: follows the phone's light or dark setting. */
export type Theme = 'light' | 'dark' | 'system'

/** The preferences saved with the account (the settings row's columns, Stage 3). */
export type AccountPrefs = {
  language: Lang | null
  theme: Theme | null
  time_zone: string | null
  date_format: Display['dateFormat']
  time_format: Display['timeFormat']
  number_format: Display['numberFormat']
  digits: Display['digits']
  currency_display: Display['currencyDisplay']
  landing_page: string
  notify_in_app: boolean
  pin_lock: boolean
}

export type Prefs = {
  lang: Lang
  dir: 'ltr' | 'rtl'
  theme: Theme
  /** The theme actually shown (system resolved). */
  dark: boolean
  display: Display
  /** The page the app opens on. */
  landing: string
  notifyInApp: boolean
  /** The account uses the PIN lock (known once its settings have loaded). The PIN itself stays on each phone. */
  pinLock: boolean
  setLang: (l: Lang) => void
  setTheme: (t: Theme) => void
  setDisplay: (d: Partial<Display>) => void
  setLanding: (path: string) => void
  setNotifyInApp: (on: boolean) => void
  setPinLock: (on: boolean) => void
  /** Called with every change, to save it with the account (null when signed out). */
  bindAccount: (save: ((patch: Partial<AccountPrefs>) => void) | null) => void
  /** Shows the account's saved preferences on this phone, without saving them back. */
  applyAccount: (row: AccountPrefs) => void
  t: (key: TranslationKey) => string
}

// Own module so editing translations (hot reload of prefs.tsx) keeps the same context object.
export const PrefsContext = createContext<Prefs | null>(null)

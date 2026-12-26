import { ar } from '@/i18n/ar'
import { en, type TranslationKey } from '@/i18n/en'
import { withDigits } from '@/lib/display'

/** For code outside React (data helpers): the page's current language is set on <html lang>. */
export const translate = (key: TranslationKey) => {
  const lang = document.documentElement.lang === 'ar' ? 'ar' : 'en'
  return withDigits((lang === 'ar' ? ar : en)[key], lang)
}

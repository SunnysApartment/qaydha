// Relative imports only so `node --test` can run it directly.
import { numberLocale } from '../lib/display.ts'

// The plural forms a text lists, separated by "|", in CLDR order for each language.
const FORMS: Record<'en' | 'ar', Intl.LDMLPluralRule[]> = {
  en: ['one', 'other'],
  ar: ['zero', 'one', 'two', 'few', 'many', 'other'],
}

/** Fills {n} with n in the language's digits; a text with several "|"-separated forms gets the right plural one. */
export function countText(text: string, n: number, lang: 'en' | 'ar'): string {
  const forms = text.split('|')
  const at = forms.length > 1 ? FORMS[lang].indexOf(new Intl.PluralRules(lang).select(n)) : 0
  const form = forms[at] ?? forms[forms.length - 1]
  return form.replace('{n}', new Intl.NumberFormat(numberLocale(lang)).format(n))
}

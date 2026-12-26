import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

const art = (file: string) => `${import.meta.env.BASE_URL}brand/${file}`

/**
 * The Qaydha (قيدها) logo for the blue bars and the sign-in page: the white mark beside the name (top bar, side
 * menu) or above it (sign-in, lock and welcome screens). Vector files traced from the brand board, so they stay
 * sharp at any size; always laid out left to right, as the board draws it.
 */
export function Logo({ stacked, className }: { stacked?: boolean; className?: string }) {
  const { t } = usePrefs()
  return stacked
    ? <img src={art('qaydha-logo-stacked-white.svg')} alt={t('app.name')} width={1215} height={1920} className={cn('h-48 w-auto', className)} />
    : <img src={art('qaydha-logo-horizontal-white.svg')} alt={t('app.name')} width={2608} height={1140} className={cn('h-full w-auto', className)} />
}

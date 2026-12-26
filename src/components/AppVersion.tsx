import { version } from '../../package.json'
import { usePrefs } from '@/lib/prefs'
import { cn } from '@/lib/utils'

/** "Version 1.0.0", from package.json: the same number the repo and its releases show. */
export function AppVersion({ className }: { className?: string }) {
  const { t } = usePrefs()
  return <p className={cn('text-center text-xs', className)}>{t('app.version').replace('{x}', version)}</p>
}

import { Button } from '@/components/ui/button'
import { applyUpdate, useUpdateReady } from '@/lib/pwa'
import { usePrefs } from '@/lib/prefs'

/** "A new version is ready — Reload". Nothing changes until the user taps Reload. */
export function UpdateBar() {
  const { t } = usePrefs()
  if (!useUpdateReady()) return null
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted px-3 py-2 text-sm">
      <span>{t('update.ready')}</span>
      <Button size="sm" onClick={applyUpdate}>{t('update.reload')}</Button>
    </div>
  )
}

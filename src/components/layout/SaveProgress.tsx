import { LoaderCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { usePrefs } from '@/lib/prefs'
import { numberLocale } from '@/lib/display'
import { cancelSaveAll, useSaveAll } from '@/lib/saveOffline'

/** Covers the app while "Save for offline" opens every page, with Cancel. The layout makes the page behind it inert. */
export function SaveProgress() {
  const { t, lang } = usePrefs()
  const p = useSaveAll()
  const n = (v: number) => v.toLocaleString(numberLocale(lang))
  if (!p.running) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4 backdrop-blur-sm">
      <div role="status" aria-live="polite" className="flex w-full max-w-sm flex-col gap-3 rounded-lg border bg-card p-5 shadow-lg">
        <div className="flex items-center gap-2 text-sm font-medium">
          <LoaderCircle className="size-4 shrink-0 animate-spin" />
          <span>{p.name ? t('offline.saving').replace('{x}', p.name) : t('common.loading')}</span>
        </div>
        <div
          role="progressbar"
          aria-label={t('offline.saveAll')}
          aria-valuemin={0}
          aria-valuemax={p.total}
          aria-valuenow={p.step}
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${p.total ? (p.step / p.total) * 100 : 0}%` }} />
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs tabular-nums text-muted-foreground">{n(p.step)} / {n(p.total)}</span>
          {/* The page behind is inert, so focus starts here. */}
          <Button size="sm" variant="outline" onClick={cancelSaveAll} autoFocus>{t('common.cancel')}</Button>
        </div>
      </div>
    </div>
  )
}

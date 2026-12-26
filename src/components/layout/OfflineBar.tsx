import { useEffect, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { countText } from '@/i18n/count'
import { changeLabel } from '@/lib/changeLabel'
import { usePrefs } from '@/lib/prefs'
import { display, formatDateTimeWith } from '@/lib/display'
import { resetSavedAt, useSavedAt } from '@/lib/pwa'
import { discardChange, retryChange, useOutbox } from '@/lib/sync'

const subscribeOnline = (l: () => void) => {
  window.addEventListener('online', l)
  window.addEventListener('offline', l)
  return () => {
    window.removeEventListener('online', l)
    window.removeEventListener('offline', l)
  }
}

/** Offline / saved-data notice, waiting changes, and the ones the server refused. */
export function OfflineBar() {
  const { t, lang } = usePrefs()
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine)
  const savedAt = useSavedAt()
  const changes = useOutbox()
  const { pathname } = useLocation()
  const [viewing, setViewing] = useState(false)
  const [retried, setRetried] = useState<string[]>([]) // Try again clears the failed mark while the change is sent again

  // A new page or a working connection starts fresh; the worker reports again if it serves saved data.
  useEffect(() => { resetSavedAt() }, [pathname, online])

  const failed = changes.filter((c) => c.failed)
  const waiting = changes.length - failed.length
  // Refused changes, plus retried ones still in the outbox: the dialog closes only when neither is left.
  const listed = changes.filter((c) => c.failed || retried.includes(c.id))
  if (viewing && listed.length === 0) setViewing(false)

  const when = savedAt ? formatDateTimeWith(new Date(savedAt), lang, display()) : null
  const notice = !online
    ? (when ? t('offline.savedOn').replace('{x}', when) : t('offline.offline'))
    : when ? t('offline.showingSaved').replace('{x}', when) : null
  if (!notice && changes.length === 0) return null

  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
      {notice && <span>{notice}</span>}
      {waiting > 0 && <span>{countText(t('offline.waiting'), waiting, lang)}</span>}
      {failed.length > 0 && (
        <span className="inline-flex items-center gap-2 text-destructive">
          {countText(t('offline.failed'), failed.length, lang)}
          <Button size="sm" variant="outline" onClick={() => setViewing(true)}>{t('offline.view')}</Button>
        </span>
      )}
      <Dialog open={viewing} onOpenChange={setViewing}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('offline.failedTitle')}</DialogTitle>
            <DialogDescription>{t('offline.failedHelp')}</DialogDescription>
          </DialogHeader>
          <ul className="divide-y text-sm">
            {listed.map((c) => {
              const label = changeLabel(c)
              const sending = !c.failed // retried and on its way: no failed mark yet
              return (
                <li key={c.id} className="flex flex-col gap-2 py-2">
                  <span className="font-medium">{t(label.key).replace('{x}', label.name)}</span>
                  <span className={sending ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>{sending ? '…' : c.failed}</span>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={sending} onClick={() => { setRetried((r) => [...r, c.id]); retryChange(c.id) }}>{t('offline.retry')}</Button>
                    <Button size="sm" variant="outline" disabled={sending} onClick={() => discardChange(c.id)}>{t('offline.discard')}</Button>
                  </div>
                </li>
              )
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  )
}

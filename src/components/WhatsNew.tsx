import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { News } from '@/help/whatsNew'
import { formatDay, today } from '@/lib/calculations'
import { usePrefs } from '@/lib/prefs'

/** "What's new": what each of these versions brought, newest first. */
export function WhatsNew({ news, onClose }: { news: News[]; onClose: () => void }) {
  const { t, lang } = usePrefs()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('news.title')}</DialogTitle>
          <DialogDescription className="sr-only">{t('app.version').replace('{x}', news[0].version)}</DialogDescription>
        </DialogHeader>
        {news.map((n) => (
          <section key={n.version} className="flex flex-col gap-1.5">
            <h3 className="font-medium">
              {t('app.version').replace('{x}', n.version)}
              <span className="font-normal text-muted-foreground"> · {formatDay(n.date, lang, today())}</span>
            </h3>
            <ul className="flex list-disc flex-col gap-1.5 ps-5">
              {n[lang].map((line) => <li key={line}>{line}</li>)}
            </ul>
          </section>
        ))}
        <DialogFooter>
          <Button onClick={onClose}>{t('news.ok')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

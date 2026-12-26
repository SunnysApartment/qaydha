import { usePrefs } from '@/lib/prefs'
import type { TranslationKey } from '@/i18n/en'

// Stand-in for sections built in later phases.
export default function Placeholder({ title }: { title: TranslationKey }) {
  const { t } = usePrefs()
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">{t(title)}</h1>
      <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        {t('common.comingSoon')}
      </div>
    </div>
  )
}

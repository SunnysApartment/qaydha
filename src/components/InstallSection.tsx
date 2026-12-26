import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useInstall } from '@/lib/pwa'
import { usePrefs } from '@/lib/prefs'

/** iPhone has no install button: Safari's two steps. */
function IosSteps() {
  const { t } = usePrefs()
  return (
    <ol className="list-decimal ps-5 text-sm">
      <li>{t('install.iosStep1')}</li>
      <li>{t('install.iosStep2')}</li>
    </ol>
  )
}

/** Settings: install button (Chrome/Android), the Add to Home Screen steps (iPhone) or the browser menu; says so once installed. */
export function InstallSection() {
  const { t } = usePrefs()
  const { kind, install } = useInstall()
  return (
    <section className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <div>
        <h2 className="text-sm font-medium">{t('install.title')}</h2>
        <p className="text-sm text-muted-foreground">{t(kind === 'installed' ? 'install.installed' : 'install.hint')}</p>
      </div>
      {kind === 'prompt' && <Button className="self-start" onClick={() => void install()}>{t('install.button')}</Button>}
      {kind === 'ios' && <IosSteps />}
      {kind === 'menu' && <p className="text-sm">{t('install.menu')}</p>}
    </section>
  )
}

// Hidden with × on this phone; Settings still offers the install.
const HIDDEN = 'raqib.installHidden'

/** Dashboard: a quick "Install app" until the app is installed or the banner is hidden. */
export function InstallBanner() {
  const { t } = usePrefs()
  const { kind, install } = useInstall()
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN) === '1'
    } catch {
      return false
    }
  })
  const [steps, setSteps] = useState(false)
  if ((kind !== 'prompt' && kind !== 'ios') || hidden) return null
  const hide = () => {
    setHidden(true)
    try {
      localStorage.setItem(HIDDEN, '1')
    } catch { /* blocked storage: hidden until the app reloads */ }
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-primary/50 bg-primary/10 p-3 text-sm">
      <div className="flex items-center gap-2">
        <span className="flex-1">{t('install.banner')}</span>
        <Button size="sm" aria-expanded={kind === 'ios' ? steps : undefined}
          onClick={() => (kind === 'prompt' ? void install() : setSteps(!steps))}>
          {t('install.button')}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={t('install.hide')} onClick={hide}><X /></Button>
      </div>
      {steps && <IosSteps />}
    </div>
  )
}

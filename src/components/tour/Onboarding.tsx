import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { X } from 'lucide-react'
import { Logo } from '@/components/Logo'
import { WhatsNew } from '@/components/WhatsNew'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { NEWS, newer, newsSince } from '@/help/whatsNew'
import { db, run } from '@/lib/data'
import { newTours, resumeAt, tourAt, tourDone, welcomedWith, type Onboarding } from '@/lib/onboarding'
import { usePrefs } from '@/lib/prefs'
import { TOUR_NAMES, TOURS, type Tour, type TourName } from '@/lib/tours'

type Ctx = { state: Onboarding | null; startTour: (id: TourName) => void; showWelcome: () => void; showNews: () => void }
const OnboardingContext = createContext<Ctx>({ state: null, startTour: () => {}, showWelcome: () => {}, showNews: () => {} })
export const useOnboarding = () => useContext(OnboardingContext)

/** The welcome (first sign-in), the guided tours and "new guide" offers, with progress saved to the account. */
export function OnboardingProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [state, setState] = useState<Onboarding | null>(null)
  const [running, setRunning] = useState<{ id: TourName; step: number } | null>(null)
  const [welcome, setWelcome] = useState(false)
  const [allNews, setAllNews] = useState(false)

  useEffect(() => {
    let alive = true
    void run(db().from('settings').select('onboarding').eq('user_id', userId).maybeSingle())
      .then((row) => { if (alive) setState(((row as { onboarding?: Onboarding } | null)?.onboarding) ?? {}) }, () => {})
    return () => { alive = false }
  }, [userId])

  const save = (next: Onboarding) => {
    setState(next)
    // best effort: offline, the progress is just not kept for next time
    void run(db().from('settings').update({ onboarding: next }).eq('user_id', userId)).catch(() => {})
  }
  const startTour = (id: TourName) => {
    setWelcome(false)
    setRunning({ id, step: Math.min(resumeAt(state ?? {}, id), TOURS[id].steps.length - 1) })
  }

  const showWelcomeNow = welcome || (!!state && !state.welcomed && !running)
  // Opened from Settings: every version. After an update: what this account has not seen yet.
  const news = allNews ? NEWS : state?.welcomed && !showWelcomeNow && !running ? newsSince(state.news) : []
  // Someone new starts with today's version, so nothing in it is news to them.
  const welcomed = (o: Onboarding) => ({ ...welcomedWith(o, TOUR_NAMES), news: NEWS[0].version })
  const offer = state && !showWelcomeNow && !running && !news.length ? newTours(state, TOUR_NAMES)[0] as TourName | undefined : undefined

  return (
    <OnboardingContext.Provider value={{ state, startTour, showWelcome: () => setWelcome(true), showNews: () => setAllNews(true) }}>
      {children}
      {showWelcomeNow && state && (
        <Welcome
          onTour={() => { save(welcomed(state)); startTour('menu') }}
          onSkip={() => { save(welcomed(state)); setWelcome(false) }}
        />
      )}
      {news.length > 0 && (
        <WhatsNew news={news} onClose={() => {
          setAllNews(false)
          // never back to an older version: a tab still on yesterday's app may be the one closing it
          if (state && newer(NEWS[0].version, state.news ?? '')) save({ ...state, news: NEWS[0].version })
        }} />
      )}
      {offer && state && (
        <NewGuide id={offer} onShow={() => { save(tourDone(state, offer)); startTour(offer) }} onLater={() => save(tourDone(state, offer))} />
      )}
      {running && state && (
        <TourOverlay
          id={running.id} step={running.step}
          onStep={(step) => { setRunning({ id: running.id, step }); save(tourAt(state, running.id, step)) }}
          onDone={() => { save(tourDone(state, running.id)); setRunning(null) }}
          onExit={() => setRunning(null)}
        />
      )}
    </OnboardingContext.Provider>
  )
}

export function Welcome({ onTour, onSkip }: { onTour: () => void; onSkip: () => void }) {
  const { t } = usePrefs()
  return (
    <Dialog open onOpenChange={(open) => !open && onSkip()}>
      {/* the close button sits on the blue band */}
      <DialogContent className="sm:max-w-md [&>[data-slot=dialog-close]:not(:hover)]:text-white">
        <div className="brand-bar -mx-4 -mt-4 flex justify-center rounded-t-xl bg-brand py-4"><Logo stacked className="scale-75" /></div>
        <DialogHeader>
          <DialogTitle>{t('welcome.title')}</DialogTitle>
          <DialogDescription>{t('welcome.intro')}</DialogDescription>
        </DialogHeader>
        <ul className="flex list-disc flex-col gap-1.5 ps-5 text-sm">
          <li>{t('welcome.money')}</li>
          <li>{t('welcome.life')}</li>
          <li>{t('welcome.work')}</li>
          <li>{t('welcome.plan')}</li>
        </ul>
        <p className="text-xs text-muted-foreground">{t('welcome.later')}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onSkip}>{t('welcome.skip')}</Button>
          <Button onClick={onTour}>{t('welcome.tour')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function NewGuide({ id, onShow, onLater }: { id: TourName; onShow: () => void; onLater: () => void }) {
  const { t } = usePrefs()
  return (
    <div role="status" className="fixed inset-x-4 bottom-20 z-40 mx-auto flex max-w-sm flex-col gap-2 rounded-lg border bg-card p-3 shadow-lg md:bottom-6">
      <p className="text-sm font-medium">{t('whatsNew.title').replace('{x}', t(TOURS[id].name))}</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={onShow}>{t('whatsNew.show')}</Button>
        <Button size="sm" variant="ghost" onClick={onLater}>{t('whatsNew.later')}</Button>
      </div>
    </div>
  )
}

const CARD_WIDTH = 320
const PAD = 6

/** The visible element a step points at ([data-tour="…"]; the phone and computer layouts each have their own). */
const findTarget = (target: string | null) =>
  target ? [...document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)].find((el) => el.getClientRects().length > 0) ?? null : null

export function TourOverlay({ id, step, onStep, onDone, onExit }: {
  id: TourName; step: number; onStep: (step: number) => void; onDone: () => void; onExit: () => void
}) {
  const { t } = usePrefs()
  const navigate = useNavigate()
  const location = useLocation()
  const card = useRef<HTMLDivElement>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const tour: Tour = TOURS[id]
  const current = tour.steps[step]
  const last = step === tour.steps.length - 1

  // The tour's page first.
  useEffect(() => {
    if (tour.path && location.pathname !== tour.path) navigate(tour.path)
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Wait for the step's element (the page may still be loading), bring it into view, and follow it as the page moves.
  useEffect(() => {
    let tries = 0
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const measure = () => setRect(findTarget(current.target)?.getBoundingClientRect() ?? null)
    const wait = setInterval(() => {
      const el = findTarget(current.target)
      if (!el && ++tries < 30) return
      clearInterval(wait)
      el?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
      setTimeout(measure, reduce ? 0 : 350)
    }, 100)
    addEventListener('resize', measure)
    addEventListener('scroll', measure, true)
    card.current?.focus()
    return () => {
      clearInterval(wait)
      removeEventListener('resize', measure)
      removeEventListener('scroll', measure, true)
    }
  }, [id, step, current.target, location.pathname])

  const width = Math.min(CARD_WIDTH, innerWidth - 32)
  const below = rect ? rect.bottom + 220 < innerHeight : true
  const place: CSSProperties = rect
    ? {
        width, left: Math.min(Math.max(rect.left + rect.width / 2 - width / 2, 16), innerWidth - width - 16),
        ...(below ? { top: rect.bottom + PAD + 10 } : { bottom: innerHeight - rect.top + PAD + 10 }),
      }
    : { width, left: (innerWidth - width) / 2, top: innerHeight / 2 - 110 }

  return (
    <div className="fixed inset-0 z-[70]" onKeyDown={(e) => { if (e.key === 'Escape') onExit() }}>
      {/* the page stays visible but can't be clicked while the tour runs */}
      <div className={rect ? 'absolute inset-0' : 'absolute inset-0 bg-black/55'} />
      {rect && (
        <div aria-hidden className="tour-hole pointer-events-none fixed rounded-xl ring-2 ring-primary"
          style={{ top: rect.top - PAD, left: rect.left - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }} />
      )}
      <div key={step} ref={card} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body"
        className="tour-card fixed flex flex-col gap-2 rounded-lg border bg-card p-4 text-card-foreground shadow-xl outline-none" style={place}>
        <div className="flex items-start justify-between gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {t('tour.of').replace('{x}', String(step + 1)).replace('{y}', String(tour.steps.length))}
          </span>
          <Button variant="ghost" size="icon-sm" aria-label={t('tour.close')} onClick={onExit}><X /></Button>
        </div>
        <h2 id="tour-title" className="text-base font-semibold">{t(current.title)}</h2>
        <p id="tour-body" className="text-sm text-muted-foreground">{t(current.body)}</p>
        <div className="mt-1 flex items-center justify-between gap-2">
          <button type="button" className="text-sm text-muted-foreground underline-offset-4 hover:underline" onClick={onDone}>{t('tour.skip')}</button>
          <div className="flex gap-2">
            {step > 0 && <Button variant="outline" size="sm" onClick={() => onStep(step - 1)}>{t('tour.back')}</Button>}
            <Button size="sm" onClick={() => (last ? onDone() : onStep(step + 1))}>{t(last ? 'tour.done' : 'tour.next')}</Button>
          </div>
        </div>
      </div>
    </div>
  )
}

import { useSyncExternalStore } from 'react'
import type { NavigateFunction } from 'react-router'
import type { TranslationKey } from '@/i18n/en'
import { db, takeLoadFailures, waitForIdle } from '@/lib/data'
import { MAX_WAIT_MS, walkPages, type WalkStep } from '@/lib/saveWalk'
import { withTimeout } from '@/lib/timeout'
import { navGroups } from '@/routes'

// "Save for offline": a tiny store the Settings button and the progress overlay share, and the walk that drives it.

type Translate = (key: TranslationKey) => string
type Progress = { running: boolean; step: number; total: number; name: string; result: 'ok' | 'failed' | null }

const idle: Progress = { running: false, step: 0, total: 0, name: '', result: null }
let progress = idle
let cancelRequested = false
const listeners = new Set<() => void>()
const setProgress = (p: Progress) => {
  progress = p
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
export const useSaveAll = () => useSyncExternalStore(subscribe, () => progress)

const subscribeOnline = (l: () => void) => {
  window.addEventListener('online', l)
  window.addEventListener('offline', l)
  return () => {
    window.removeEventListener('online', l)
    window.removeEventListener('offline', l)
  }
}
export const useOnline = () => useSyncExternalStore(subscribeOnline, () => navigator.onLine)

const REPORT_TABS: [string, TranslationKey][] = [
  ['month', 'rep.tabMonth'], ['year', 'rep.tabYear'], ['forecast', 'rep.tabForecast'], ['commitments', 'rep.tabCommitments'],
]
const loadReports = () => import('@/pages/Reports')

/** Every page in the menu except Settings, then the views that sit behind local state, then each client and family member. */
function planSteps(clients: { id: string; name: string }[], family: { id: string; name: string }[], t: Translate): WalkStep[] {
  const pages = navGroups.flatMap((g) => g.items)
    .filter((item) => item.path !== '/settings')
    .map((item): WalkStep => ({ path: item.path, name: t(item.label) }))
  const views: WalkStep[] = [
    { path: '/life/tasks?view=done', name: `${t('nav.tasks')} · ${t('task.done')}` },
    { path: '/life/shopping?view=bought', name: `${t('nav.shopping')} · ${t('shop.bought')}` },
    { path: '/work/freelance?view=closed', name: `${t('nav.freelance')} · ${t('proj.closed')}` },
    { path: '/money/gam3ya?view=ended', name: `${t('nav.gam3ya')} · ${t('gam.ended')}` },
    { path: '/work/clients?view=archived', name: `${t('nav.clients')} · ${t('client.showArchived')}` },
    ...REPORT_TABS.map(([tab, label]): WalkStep => ({ path: `/reports?tab=${tab}`, name: `${t('nav.reports')} · ${t(label)}` })),
  ]
  const onClients = clients.map((c): WalkStep => ({ path: `/work/clients/${c.id}`, name: c.name }))
  const onFamily = family.map((p): WalkStep => ({ path: `/family/${p.id}`, name: p.name }))
  // Reports is a lazy chunk: fetch its code first, so its loads start while the walk waits for them.
  return [...pages, ...views, ...onClients, ...onFamily].map((s) => (s.path.startsWith('/reports') ? { ...s, preload: loadReports } : s))
}

async function saveAll(navigate: NavigateFunction, t: Translate) {
  let result: 'ok' | 'failed' | 'cancelled' = 'failed'
  // replace: the walk must not leave a trail of pages behind the Back button.
  const go = (to: string) => navigate(to, { replace: true })
  try {
    type Named = { data: { id: string; name: string }[] | null; error: { message: string } | null }
    const timedOut = () => ({ data: null, error: { message: 'timed out' } })
    const [clients, family] = await Promise.all([
      withTimeout<Named>(Promise.resolve(db().from('clients').select('id, name')), MAX_WAIT_MS, timedOut),
      withTimeout<Named>(Promise.resolve(db().from('people').select('id, name')), MAX_WAIT_MS, timedOut),
    ])
    const error = clients.error ?? family.error
    if (error) throw new Error(error.message)
    const steps = planSteps(clients.data ?? [], family.data ?? [], t)
    result = await walkPages(steps, {
      navigate: go,
      waitForIdle,
      takeFailures: takeLoadFailures,
      onStep: (i, step) => setProgress({ running: true, step: i + 1, total: steps.length, name: step.name, result: null }),
      cancelled: () => cancelRequested,
    })
  } catch {
    result = 'failed'
  }
  go('/settings')
  setProgress({ ...idle, result: result === 'cancelled' ? null : result })
}

/** Stops the walk before its next page. */
export function cancelSaveAll() {
  cancelRequested = true
}

/** Opens every page so it is saved on this phone. Does nothing while a walk is running. */
export function startSaveAll(navigate: NavigateFunction, t: Translate) {
  if (progress.running) return
  cancelRequested = false
  setProgress({ ...idle, running: true })
  void saveAll(navigate, t)
}

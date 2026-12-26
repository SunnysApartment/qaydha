import { useSyncExternalStore } from 'react'
import { installKind, isIosSafari, type InstallKind } from '@/lib/installKind'

// Page side of the service worker: updates, the install prompt, and "showing saved data" notices.
type InstallPromptEvent = Event & { prompt: () => Promise<void> }

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

let waiting: ServiceWorker | null = null
let reloadWhenControlled = false
let promptEvent: InstallPromptEvent | null = null
let installed = false
let savedAt: string | null = null

// Captured at load: Chrome fires it once, before React mounts.
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault()
  promptEvent = e as InstallPromptEvent
  emit()
})
window.addEventListener('appinstalled', () => {
  promptEvent = null
  installed = true
  emit()
})

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const sw = navigator.serviceWorker
  sw.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.type !== 'saved-data') return
    const at = Date.parse(e.data.savedAt)
    if (Number.isNaN(at) || (savedAt !== null && at >= Date.parse(savedAt))) return
    savedAt = e.data.savedAt
    emit()
  })
  // Reload only for an update the user asked for; clients.claim() on first install also fires this.
  sw.addEventListener('controllerchange', () => { if (reloadWhenControlled) location.reload() })
  sw.register('./sw.js').then((reg) => {
    const ready = (w: ServiceWorker) => { waiting = w; emit() }
    if (reg.waiting && sw.controller) ready(reg.waiting)
    reg.addEventListener('updatefound', () => {
      const next = reg.installing
      next?.addEventListener('statechange', () => { if (next.state === 'installed' && sw.controller) ready(next) })
    })
    // An installed app can stay open for days; look for a new version whenever it comes back.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {})
    })
  }).catch(() => {})
}

export const useUpdateReady = () => useSyncExternalStore(subscribe, () => waiting !== null)

export function applyUpdate(): void {
  if (!waiting) return
  reloadWhenControlled = true
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

const standalone = () =>
  installed || matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

async function install() {
  const e = promptEvent
  if (!e) return
  try {
    await e.prompt()
  } finally {
    promptEvent = null // a prompt can be shown once; Chrome fires a new event if it may ask again
    emit()
  }
}

export function useInstall(): { kind: InstallKind; install: () => Promise<void> } {
  const kind = useSyncExternalStore(subscribe, () =>
    installKind({ standalone: standalone(), ios: isIosSafari(navigator.userAgent, navigator.maxTouchPoints), prompt: promptEvent !== null }))
  return { kind, install }
}

/** The earliest save time of the saved data shown since the last reset, or null. */
export const useSavedAt = () => useSyncExternalStore(subscribe, () => savedAt)

export function resetSavedAt(): void {
  if (savedAt === null) return
  savedAt = null
  emit()
}

/** Deletes the saved data (sign-out, another user). Never throws. */
export async function clearSavedData(): Promise<void> {
  resetSavedAt()
  try {
    if ('caches' in window) await caches.delete('raqib-data')
  } catch { /* nothing to clear */ }
}

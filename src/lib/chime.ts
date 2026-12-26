// The bell's chime: a short two-note sound made in the browser (no sound file), played when something new lands in the
// bell. Relative imports only so `node --test` runs it.

/** Saved on this phone: the bell items already rung for, and "off" when the sound is turned off in Settings. */
export const BELL_HEARD = 'raqib.bellHeard'
export const BELL_SOUND = 'raqib.bellSound'

/** Bell items not rung for yet. With nothing saved (the first time on this phone) none count as new, so the first
 *  open doesn't ring for everything already in the bell. */
export function unheard(keys: string[], heard: string[] | null): string[] {
  if (heard === null) return []
  const old = new Set(heard)
  return keys.filter((k) => !old.has(k))
}

/** What to save as heard: items stay heard after they leave the bell (newest 300), so one that drops out for a
 *  moment, like when a page fails to load, doesn't ring again when it comes back. */
export function heardAfter(keys: string[], heard: string[] | null): string[] {
  return [...new Set([...(heard ?? []), ...keys])].slice(-300)
}

let ctx: AudioContext | null = null

function ring(c: AudioContext) {
  const t0 = c.currentTime
  // E5 then B5, each fading out over about half a second
  ;[659.25, 987.77].forEach((freq, i) => {
    const osc = c.createOscillator()
    const gain = c.createGain()
    const at = t0 + i * 0.13
    osc.type = 'sine'
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(0.18, at + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.55)
    osc.connect(gain).connect(c.destination)
    osc.start(at)
    osc.stop(at + 0.6)
  })
}

/** Plays the chime. Browsers keep a page silent until it is first tapped (or a key pressed), so before that the chime
 *  waits for the first tap. */
export function playChime() {
  const go = () => {
    try {
      ctx ??= new AudioContext()
      const c = ctx
      c.resume().then(() => ring(c)).catch(() => { /* the browser refused: silent */ })
    } catch { /* no Web Audio: silent */ }
  }
  if (navigator.userActivation?.hasBeenActive ?? true) return go()
  const first = () => {
    removeEventListener('pointerdown', first)
    removeEventListener('keydown', first)
    go()
  }
  addEventListener('pointerdown', first)
  addEventListener('keydown', first)
}

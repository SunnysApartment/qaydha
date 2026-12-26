export type InstallKind = 'installed' | 'prompt' | 'ios' | 'menu'

/** Safari on iPhone/iPad (iPadOS reports a Mac with touch). Other iOS browsers can't add to the home screen the same way. */
export function isIosSafari(userAgent: string, maxTouchPoints: number): boolean {
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  return ios && /Safari/.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(userAgent)
}

/** What the Settings install section offers: a button, the iPhone steps, or the browser's own menu; or that it is installed. */
export function installKind(env: { standalone: boolean; ios: boolean; prompt: boolean }): InstallKind {
  if (env.standalone) return 'installed'
  if (env.prompt) return 'prompt'
  return env.ios ? 'ios' : 'menu'
}

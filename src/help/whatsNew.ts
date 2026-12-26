// What each version brought, newest first, in the words of someone using the app. CHANGELOG.md says the same for the repo.
// Relative imports only (no `@/`), so `node --test` can run it.

export type News = { version: string; date: string; en: string[]; ar: string[] }

export const NEWS: News[] = [
  {
    version: '1.1.1',
    date: '2026-12-26',
    en: ['A new look for "Sign out" at the bottom of Settings.'],
    ar: ['شكل جديد لزر «تسجيل الخروج» أسفل الإعدادات.'],
  },
  {
    version: '1.1.0',
    date: '2026-12-26',
    en: [
      'What’s new: after an update, this window tells you what changed. Read it again any time from the bottom of Settings.',
    ],
    ar: [
      'ما الجديد: بعد كل تحديث، تخبرك هذه النافذة بما تغيّر. ويمكنك قراءتها مرة أخرى في أي وقت من أسفل الإعدادات.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-26',
    en: [
      'The first public version, open to everyone.',
      'A new address: qaydha.sunnysapartment.com.',
      'The version number shows at the bottom of Settings and on the sign-in page.',
    ],
    ar: [
      'أول إصدار عام، مفتوح للجميع.',
      'عنوان جديد: qaydha.sunnysapartment.com.',
      'رقم الإصدار يظهر أسفل الإعدادات وفي صفحة تسجيل الدخول.',
    ],
  },
]

export const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0

/** What to show after an update: every version since the one last seen, but only once a new feature (x.y.0) is among
 *  them. Fixes alone wait for the next one. Accounts from before this window last saw 1.0.0. */
export function newsSince(seen = '1.0.0', all: News[] = NEWS): News[] {
  const since = all.filter((n) => newer(n.version, seen))
  return since.some((n) => n.version.endsWith('.0')) ? since : []
}

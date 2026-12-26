// The guided tours (Stage 6): which part of the screen each step points at (its data-tour attribute) and the page it
// opens first. Relative imports only so `node --test` runs it.
import type { TranslationKey } from '../i18n/en.ts'

export type TourStep = { target: string | null; title: TranslationKey; body: TranslationKey }
export type Tour = { name: TranslationKey; path?: string; steps: TourStep[] }

const step = (tour: string, target: string | null, n: number): TourStep =>
  ({ target, title: `tour.${tour}.${n}.title` as TranslationKey, body: `tour.${tour}.${n}.body` as TranslationKey })

export const TOURS = {
  menu: { name: 'tour.menu.name', steps: ['nav', 'add', 'bell', 'account', 'language'].map((t, i) => step('menu', t, i + 1)) },
  dashboard: { name: 'tour.dashboard.name', path: '/', steps: ['totals', 'upcoming', 'side'].map((t, i) => step('dashboard', t, i + 1)) },
  'add-expense': {
    name: 'tour.add-expense.name', path: '/money/expenses',
    steps: ['add-expense', 'month', 'categories'].map((t, i) => step('add-expense', t, i + 1)),
  },
  wallets: { name: 'tour.wallets.name', path: '/money/wallets', steps: ['wallets', 'move-money', 'add-wallet'].map((t, i) => step('wallets', t, i + 1)) },
  loans: { name: 'tour.loans.name', path: '/money/loans', steps: ['add-loan', 'owed-to-me', 'i-owe'].map((t, i) => step('loans', t, i + 1)) },
  settings: {
    name: 'tour.settings.name', path: '/settings',
    steps: ['general', 'appearance', 'money-settings', 'privacy'].map((t, i) => step('settings', t, i + 1)),
  },
  car: { name: 'tour.car.name', path: '/life/car', steps: ['car-switch', 'fill-up', 'fuel-stats', 'fuel-prices'].map((t, i) => step('car', t, i + 1)) },
} satisfies Record<string, Tour>

export type TourName = keyof typeof TOURS
export const TOUR_NAMES = Object.keys(TOURS) as TourName[]

import type { LucideIcon } from 'lucide-react'
import {
  BarChart3, Calendar, CalendarClock, CarFront, CircleHelp, Contact, FileText, HandCoins, Handshake, LayoutDashboard, ListChecks, PiggyBank, Pill,
  Repeat, Settings, ShoppingCart, TrendingDown, TrendingUp, UserRound, Users, WalletCards,
} from 'lucide-react'
import type { TranslationKey } from '@/i18n/en'

export type NavItem = { path: string; label: TranslationKey; icon: LucideIcon }
// `family` marks the group whose links are the people in the family (loaded from the database, not this table).
export type NavGroup = { label?: TranslationKey; items: NavItem[]; family?: boolean }

// Single source for sidebar, mobile "More" sheet, and the router.
export const navGroups: NavGroup[] = [
  { items: [{ path: '/', label: 'nav.dashboard', icon: LayoutDashboard }] },
  {
    label: 'nav.money',
    items: [
      { path: '/money/expenses', label: 'nav.expenses', icon: TrendingDown },
      { path: '/money/income', label: 'nav.income', icon: TrendingUp },
      { path: '/money/recurring', label: 'nav.recurring', icon: Repeat },
      { path: '/money/gam3ya', label: 'nav.gam3ya', icon: Users },
      { path: '/money/installments', label: 'nav.installments', icon: CalendarClock },
      { path: '/money/wallets', label: 'nav.wallets', icon: WalletCards },
      { path: '/money/loans', label: 'nav.loans', icon: HandCoins },
      { path: '/money/piggy', label: 'nav.piggy', icon: PiggyBank },
    ],
  },
  {
    label: 'nav.life',
    items: [
      { path: '/life/tasks', label: 'nav.tasks', icon: ListChecks },
      { path: '/life/shopping', label: 'nav.shopping', icon: ShoppingCart },
      { path: '/life/pharmacy', label: 'nav.pharmacy', icon: Pill },
      { path: '/life/notes', label: 'nav.notes', icon: FileText },
      { path: '/life/car', label: 'nav.car', icon: CarFront },
    ],
  },
  {
    label: 'nav.work',
    items: [
      { path: '/work/clients', label: 'nav.clients', icon: Contact },
      { path: '/work/freelance', label: 'nav.freelance', icon: Handshake },
    ],
  },
  { label: 'nav.family', items: [], family: true },
  {
    items: [
      { path: '/calendar', label: 'nav.calendar', icon: Calendar },
      { path: '/reports', label: 'nav.reports', icon: BarChart3 },
      { path: '/help', label: 'nav.help', icon: CircleHelp },
      { path: '/profile', label: 'nav.profile', icon: UserRound },
      { path: '/settings', label: 'nav.settings', icon: Settings },
    ],
  },
]

export const addItems: { label: TranslationKey; path: string }[] = [
  { label: 'add.expense', path: '/money/expenses?new=1' },
  { label: 'add.fillUp', path: '/life/car?fill=1' },
  { label: 'add.income', path: '/money/income?new=1' },
  { label: 'add.subscription', path: '/money/recurring?new=1&kind=personal' },
  { label: 'add.workTool', path: '/money/recurring?new=1&kind=work' },
  { label: 'add.client', path: '/work/clients?new=1' },
  { label: 'add.project', path: '/work/freelance?new=1' },
  { label: 'add.task', path: '/life/tasks?new=1' },
  { label: 'add.shopping', path: '/life/shopping?new=1' },
  { label: 'add.pharmacy', path: '/life/pharmacy?new=1' },
  { label: 'add.note', path: '/life/notes?new=1' },
  { label: 'add.gam3ya', path: '/money/gam3ya?new=1' },
  { label: 'add.installment', path: '/money/installments?new=1' },
  { label: 'add.loan', path: '/money/loans?new=1' },
  { label: 'add.goal', path: '/money/piggy?new=1' },
]

/** Pages the app can open on (Settings → first page). */
export const OPENABLE = navGroups.flatMap((g) => g.items.map((i) => i.path))

import { lazy, useEffect, type ComponentType, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router'
import { ErrorBox, Loading } from '@/components/common'
import { AppLayout } from '@/components/layout/AppLayout'
import { PrefsSync } from '@/components/PrefsSync'
import { AppLock } from '@/components/account/AppLock'
import { OnboardingProvider } from '@/components/tour/Onboarding'
import { AuthProvider, useAuth } from '@/lib/auth'
import { withFallback } from '@/lib/lazy'
import { PrefsProvider, usePrefs } from '@/lib/prefs'
import { sweepStrayReceipts } from '@/lib/receiptFiles'
import { startSync } from '@/lib/sync'
import Dashboard from '@/pages/Dashboard'
import Login, { SetPassword } from '@/pages/Login'
import { navGroups } from '@/routes'

// Every page but the Dashboard (the first screen) loads when it is first opened, so the app starts on a smaller file;
// the service worker keeps them all, so this still works offline. If a file can't be fetched, offer a reload.
const page = <P extends object>(load: () => Promise<{ default: ComponentType<P> }>) =>
  lazy(withFallback(load, PageLoadFailed as ComponentType<P>))
const ReportsPage = page(() => import('@/pages/Reports'))
const ClientDetail = page(() => import('@/pages/ClientDetail'))
const Clients = page(() => import('@/pages/Clients'))
const Person = page(() => import('@/pages/Person'))
const CalendarPage = page(() => import('@/pages/Calendar'))
const CarPage = page(() => import('@/pages/Car'))
const Gam3yaPage = page(() => import('@/pages/Gam3ya'))
const InstallmentsPage = page(() => import('@/pages/Installments'))
const Loans = page(() => import('@/pages/Loans'))
const Notes = page(() => import('@/pages/Notes'))
const Pharmacy = page(() => import('@/pages/Pharmacy'))
const Piggy = page(() => import('@/pages/Piggy'))
const Placeholder = page(() => import('@/pages/Placeholder'))
const Projects = page(() => import('@/pages/Projects'))
const ProfilePage = page(() => import('@/pages/Profile'))
const HelpPage = page(() => import('@/pages/Help'))
const Recurring = page(() => import('@/pages/Recurring'))
const Settings = page(() => import('@/pages/Settings'))
const Shopping = page(() => import('@/pages/Shopping'))
const Tasks = page(() => import('@/pages/Tasks'))
const Transactions = page(() => import('@/pages/Transactions'))
const WalletDetail = page(() => import('@/pages/WalletDetail'))
const Wallets = page(() => import('@/pages/Wallets'))

function PageLoadFailed() {
  const { t } = usePrefs()
  return <ErrorBox message={t('common.loadFailed')} onRetry={() => location.reload()} />
}

const built: Record<string, ReactNode> = {
  '/': <Dashboard />,
  '/calendar': <CalendarPage />,
  '/money/expenses': <Transactions key="expense" type="expense" />,
  '/money/income': <Transactions key="income" type="income" />,
  '/money/loans': <Loans />,
  '/money/piggy': <Piggy />,
  '/money/recurring': <Recurring key="all" title="nav.recurring" />,
  '/money/gam3ya': <Gam3yaPage />,
  '/money/installments': <InstallmentsPage />,
  '/money/wallets': <Wallets />,
  '/life/tasks': <Tasks />,
  '/life/shopping': <Shopping />,
  '/life/pharmacy': <Pharmacy />,
  '/life/notes': <Notes />,
  '/life/car': <CarPage />,
  '/work/clients': <Clients />,
  '/work/freelance': <Projects key="freelance" type="freelance" />,
  '/help': <HelpPage />,
  '/profile': <ProfilePage />,
  '/settings': <Settings />,
  '/reports': <ReportsPage />,
}

function Gate() {
  const { session, loading, recovery } = useAuth()
  const userId = session?.user.id
  useEffect(() => {
    if (!userId) return
    const later = setTimeout(() => void sweepStrayReceipts(userId), 10_000) // after the first screen has loaded
    return () => clearTimeout(later)
  }, [userId])
  if (loading) return <div className="mx-auto w-full max-w-6xl p-4 md:p-6"><Loading /></div>
  if (!session) return <Login />
  if (recovery) return <SetPassword />
  return (
    <>
    <PrefsSync userId={session.user.id} />
    <AppLock key={session.user.id} userId={session.user.id}>
    <OnboardingProvider key={session.user.id} userId={session.user.id}>
    <Routes>
      <Route element={<AppLayout />}>
        {navGroups.flatMap((g) => g.items).map((item) => (
          <Route key={item.path} path={item.path} element={built[item.path] ?? <Placeholder title={item.label} />} />
        ))}
        <Route path="/work/clients/:id" element={<ClientDetail />} />
        <Route path="/money/wallets/:id" element={<WalletDetail />} />
        <Route path="/life/car/:id" element={<CarPage />} />
        <Route path="/family/:id" element={<Person />} />
        {/* Removed menu pages: old links (and bookmarks) land on their new home. */}
        <Route path="/work/salla" element={<Navigate to="/work/freelance" replace />} />
        <Route path="/work/tools" element={<Navigate to="/money/recurring?kind=work" replace />} />
        <Route path="/work/subscriptions" element={<Navigate to="/money/recurring?kind=personal" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
    </OnboardingProvider>
    </AppLock>
    </>
  )
}

export default function App() {
  useEffect(() => startSync(), [])
  return (
    <PrefsProvider>
      <AuthProvider>
        {/* Hash routing: GitHub Pages serves index.html only, so refresh on /#/x always works. */}
        <HashRouter>
          <Gate />
        </HashRouter>
      </AuthProvider>
    </PrefsProvider>
  )
}

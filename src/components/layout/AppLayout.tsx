import { Suspense, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { Calendar, Home, Languages, Menu, Moon, Plus, Sun, Wallet } from 'lucide-react'
import { AccountMenu } from '@/components/account/AccountMenu'
import { PinReminder } from '@/components/account/AppLock'
import { DemoBanner } from '@/components/account/DemoBanner'
import { AttentionBell } from '@/components/layout/AttentionBell'
import { Loading } from '@/components/common'
import { OfflineBar } from '@/components/layout/OfflineBar'
import { SaveProgress } from '@/components/layout/SaveProgress'
import { UpdateBar } from '@/components/layout/UpdateBar'
import { Logo } from '@/components/Logo'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { usePeople } from '@/lib/people'
import { usePrefs } from '@/lib/prefs'
import { useSaveAll } from '@/lib/saveOffline'
import { cn } from '@/lib/utils'
import { addItems, navGroups, OPENABLE } from '@/routes'
import type { Person } from '@/types'

const navItemClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted',
    isActive ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground',
  )

/** The Family group: Home, then one link per person, or "Add family" → Settings while there is nobody yet. Nothing until the list has loaded once. */
function FamilyLinks({ people, onNavigate }: { people: Person[] | null; onNavigate?: () => void }) {
  const { t } = usePrefs()
  if (people === null) return null
  return (
    <>
      {people.map((p) => (
        <NavLink key={p.id} to={`/family/${p.id}`} onClick={onNavigate} className={navItemClass}>
          <span aria-hidden>{p.emoji}</span>
          {p.name}
        </NavLink>
      ))}
      {!people.some((p) => !p.is_home) && (
        <NavLink to="/settings" onClick={onNavigate} className={navItemClass}><Plus className="size-4" />{t('family.addFamily')}</NavLink>
      )}
    </>
  )
}

// Set after the first page is chosen, so later visits to the Dashboard stay there.
let landed = false
function NavList({ people, onNavigate }: { people: Person[] | null; onNavigate?: () => void }) {
  const { t } = usePrefs()
  return (
    <nav className="flex flex-col gap-4">
      {/* The Family group waits for its list, so its heading never shows with nothing under it. */}
      {navGroups.filter((g) => !(g.family && people === null)).map((group, i) => (
        <div key={i} className="flex flex-col gap-0.5">
          {group.label && (
            <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{t(group.label)}</div>
          )}
          {group.family ? <FamilyLinks people={people} onNavigate={onNavigate} /> : group.items.map(({ path, label, icon: Icon }) => (
            <NavLink
              key={path}
              to={path}
              end={path === '/'}
              onClick={onNavigate}
              className={navItemClass}
            >
              <Icon className="size-4" />
              {t(label)}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  )
}

function AddMenu({ className }: { className?: string }) {
  const { t } = usePrefs()
  const navigate = useNavigate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-tour="add" size="icon-lg" className={cn('rounded-full', className)} aria-label={t('nav.add')}>
          <Plus />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-44">
        {addItems.map((item) => (
          <DropdownMenuItem key={item.label} onSelect={() => navigate(item.path)}>
            {t(item.label)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AppLayout() {
  const { t, lang, setLang, dark, setTheme, landing } = usePrefs()
  const location = useLocation()
  const navigate = useNavigate()
  // Opened on the Dashboard: go to the chosen first page instead, once per opening of the app.
  useEffect(() => {
    if (landed) return
    landed = true
    if (location.pathname === '/' && landing !== '/' && OPENABLE.includes(landing)) navigate(landing, { replace: true })
  }, [landing, location.pathname, navigate])
  const [moreOpen, setMoreOpen] = useState(false)
  const family = usePeople()
  // null until the list has loaded once: the menu stays quiet rather than say "Add family" while it loads.
  const people = family.data ? family.people : null

  // While "Save for offline" walks the pages, everything behind its screen is inert: no clicks, taps or keyboard focus.
  const saving = useSaveAll().running
  const bottomLink = ({ isActive }: { isActive: boolean }) =>
    cn('flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px]', isActive ? 'text-foreground' : 'text-muted-foreground')

  return (
    <div className="flex min-h-dvh">
      <aside data-tour="nav" inert={saving} className="brand-bar sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-6 overflow-y-auto border-e bg-sidebar text-foreground p-3 md:flex">
        <Link to="/" className="px-1"><Logo className="h-11" /></Link>
        <NavList people={people} />
      </aside>

      <div inert={saving} className="flex min-w-0 flex-1 flex-col">
        <header className="brand-bar sticky top-0 z-10 flex h-14 items-center justify-between border-b bg-background px-3 text-foreground">
          <Link to="/" className="md:invisible"><Logo className="h-11" /></Link>
          <div className="flex items-center gap-1">
            <Button data-tour="language" variant="ghost" size="sm" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}>
              <Languages />
              {t('toggle.language')}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('toggle.theme')}
              onClick={() => setTheme(dark ? 'light' : 'dark')}
            >
              {dark ? <Sun /> : <Moon />}
            </Button>
            <AttentionBell />
            <AccountMenu />
          </div>
        </header>

        <main className="flex-1 p-4 pb-24 md:p-6">
          {/* centred, at most 72rem wide: on a big screen a row's name and amount stay close enough to read together */}
          <div className="mx-auto w-full max-w-6xl">
            <UpdateBar />
            <OfflineBar />
            <DemoBanner />
            <PinReminder />
            <Suspense fallback={<Loading />}><Outlet /></Suspense>
          </div>
        </main>
      </div>

      <SaveProgress />

      {/* Desktop add button */}
      <div inert={saving}><AddMenu className="fixed end-6 bottom-6 hidden shadow-md md:inline-flex" /></div>

      {/* Mobile bottom navigation */}
      <nav data-tour="nav" inert={saving} className="fixed inset-x-0 bottom-0 z-10 flex items-center border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden">
        <NavLink to="/" end className={bottomLink}><Home className="size-5" />{t('nav.home')}</NavLink>
        <NavLink to="/calendar" className={bottomLink}><Calendar className="size-5" />{t('nav.calendar')}</NavLink>
        <div className="flex flex-1 justify-center"><AddMenu /></div>
        <NavLink to="/money/expenses" className={bottomLink}><Wallet className="size-5" />{t('nav.money')}</NavLink>
        <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
          <SheetTrigger className="flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground">
            <Menu className="size-5" />{t('nav.more')}
          </SheetTrigger>
          <SheetContent side="bottom" className="max-h-[80dvh] overflow-y-auto p-4">
            <SheetHeader className="p-0"><SheetTitle>{t('app.name')}</SheetTitle></SheetHeader>
            <NavList people={people} onNavigate={() => setMoreOpen(false)} />
          </SheetContent>
        </Sheet>
      </nav>
    </div>
  )
}

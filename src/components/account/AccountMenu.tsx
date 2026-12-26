import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { LogOut, UserPlus, UserRound } from 'lucide-react'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { countText } from '@/i18n/count'
import { addAccount, savedAccounts, signOut, signOutAll, switchAccount, useAuth } from '@/lib/auth'
import type { SavedAccount } from '@/lib/accounts'
import { usePrefs } from '@/lib/prefs'
import { avatarUrl, initialsOf, useProfile } from '@/lib/profile'
import { useOutbox } from '@/lib/sync'
import { cn } from '@/lib/utils'

/** The account's picture, or its initials when it has none. */
export function Avatar({ path, name, email, className }: { path: string | null; name: string | null; email: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    setUrl(null)
    if (path) void avatarUrl(path).then((u) => alive && setUrl(u))
    return () => { alive = false }
  }, [path])
  return (
    <span aria-hidden className={cn('flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-xs font-semibold text-primary-foreground', className)}>
      {url ? <img src={url} alt="" className="size-full object-cover" /> : initialsOf(name, email)}
    </span>
  )
}

/** Who is signed in, in the top bar: their profile, the other accounts on this phone, add one, sign out. */
export function AccountMenu() {
  const { t, lang } = usePrefs()
  const { session } = useAuth()
  const profile = useProfile()
  const unsent = useOutbox().length
  const navigate = useNavigate()
  const [others, setOthers] = useState<SavedAccount[]>(savedAccounts)
  if (!session) return null

  const email = session.user.email ?? ''
  const name = profile.data?.full_name ?? null
  // Switching clears this phone's saved data, as signing out does: never with changes still waiting to be sent.
  const blocked = () => {
    if (unsent === 0) return false
    alert(t('accounts.unsent'))
    return true
  }
  const toAccount = async (a: SavedAccount) => {
    if (blocked()) return
    const problem = await switchAccount(a, name)
    if (problem) alert('key' in problem ? t(problem.key) : problem.text)
    else navigate('/')
  }
  const out = () => {
    if (unsent > 0 && !confirm(countText(t('auth.unsent'), unsent, lang))) return
    void signOut()
  }

  return (
    <DropdownMenu onOpenChange={(open) => open && setOthers(savedAccounts())}>
      <DropdownMenuTrigger asChild>
        <button data-tour="account" type="button" aria-label={`${t('accounts.menu')}: ${name ?? email}`} className="rounded-full">
          <Avatar path={profile.data?.avatar_path ?? null} name={name} email={email} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex items-center gap-2 font-normal">
          <Avatar path={profile.data?.avatar_path ?? null} name={name} email={email} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{name ?? email}</span>
            {name && <span className="block truncate text-xs text-muted-foreground" dir="ltr">{email}</span>}
          </span>
        </DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => navigate('/profile')}><UserRound />{t('nav.profile')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        {others.length > 0 && <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{t('accounts.other')}</DropdownMenuLabel>}
        {others.map((a) => (
          <DropdownMenuItem key={a.id} onSelect={() => void toAccount(a)}>
            <Avatar path={null} name={a.name} email={a.email} className="size-6 text-[10px]" />
            <span className="truncate">{a.name ?? a.email}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => { if (!blocked()) void addAccount(name) }}><UserPlus />{t('accounts.add')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={out}><LogOut className="rtl:-scale-x-100" />{t('auth.signOut')}</DropdownMenuItem>
        {others.length > 0 && <DropdownMenuItem onSelect={() => { if (!blocked()) void signOutAll() }}>{t('accounts.signOutAll')}</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

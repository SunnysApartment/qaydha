import { Banknote, CreditCard, Landmark, PiggyBank, Smartphone, type LucideIcon } from 'lucide-react'
import type { WalletKind } from '@/types'

const ICONS: Record<WalletKind, LucideIcon> = { bank: Landmark, wallet: Smartphone, card: CreditCard, cash: Banknote, piggy: PiggyBank }

export function WalletIcon({ kind, className }: { kind: WalletKind; className?: string }) {
  const Icon = ICONS[kind]
  return <Icon className={className ?? 'size-4'} aria-hidden />
}

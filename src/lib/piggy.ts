// Piggy bank goals: wallets of kind 'piggy' with a target. Relative imports only so `node --test` runs it directly.
import type { Wallet } from '../types.ts'

/** How full a goal is, in whole percent (at most 100); reached once the saved money meets the target. */
export function goalProgress(saved: number, target: number | null): { pct: number; reached: boolean } {
  if (!target || target <= 0) return { pct: 0, reached: false }
  return { pct: Math.min(100, Math.max(0, Math.floor((saved / target) * 100))), reached: saved >= target }
}

/**
 * About how much to put in each month to reach the target by its date: what is left over the calendar months from this
 * month to the target's month (both counted), rounded up. Null with no date, once reached, or after the date.
 */
export function monthlyToSave(opts: { saved: number; target: number; targetDate: string | null; today: string }): number | null {
  const { saved, target, targetDate, today } = opts
  if (!targetDate || saved >= target || targetDate < today) return null
  const months = (Number(targetDate.slice(0, 4)) - Number(today.slice(0, 4))) * 12
    + Number(targetDate.slice(5, 7)) - Number(today.slice(5, 7)) + 1
  return Math.ceil((target - saved) / months)
}

/** The money set aside in piggy goals (Done ones too: they still hold whatever is left in them). */
export function setAside(wallets: Wallet[], byWallet: Record<string, number>): number {
  return wallets.reduce((sum, w) => (w.kind === 'piggy' ? sum + (byWallet[w.id] ?? 0) : sum), 0)
}

/** The wallets money can come from for a goal: live ones that are not goals themselves. */
export const spendableWallets = (wallets: Wallet[]) => wallets.filter((w) => w.kind !== 'piggy' && !w.archived)

/** What stops a goal being marked done: money still in it (take it out) or a goal below zero (put the missing part in). */
export function doneProblem(balance: number): { action: 'takeOut' | 'putIn'; amount: number } | null {
  if (Math.abs(balance) < 0.005) return null
  return balance > 0 ? { action: 'takeOut', amount: balance } : { action: 'putIn', amount: -balance }
}

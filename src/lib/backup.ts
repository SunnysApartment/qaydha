// Backup file and payments spreadsheet. Pure: type-only imports plus walletRules, so `node --test` runs it directly.
import type { TranslationKey } from '../i18n/en.ts'
import type { Transaction } from '../types.ts'
import { shownDescription } from './walletRules.ts'

/** Every table with the user's rows (RLS limits each to them); settings is one row, read on its own. */
export const BACKUP_TABLES = [
  'wallets', 'categories', 'exchange_rates', 'transactions', 'transfers', 'loans', 'loan_payments', 'installments', 'attachments', 'recurring_items', 'gam3ya',
  'clients', 'projects', 'tasks', 'shopping_items', 'pharmacy_items', 'notes', 'people', 'profiles',
  'cars', 'fill_ups', 'fuel_prices', 'car_costs',
] as const

export type BackupTable = (typeof BACKUP_TABLES)[number]

/** The key column a table's rows are read in order of: its primary key (the profile is keyed by its user). */
export const backupKey = (table: BackupTable) => (table === 'profiles' ? 'user_id' : 'id')

export function backupJson(settings: unknown, tables: Record<string, unknown[]>, exportedAt: string): string {
  return JSON.stringify({ app: 'Raqib', version: 1, exported_at: exportedAt, settings, ...tables }, null, 2)
}

/** One spreadsheet cell. Text starting with = + - @ gets a ' so Excel shows it instead of running it as a formula. */
export function csvCell(value: string | null): string {
  let v = value ?? ''
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`
  return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v
}

type Named = { id: string; name: string }

/** Income and expenses, oldest first, with names instead of ids. Starts with a BOM so Excel reads Arabic as UTF-8. */
export function paymentsCsv(rows: Transaction[], ctx: { categories: Named[]; wallets: Named[]; people: Named[]; t: (k: TranslationKey) => string }) {
  const { t } = ctx
  const name = (list: Named[], id: string | null) => list.find((x) => x.id === id)?.name ?? null
  const header: TranslationKey[] = [
    'common.date', 'backup.type', 'common.description', 'common.category', 'common.amount', 'common.currency',
    'common.status', 'backup.wallet', 'family.for', 'tx.paymentMethod', 'common.notes',
  ]
  const lines = [...rows].sort((a, b) => a.date.localeCompare(b.date)).map((r) => [
    r.date,
    t(r.type === 'income' ? 'backup.income' : 'backup.expense'),
    shownDescription(r, t('wallet.feeWord')),
    name(ctx.categories, r.category_id),
    Number(r.amount).toFixed(2),
    r.currency,
    t(`status.${r.status}`),
    name(ctx.wallets, r.wallet_id),
    name(ctx.people, r.person_id),
    r.payment_method,
    r.notes,
  ])
  return '﻿' + [header.map(t), ...lines].map((cells) => cells.map(csvCell).join(',')).join('\r\n')
}

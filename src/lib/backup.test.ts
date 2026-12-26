import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { BACKUP_TABLES, backupJson, backupKey, csvCell, paymentsCsv } from './backup.ts'
import { en } from '../i18n/en.ts'
import type { TranslationKey } from '../i18n/en.ts'
import type { Transaction } from '../types.ts'

const t = (k: TranslationKey) => en[k]

const tx = (over: Partial<Transaction>): Transaction => ({
  id: 'x', type: 'expense', amount: 10, currency: 'EGP', category_id: null, date: '2026-10-01', description: null,
  payment_method: null, source_type: 'manual', source_id: null, status: 'completed', notes: null, wallet_id: null, person_id: null,
  ...over,
})

test('csvCell: plain text stays as it is, empty values are blank', () => {
  assert.equal(csvCell('Groceries'), 'Groceries')
  assert.equal(csvCell('بقالة'), 'بقالة')
  assert.equal(csvCell(null), '')
  assert.equal(csvCell(''), '')
})

test('csvCell: commas, quotes and line breaks are quoted so the columns stay in place', () => {
  assert.equal(csvCell('Rent, October'), '"Rent, October"')
  assert.equal(csvCell('The "big" shop'), '"The ""big"" shop"')
  assert.equal(csvCell('line one\nline two'), '"line one\nline two"')
})

test('csvCell: text Excel would run as a formula is kept as text', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"')
  assert.equal(csvCell('+20 extra'), "'+20 extra")
  assert.equal(csvCell('-50 refund'), "'-50 refund")
  assert.equal(csvCell('@home'), "'@home")
})

test('paymentsCsv: Excel-ready (BOM, CRLF), oldest first, names instead of ids', () => {
  const csv = paymentsCsv([
    tx({ id: 'b', type: 'income', amount: 5000, date: '2026-10-20', description: 'Salary', status: 'planned', wallet_id: 'w1' }),
    tx({ id: 'a', amount: 120.5, date: '2026-10-02', description: 'Dress, red', category_id: 'c1', person_id: 'p1', payment_method: 'Card', notes: 'gift' }),
  ], {
    categories: [{ id: 'c1', name: 'Clothes' }],
    wallets: [{ id: 'w1', name: 'CIB' }],
    people: [{ id: 'p1', name: 'Layla' }],
    t,
  })
  assert.ok(csv.startsWith('﻿'), 'BOM so Excel reads Arabic correctly')
  assert.deepEqual(csv.slice(1).split('\r\n'), [
    'Date,Type,Description,Category,Amount,Currency,Status,Wallet,For,Payment method,Notes',
    '2026-10-02,Expense,"Dress, red",Clothes,120.50,EGP,Completed,,Layla,Card,gift',
    '2026-10-20,Income,Salary,,5000.00,EGP,Planned,CIB,,,',
  ])
})

test('paymentsCsv: a fee row shows the fee word in the chosen language', () => {
  const ar = (k: TranslationKey) => (k === 'wallet.feeWord' ? 'رسوم' : en[k])
  const csv = paymentsCsv([tx({ source_type: 'fee', description: 'Fee: Rent' })], { categories: [], wallets: [], people: [], t: ar })
  assert.match(csv.split('\r\n')[1], /,رسوم: Rent,/)
})

test('backupJson: one file with when, the settings and every list', () => {
  const tables = Object.fromEntries(BACKUP_TABLES.map((n) => [n, [{ id: n }]]))
  const out = JSON.parse(backupJson({ base_currency: 'EGP' }, tables, '2026-10-26T10:00:00.000Z'))
  assert.equal(out.app, 'Raqib')
  assert.equal(out.version, 1)
  assert.equal(out.exported_at, '2026-10-26T10:00:00.000Z')
  assert.deepEqual(out.settings, { base_currency: 'EGP' })
  for (const n of BACKUP_TABLES) assert.deepEqual(out[n], [{ id: n }], n)
})

test('BACKUP_TABLES: every table the migrations create is in the backup (settings is read on its own; the live rates and official fuel prices are shared, not the user\'s)', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url)
  const sql = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n')
  const created = [...sql.matchAll(/create table (?:if not exists )?public\.(\w+)/g)].map((m) => m[1])
  assert.deepEqual([...new Set(created)].sort(), [...BACKUP_TABLES, 'settings', 'fx_rates', 'official_fuel_prices'].sort())
})

test('backupKey: each backup table is read in order of its own key column (the profile has no id: it is keyed by its user)', () => {
  const dir = new URL('../../supabase/migrations/', import.meta.url)
  const sql = readdirSync(dir).map((f) => readFileSync(new URL(f, dir), 'utf8')).join('\n')
  for (const n of BACKUP_TABLES) {
    const first = sql.match(new RegExp(`create table (?:if not exists )?public\\.${n} \\(\\s*(\\w+)[^,]*primary key`))
    assert.equal(first?.[1], backupKey(n), n)
  }
})

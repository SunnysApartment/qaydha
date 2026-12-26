import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allowedStatus, checkReceipt, receiptCounts, receiptPath, receiptType, removeFileAfter, statusChoices, takesReceipts, typedFile, uploadAll } from './receipts.ts'

const MB = 1024 * 1024

test('checkReceipt: the common photo types and PDFs up to 10 MB are allowed', () => {
  assert.equal(checkReceipt({ type: 'image/jpeg', size: 2 * MB }), null)
  assert.equal(checkReceipt({ type: 'image/png', size: 500 }), null)
  assert.equal(checkReceipt({ type: 'image/heic', size: 3 * MB }), null)
  assert.equal(checkReceipt({ type: 'application/pdf', size: 10 * MB }), null)
  assert.equal(checkReceipt({ type: 'image/jpeg', size: 10 * MB }), null)
  for (const type of ['image/webp', 'image/gif', 'image/heif']) assert.equal(checkReceipt({ type, size: 100 }), null, type)
})

test('checkReceipt: a photo type the storage doesn\'t take (BMP, TIFF, AVIF) is wrong, not a failed upload later', () => {
  for (const type of ['image/bmp', 'image/tiff', 'image/avif']) assert.equal(checkReceipt({ type, size: 100 }), 'wrongType', type)
})

test('checkReceipt: over 10 MB (10485760 bytes) is too big, even for a PDF', () => {
  assert.equal(checkReceipt({ type: 'image/jpeg', size: 10 * MB + 1 }), 'tooBig')
  assert.equal(checkReceipt({ type: 'application/pdf', size: 11 * MB }), 'tooBig')
})

test('checkReceipt: other types are wrong, and the type is checked before the size', () => {
  assert.equal(checkReceipt({ type: 'text/plain', size: 100 }), 'wrongType')
  assert.equal(checkReceipt({ type: 'application/zip', size: 100 }), 'wrongType')
  assert.equal(checkReceipt({ type: 'image/svg+xml', size: 100 }), 'wrongType')
  assert.equal(checkReceipt({ type: '', size: 100 }), 'wrongType')
  assert.equal(checkReceipt({ type: 'text/plain', size: 20 * MB }), 'wrongType')
})

test('receiptPath: {userId}/{transactionId}/{random}-{name}', () => {
  assert.equal(receiptPath('u1', 't1', 'Invoice May.pdf', 'r1'), 'u1/t1/r1-Invoice_May.pdf')
})

test('receiptPath: only Latin letters, digits, dots, dashes and underscores stay — Storage refuses other characters in a path', () => {
  assert.equal(receiptPath('u1', 't1', 'فاتورة-2026_1.jpg', 'r1'), 'u1/t1/r1-______-2026_1.jpg')
  assert.equal(receiptPath('u1', 't1', 'Café ٢٠٢٦.pdf', 'r1'), 'u1/t1/r1-Caf______.pdf')
  assert.match(receiptPath('u1', 't1', 'إيصال شهر مايو.png', 'r1'), /^[A-Za-z0-9._/-]+$/)
})

test('receiptPath: spaces and brackets become underscores', () => {
  assert.equal(receiptPath('u1', 't1', 'Scan 2026 (1).jpg', 'r1'), 'u1/t1/r1-Scan_2026__1_.jpg')
})

test('receiptPath: slashes and ".." can never add or change folders', () => {
  const path = receiptPath('u1', 't1', '../../other/x.pdf', 'r1')
  assert.equal(path, 'u1/t1/r1-____other_x.pdf')
  assert.equal(path.split('/').length, 3)
  assert.equal(receiptPath('u1', 't1', '..', 'r1'), 'u1/t1/r1-_')
  assert.equal(receiptPath('u1', 't1', 'a..b.pdf', 'r1'), 'u1/t1/r1-a_b.pdf')
})

test('receiptPath: a very long name is cut to 100 characters', () => {
  const name = 'ف'.repeat(150) + '.pdf'
  assert.equal(receiptPath('u1', 't1', name, 'r1'), `u1/t1/r1-${'_'.repeat(100)}`)
})

test('takesReceipts: planned or pending project and gam3ya instalments are rebuilt by the database, so they take none', () => {
  assert.equal(takesReceipts({ source_type: 'salla', status: 'planned' }), false)
  assert.equal(takesReceipts({ source_type: 'freelance', status: 'pending' }), false)
  assert.equal(takesReceipts({ source_type: 'gam3ya', status: 'planned' }), false)
  assert.equal(takesReceipts({ source_type: 'salla', status: 'completed' }), true)
  assert.equal(takesReceipts({ source_type: 'gam3ya', status: 'completed' }), true)
  assert.equal(takesReceipts({ source_type: 'manual', status: 'planned' }), true)
  assert.equal(takesReceipts({ source_type: 'recurring', status: 'pending' }), true)
})

test('receiptCounts: receipts per transaction id', () => {
  const counts = receiptCounts([{ transaction_id: 't1' }, { transaction_id: 't2' }, { transaction_id: 't1' }])
  assert.equal(counts.get('t1'), 2)
  assert.equal(counts.get('t2'), 1)
  assert.equal(counts.get('t3'), undefined)
})

test('uploadAll: tries every file and names each one that failed, with why', async () => {
  const tried: string[] = []
  const add = async (f: { name: string }) => {
    tried.push(f.name)
    if (f.name !== 'b.jpg') throw new Error(f.name === 'a.pdf' ? 'timed out' : 'too big')
  }
  const failed = await uploadAll([{ name: 'a.pdf' }, { name: 'b.jpg' }, { name: 'c.png' }], add)
  assert.deepEqual(tried, ['a.pdf', 'b.jpg', 'c.png'])
  assert.equal(failed, 'a.pdf (timed out), c.png (too big)')
  assert.equal(await uploadAll([{ name: 'b.jpg' }], add), null)
})

test('receiptType: a file with no type (HEIC from Windows) is known by its extension', () => {
  assert.equal(receiptType({ name: 'IMG_1234.HEIC', type: '' }), 'image/heic')
  assert.equal(receiptType({ name: 'scan.heif', type: '' }), 'image/heif')
  assert.equal(receiptType({ name: 'bill.PDF', type: '' }), 'application/pdf')
  assert.equal(receiptType({ name: 'photo.jpg', type: 'image/jpeg' }), 'image/jpeg')
  assert.equal(receiptType({ name: 'notes.txt', type: '' }), '')
  assert.equal(checkReceipt({ name: 'IMG_1234.HEIC', type: '', size: 100 }), null)
  assert.equal(checkReceipt({ name: 'notes.txt', type: '', size: 100 }), 'wrongType')
})

test('removeFileAfter: a file stays when the row failed only because the connection dropped (its reply may be lost)', () => {
  assert.equal(removeFileAfter('new row violates check constraint', 'You are offline'), true)
  assert.equal(removeFileAfter('You are offline', 'You are offline'), false)
})

test('statusChoices: a project or gam3ya payment with receipts can\'t go back to planned or pending (a rebuild would delete it)', () => {
  assert.deepEqual(statusChoices({ source_type: 'freelance', status: 'completed' }, true), ['completed', 'cancelled'])
  assert.deepEqual(statusChoices({ source_type: 'gam3ya', status: 'completed' }, true), ['completed', 'cancelled'])
  assert.deepEqual(statusChoices({ source_type: 'freelance', status: 'completed' }, false), ['completed', 'pending', 'planned', 'cancelled'])
  assert.deepEqual(statusChoices({ source_type: 'manual', status: 'completed' }, true), ['completed', 'pending', 'planned', 'cancelled'])
  assert.deepEqual(statusChoices(null, false), ['completed', 'pending', 'planned', 'cancelled'])
})

test('typedFile: a file the browser gave no type is re-wrapped with its real type, so storage sends that type', () => {
  const heic = typedFile(new File(['x'], 'IMG_1.HEIC', { type: '' }))
  assert.equal(heic.type, 'image/heic')
  assert.equal(heic.name, 'IMG_1.HEIC')
  const jpg = new File(['x'], 'a.jpg', { type: 'image/jpeg' })
  assert.equal(typedFile(jpg), jpg)
})

test('allowedStatus: a status the form no longer offers (receipts added meanwhile) saves as completed', () => {
  const instalment = { source_type: 'freelance', status: 'completed' }
  assert.equal(allowedStatus(instalment, true, 'planned'), 'completed')
  assert.equal(allowedStatus(instalment, true, 'cancelled'), 'cancelled')
  assert.equal(allowedStatus(instalment, false, 'planned'), 'planned')
})

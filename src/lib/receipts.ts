// Relative imports only, so `node --test` can run it directly.
import { TX_STATUSES, type TxStatus } from '../types.ts'

/** Largest receipt the app accepts (also the attachments.size check). */
export const RECEIPT_MAX_BYTES = 10485760

/** What the receipts bucket and the attachments table accept: common photo types and PDF. Not SVG — an image type
 *  that can carry scripts, and a receipt opens in its own browser tab. */
export const RECEIPT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'application/pdf']

const BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  heic: 'image/heic', heif: 'image/heif', pdf: 'application/pdf',
}

/** A file's type; one the browser left empty (HEIC on Windows, for one) is known by its extension. */
export const receiptType = (file: { name?: string; type: string }): string =>
  file.type || BY_EXTENSION[file.name?.split('.').pop()?.toLowerCase() ?? ''] || ''

/** Photos and PDFs up to 10 MB; the type is checked first. */
export function checkReceipt(file: { name?: string; type: string; size: number }): 'tooBig' | 'wrongType' | null {
  if (!RECEIPT_TYPES.includes(receiptType(file))) return 'wrongType'
  return file.size > RECEIPT_MAX_BYTES ? 'tooBig' : null
}

/** Storage object path: the owner's folder first (the RLS policy checks it), then the transaction, then a unique name. */
export function receiptPath(userId: string, transactionId: string, fileName: string, random: string): string {
  return `${userId}/${transactionId}/${random}-${safeName(fileName)}`
}

/**
 * Keeps Latin letters, digits, dot, dash and underscore (Supabase Storage refuses other characters in a path, Arabic
 * included; the real name is kept in attachments.name); every other character becomes "_", and ".." runs are
 * replaced, so the name can't contain a slash or a folder jump.
 */
function safeName(name: string): string {
  const kept = Array.from(name.trim(), (ch) => (/[A-Za-z0-9._-]/.test(ch) ? ch : '_')).join('')
  return Array.from(kept.replace(/\.{2,}/g, '_')).slice(0, 100).join('')
}

/**
 * Planned or pending project and gam3ya instalments are deleted and rebuilt by the database
 * (their rows take no receipts). Everything else does, including completed instalments.
 */
export function takesReceipts(tx: { source_type: string; status: string }): boolean {
  const rebuilt = ['salla', 'freelance', 'gam3ya'].includes(tx.source_type) && ['planned', 'pending'].includes(tx.status)
  return !rebuilt
}

/** Receipts per transaction id. */
export function receiptCounts(rows: { transaction_id: string }[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.transaction_id, (counts.get(row.transaction_id) ?? 0) + 1)
  return counts
}

/** Adds every file in turn, carrying on past a failure. Returns each failed file's name and why, or null when all were added. */
export async function uploadAll<F extends { name: string }>(files: F[], add: (file: F) => Promise<unknown>): Promise<string | null> {
  const failed: string[] = []
  for (const file of files) {
    try {
      await add(file)
    } catch (e) {
      failed.push(`${file.name} (${(e as Error).message})`)
    }
  }
  return failed.length ? failed.join(', ') : null
}

/** After a receipt's row failed to save: remove its file, unless the connection dropped — the row may have been saved
 *  with only its reply lost, and a row whose file was removed would show a receipt that can't open. */
export const removeFileAfter = (rowError: string, offlineMessage: string): boolean => rowError !== offlineMessage

/** The statuses a payment's form offers. A project or gam3ya payment with receipts can't go back to planned or pending:
 *  the next rebuild would delete it with its receipts. */
export function statusChoices(tx: { source_type: string; status: string } | null, hasReceipts: boolean): TxStatus[] {
  const rebuilt = !!tx && ['salla', 'freelance', 'gam3ya'].includes(tx.source_type)
  return rebuilt && hasReceipts ? TX_STATUSES.filter((s) => s === 'completed' || s === 'cancelled') : TX_STATUSES
}

/** The file to upload: one the browser gave no type (HEIC on Windows) is re-wrapped with its real type — storage-js
 *  sends a File with its own type, not the contentType option, and the bucket refuses an untyped upload. */
export const typedFile = (file: File): File =>
  file.type ? file : new File([file], file.name, { type: receiptType(file), lastModified: file.lastModified })

/** The status to save: one the form no longer offers (receipts were added after it was picked) becomes completed. */
export const allowedStatus = (tx: { source_type: string; status: string } | null, hasReceipts: boolean, status: TxStatus): TxStatus =>
  statusChoices(tx, hasReceipts).includes(status) ? status : 'completed'

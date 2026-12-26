import { translate } from '@/i18n/translate'
import { db, offlineMessage, run } from '@/lib/data'
import { deferred } from '@/lib/deferred'
import { receiptPath, receiptType, removeFileAfter, typedFile, uploadAll } from '@/lib/receipts'
import type { Attachment } from '@/types'

// Storage calls for receipts. Everything goes through run(), so offline it fails with "needs internet".
const BUCKET = 'receipts'
/** A receipt's link works this long once it is opened. */
const LINK_SECONDS = 300

/** Storage first, then the attachments row; if the row is refused, the file is removed again. */
export async function addReceipt(userId: string, transactionId: string, file: File): Promise<void> {
  const path = receiptPath(userId, transactionId, file.name, crypto.randomUUID())
  const mime = receiptType(file)
  await run(deferred(() => db().storage.from(BUCKET).upload(path, typedFile(file), { contentType: mime, upsert: false })))
  try {
    await run(db().from('attachments').insert({
      transaction_id: transactionId, path, name: file.name, mime, size: file.size,
    }))
  } catch (e) {
    // Kept when offline: the row may have been saved with only its reply lost. (If the phone went offline before the
    // row was sent, the kept file is an invisible stray in the private folder — the lesser harm.)
    if (removeFileAfter((e as Error).message, offlineMessage())) {
      await run(deferred(() => db().storage.from(BUCKET).remove([path]))).catch(() => {})
    }
    throw e
  }
}

/** Adds every file; returns the ones that failed, with why, or null when all were added. */
export const addReceipts = (userId: string, transactionId: string, files: File[]): Promise<string | null> =>
  uploadAll(files, (file) => addReceipt(userId, transactionId, file))

/**
 * Opens a receipt in a new tab. Call it straight from the tap: iOS Safari blocks a tab opened after an await,
 * so the tab opens first and is sent to the signed link once it arrives.
 */
export async function openReceipt(path: string): Promise<void> {
  if (navigator.onLine === false) throw new Error(offlineMessage())
  const tab = window.open('', '_blank')
  if (!tab) throw new Error(translate('receipts.popupBlocked'))
  tab.opener = null
  try {
    const link = await run(deferred(() => db().storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS)))
    if (!link) throw new Error(translate('receipts.openFailed'))
    tab.location.href = link.signedUrl
  } catch (e) {
    tab.close()
    throw e
  }
}

// Rows go first and files after, best effort: a file left behind is invisible in the private folder, while a row
// whose file is gone would show a receipt that can't open.
const removeFiles = (paths: string[]) =>
  paths.length ? run(deferred(() => db().storage.from(BUCKET).remove(paths))).then(() => undefined, () => undefined) : Promise.resolve()

/** Deletes one receipt: its row, then its file. */
export async function removeReceipt(att: Attachment): Promise<void> {
  await run(db().from('attachments').delete().eq('id', att.id))
  await removeFiles([att.path])
}

/** Deletes an expense or income with its receipts: notes their files, runs `deleteRow` (the database removes the
 *  attachment rows with it), then removes the files. */
export async function deleteWithReceipts(transactionId: string, deleteRow: () => Promise<unknown>): Promise<void> {
  const rows = (await run(db().from('attachments').select('path').eq('transaction_id', transactionId))) ?? []
  await deleteRow()
  await removeFiles(rows.map((r) => r.path))
}

/** Removes the signed-in user's stray receipt files (no attachments row, over a day old: see stray_receipts) at most
 *  once a day per user on this device, best effort: a failure just waits for the next day. */
export async function sweepStrayReceipts(userId: string): Promise<void> {
  const key = `raqib.receiptSweep.${userId}`
  const day = new Date().toISOString().slice(0, 10)
  try {
    if (localStorage.getItem(key) === day) return
    localStorage.setItem(key, day)
  } catch {
    return
  }
  const paths = await run(db().rpc('stray_receipts')).catch(() => null)
  if (Array.isArray(paths)) await removeFiles(paths as string[])
}

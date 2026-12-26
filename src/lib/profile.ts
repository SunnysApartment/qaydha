import { db, run, useQuery } from '@/lib/data'
import { deferred } from '@/lib/deferred'

/** An account's profile row (Stage 2). Email, sign-in methods and created date come from the sign-in itself. */
export type Profile = {
  user_id: string
  full_name: string | null
  username: string | null
  phone: string | null
  about: string | null
  avatar_path: string | null
}

const BUCKET = 'avatars'
const SIDE = 256  // the picture is stored square, this many pixels a side
const LINK_SECONDS = 3600

export const useProfile = () => useQuery<Profile | null>(() => db().from('profiles').select('*').maybeSingle())

// Signed links to the private pictures, reused until shortly before they expire.
const links = new Map<string, { url: string; until: number }>()
export async function avatarUrl(path: string): Promise<string | null> {
  const hit = links.get(path)
  if (hit && hit.until > Date.now()) return hit.url
  const link = await run(deferred(() => db().storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS))).catch(() => null)
  if (!link) return null
  links.set(path, { url: link.signedUrl, until: Date.now() + (LINK_SECONDS - 300) * 1000 })
  return link.signedUrl
}

/** The photo cut to a centred square and made small (WebP), so it uploads fast and fits the 512 KB limit. */
async function squareWebp(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const side = Math.min(bitmap.width, bitmap.height)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIDE
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIDE, SIDE)
  bitmap.close()
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('picture'))), 'image/webp', 0.85))
}

/** Uploads a picture into the user's own folder under a new file name each time (so no old copy is ever shown). */
export async function uploadPicture(userId: string, file: File): Promise<string> {
  const blob = await squareWebp(file)
  const path = `${userId}/${crypto.randomUUID()}.webp`
  await run(deferred(() => db().storage.from(BUCKET).upload(path, blob, { contentType: 'image/webp', upsert: false })))
  return path
}

/** Removes a picture that is no longer used; a failure only leaves a stray file. */
export async function removePicture(path: string): Promise<void> {
  await run(deferred(() => db().storage.from(BUCKET).remove([path]))).catch(() => {})
}

/** Uploads the new picture, points the profile at it, then removes the old one. */
export async function setAvatar(profile: Profile, file: File): Promise<void> {
  const path = await uploadPicture(profile.user_id, file)
  await run(db().from('profiles').update({ avatar_path: path }).eq('user_id', profile.user_id))
  if (profile.avatar_path) await removePicture(profile.avatar_path)
}

export async function removeAvatar(profile: Profile): Promise<void> {
  if (!profile.avatar_path) return
  await run(db().from('profiles').update({ avatar_path: null }).eq('user_id', profile.user_id))
  await removePicture(profile.avatar_path)
}

/** First letters of the name (or the email), for when there is no picture. */
export const initialsOf = (name: string | null, email: string) =>
  (name?.trim() || email).split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0] ?? '').join('').toUpperCase()

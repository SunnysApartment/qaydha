// Deletes the signed-in user's own account: their receipt and picture files, then the user (every row they own goes
// with it, by the tables' "on delete cascade"). The caller must type the account's email, so a stray request can't.
// Deployed with verify_jwt on: only a signed-in user reaches it, and it only ever deletes that user.
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

/** Every file path under `folder` in a bucket (receipts are two folders deep: user/transaction/file). */
async function filesIn(admin: SupabaseClient, bucket: string, folder: string): Promise<string[]> {
  const out: string[] = []
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 100, offset })
    if (error) throw error
    for (const item of data) {
      const path = `${folder}/${item.name}`
      if (item.id === null) out.push(...await filesIn(admin, bucket, path))  // a folder
      else out.push(path)
    }
    if (data.length < 100) return out
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, '')
  const { data: { user }, error } = await admin.auth.getUser(jwt)
  if (error || !user) return json({ error: 'not_signed_in' }, 401)

  const body = await req.json().catch(() => ({})) as { email?: string }
  const typed = (body.email ?? '').trim().toLowerCase()
  if (!user.email || typed !== user.email.toLowerCase()) return json({ error: 'email_mismatch' }, 400)

  try {
    for (const bucket of ['receipts', 'avatars']) {
      const files = await filesIn(admin, bucket, user.id)
      for (let i = 0; i < files.length; i += 100) {
        const { error: removeError } = await admin.storage.from(bucket).remove(files.slice(i, i + 100))
        if (removeError) throw removeError
      }
    }
    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id)
    if (deleteError) throw deleteError
  } catch (e) {
    return json({ error: 'delete_failed', message: (e as Error).message }, 500)
  }
  return json({ ok: true })
})

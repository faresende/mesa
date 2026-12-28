// Encrypts one message for each of the owner's devices and hands it to their push services.
// The database calls this with the id of a message. The id works once, and is all that this function trusts.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { generateRequestDetails } from 'npm:web-push@4.0.0'

const url = Deno.env.get('SUPABASE_URL')!
const key = Deno.env.get('SUPABASE_ANON_KEY') ?? Object.values(JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}'))[0] as string

Deno.serve(async req => {
  const { push } = await req.json().catch(() => ({}))
  if (!/^[0-9a-f-]{36}$/.test(push)) return new Response(null, { status: 400 })
  const db = createClient(url, key, { auth: { persistSession: false } })
  const { data, error } = await db.rpc('take_push', { push })
  if (error) { console.error(error.message); return new Response(null, { status: 500 }) }
  if (!data) return new Response(null, { status: 404 })

  const gone: string[] = []
  // deno-lint-ignore no-explicit-any
  await Promise.all(data.devices.map(async (device: any) => {
    try {
      const { endpoint, method, headers, body } = generateRequestDetails(device, JSON.stringify(data.message), {
        vapidDetails: { subject: url.startsWith('https:') ? url : 'mailto:mesa@example.com', publicKey: data.publicKey, privateKey: data.privateKey },
        TTL: 86400, urgency: 'high',
      })
      const r = await fetch(endpoint, { method, headers: headers as HeadersInit, body, redirect: 'error', signal: AbortSignal.timeout(15000) })
      if (r.status === 404 || r.status === 410) gone.push(device.endpoint)
      else if (!r.ok) console.error(`The push service answered ${r.status}: ${(await r.text()).slice(0, 200)}`)
    } catch (e) { console.error(`Not sent: ${(e as Error).message}`) }
  }))
  if (gone.length) await db.rpc('drop_devices', { push, gone })
  return new Response(null, { status: 204 })
})

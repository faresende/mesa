// Runs against the local stack: npx supabase start && npm test
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { createDecipheriv, createECDH, createHash, createPublicKey, hkdfSync, randomBytes, randomUUID, verify } from 'node:crypto'
import { execSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { createClient } from '@supabase/supabase-js'

const env = JSON.parse(execSync('npx supabase status -o json', { stdio: ['ignore', 'pipe', 'ignore'] }))
const REDIRECT = 'http://127.0.0.1:9/callback'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const admin = createClient(env.API_URL, env.SECRET_KEY, { auth: { persistSession: false } })
let owner, other, agentToken

async function signIn() {
  const login = { email: `${randomUUID()}@example.com`, password: randomUUID() }
  const made = await admin.auth.admin.createUser({ ...login, email_confirm: true })
  assert.ifError(made.error)
  const client = createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth: { persistSession: false } })
  assert.ifError((await client.auth.signInWithPassword(login)).error)
  return client
}

// The same steps an MCP client takes: register, ask, get consent, swap the code.
async function connectAgent(client) {
  const post = (path, body, type) => fetch(`${env.API_URL}/auth/v1/oauth/${path}`, { method: 'POST', headers: { 'content-type': type }, body }).then(r => r.json())
  const app = await post('clients/register', JSON.stringify({ client_name: 'Test agent', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }), 'application/json')
  const verifier = randomBytes(32).toString('base64url')
  const ask = await fetch(`${env.API_URL}/auth/v1/oauth/authorize?` + new URLSearchParams({
    client_id: app.client_id, redirect_uri: REDIRECT, response_type: 'code', state: 's',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  }), { redirect: 'manual' })
  const id = new URL(ask.headers.get('location')).searchParams.get('authorization_id')
  const details = await client.auth.oauth.getAuthorizationDetails(id)
  assert.equal(details.data.client.name, 'Test agent')
  const yes = await client.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
  assert.ifError(yes.error)
  const token = await post('token', new URLSearchParams({
    grant_type: 'authorization_code', client_id: app.client_id, redirect_uri: REDIRECT, code_verifier: verifier,
    code: new URL(yes.data.redirect_url).searchParams.get('code'),
  }), 'application/x-www-form-urlencoded')
  return token.access_token
}

async function rpc(method, params, token = agentToken) {
  const r = await fetch(`${env.API_URL}/functions/v1/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token && { authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const text = await r.text()
  return { status: r.status, body: JSON.parse(text.match(/^data: (.*)$/m)?.[1] ?? text) }
}
async function call(name, args = {}) {
  const { body } = await rpc('tools/call', { name, arguments: args })
  const text = body.result?.content[0].text ?? body.error.message
  if (body.error || body.result.isError) throw new Error(text)
  return JSON.parse(text)
}
const log = (over = {}) => call('add_item', { project: 'alpha', type: 'approve', title: 'New header', ref: randomUUID(), logged_by: 'test', ...over }).then(r => r[0])

before(async () => {
  owner = await signIn()
  other = await signIn()
  agentToken = await connectAgent(owner)
  await call('set_project', { project: 'alpha', name: 'Alpha', stand: 'Just started.' })
})

test('the agent connection needs a sign-in', async () => {
  assert.equal((await rpc('tools/list', {}, null)).status, 401)
  assert.equal((await rpc('tools/list', {})).body.result.tools.length, 6)
})

test('sign-up is closed', async () => {
  const anyone = createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth: { persistSession: false } })
  assert.ok((await anyone.auth.signUp({ email: 'new@example.com', password: randomUUID() })).error)
  assert.ok((await anyone.from('items').select()).error)
})

test('logging the same ref twice keeps one item', async () => {
  const a = await log({ ref: 'pr-1', title: 'First' })
  const b = await log({ ref: 'pr-1', title: 'Second' })
  assert.equal(a.id, b.id)
  assert.equal(b.title, 'Second')
  const again = await log({ ref: 'pr-1', title: 'Second' })
  assert.equal(again.updated_at, b.updated_at)
})

test('an agent cannot answer for the owner', async () => {
  const item = await log()
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  for (const change of [{ state: 'done', outcome: 'approved' }, { comment: 'Looks good' }, { type: 'do' }])
    assert.ok((await agent.from('items').update(change).eq('id', item.id)).error, JSON.stringify(change))
  assert.ok((await agent.from('projects').update({ archived: true }).eq('id', 'alpha')).error)
  await assert.rejects(call('update_item', { id: item.id, outcome: 'done' }), /Only the owner can approve/)
  await call('update_item', { id: item.id, outcome: 'withdrawn' })
})

test('the owner answers, the agent reads it and cannot change it', async () => {
  const item = await log()
  const answer = await owner.from('items').update({ state: 'done', outcome: 'sent back', comment: 'Too tall' }).eq('id', item.id).select().single()
  assert.ok(answer.data.resolved_at)
  const read = (await call('list_items', { project: 'alpha', state: 'done' })).find(i => i.id === item.id)
  assert.equal(read.comment, 'Too tall')
  await assert.rejects(call('update_item', { id: item.id, title: 'Changed' }), /already answered/)
  await assert.rejects(log({ ref: item.ref }), /already answered/)
  const undo = await owner.from('items').update({ state: 'open', outcome: null, comment: null }).eq('id', item.id).select().single()
  assert.equal(undo.data.resolved_at, null)
})

test('a feature moves through its states', async () => {
  const f = await log({ type: 'feature' })
  assert.equal(f.state, 'queued')
  assert.equal((await call('update_item', { id: f.id, state: 'flight' }))[0].state, 'flight')
  assert.equal((await call('update_item', { id: f.id, outcome: 'done' }))[0].state, 'done')
  await assert.rejects(log({ type: 'feature', ref: f.ref }), /already done/)
  assert.equal((await call('update_item', { id: f.id, state: 'queued' }))[0].state, 'queued')
  await assert.rejects(call('update_item', { id: (await log()).id, state: 'parked' }))
})

test('the owner can put an item away until a moment', async () => {
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), start = n => day(n) + 'T00:00:00+00:00'
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  const put = (id, change, by = owner) => by.from('items').update(change).eq('id', id).select('deferred_until, state').single()
  const item = await log({ type: 'do', title: 'Call the printer' })
  assert.match((await put(item.id, { deferred_until: day(7) }, agent)).error.message, /Only the owner/)
  assert.equal((await put(item.id, { deferred_until: day(7) })).data.deferred_until, start(7))

  // An agent sees the day, and logging the item again does not bring it back.
  await log({ type: 'do', title: 'Call the printer today', ref: item.ref })
  assert.equal((await call('list_items', { project: 'alpha' })).find(i => i.id === item.id).deferred_until, start(7))

  // A deadline still ahead brings it back in time. One that has passed does not stop it.
  assert.equal((await put(item.id, { due: day(3) })).data.deferred_until, start(3))
  assert.equal((await put(item.id, { due: day(-3), deferred_until: day(30) })).data.deferred_until, start(30))

  // Later today keeps its hour, also on the day it is due.
  const soon = new Date(Date.now() + 36e5).toISOString()
  assert.equal(+new Date((await put(item.id, { due: day(0), deferred_until: soon })).data.deferred_until), +new Date(soon))

  // Answering it, or starting on it, ends that.
  assert.equal((await put(item.id, { state: 'done', outcome: 'done' })).data.deferred_until, null)
  const feature = await log({ type: 'feature' })
  await put(feature.id, { deferred_until: day(7) })
  assert.equal((await call('update_item', { id: feature.id, state: 'flight' }))[0].deferred_until, null)
})

test('an item has a category', async () => {
  const item = await log({ type: 'feature', category: 'bug' })
  assert.equal(item.category, 'bug')
  assert.equal((await log({ type: 'feature', ref: item.ref })).category, 'bug')
  assert.equal((await call('update_item', { id: item.id, category: 'improvement' }))[0].category, 'improvement')
  await assert.rejects(call('update_item', { id: item.id, category: 'urgent' }))
  const mine = await owner.from('items').update({ category: 'upkeep' }).eq('id', item.id).select('category').single()
  assert.equal(mine.data.category, 'upkeep')
  assert.equal((await log()).category, null)

  // A change by an agent can be undone.
  await call('update_item', { id: item.id, category: 'new' })
  const [last] = (await owner.rpc('activity')).data.filter(c => c.item_id === item.id)
  assert.ifError((await owner.rpc('undo_change', { change: last.id })).error)
  assert.notEqual((await owner.from('items').select('category').eq('id', item.id).single()).data.category, 'new')
})

test('unsafe links are refused', async () => {
  assert.ok((await owner.from('projects').update({ repos: ['javascript:alert(1)'] }).eq('id', 'alpha')).error)
  assert.equal((await call('set_project', { project: 'alpha', repos: ['https://example.com/a', 'https://example.com/b'] }))[0].repos.length, 2)
  await assert.rejects(log({ links: [{ label: 'x', url: 'javascript:alert(1)' }] }))
  for (const host of ['127.0.0.1:4600', 'localhost:3000', '192.168.1.20', '172.16.0.4', '[::1]:80', 'mini.local', 'mini']) {
    await assert.rejects(log({ links: [{ label: 'x', url: `http://${host}/page` }] }), /only opens on one computer/, host)
  }
  await log({ links: [{ label: 'x', url: 'https://172.example.com/page' }] })
})

test('commands come in a fence and go to their folder', async () => {
  const fence = code => `To try it:\n\`\`\`sh\n${code}\n\`\`\`\nThen look.`
  for (const detail of ['To try it:\ngit fetch origin && git switch next\nThen look.', 'Go back with: git switch main', '1. npm test', 'node tools/water.mjs now', `${fence('cd ~/code/garden && npm test')}\nnpm run dev\n${fence('ls')}`])
    await assert.rejects(log({ detail }), /its own ``` fence/, detail)
  for (const code of ['git switch main', 'git fetch && cd ~/code/garden', 'cd garden && npm test', './water.sh', 'node tools/water.mjs', 'echo a\ngit pull'])
    await assert.rejects(log({ detail: fence(code) }), /folder it runs in/, code)
  await assert.rejects(log({ steps: ['```git pull```'] }), /folder it runs in/)
  const item = await log()
  await assert.rejects(call('update_item', { id: item.id, detail: 'npm test' }), /its own ``` fence/)
  for (const detail of [fence('cd ~/code/garden && git switch main'), fence('cd "$HOME/my garden"\ngit pull'), fence('git -C ~/code/garden pull'), fence('git clone https://example.com/garden'), fence('npm install -g water'), fence('curl -s https://example.com/a/b'), fence('~/code/garden/water.sh'), fence('ls ~/code/garden'),
    '```json\n{"run": "git pull"}\n```', 'Use `git switch main` there.', 'Tools: git and docker.', 'Needs: node 22 or later.', 'The git history stays.', 'What changes: the garden.'])
    await log({ detail })
})

test('a screenshot uploads once and only the owner can see it', async () => {
  const item = await log()
  const unseen = (await rpc('tools/call', { name: 'update_item', arguments: { id: item.id, detail: 'New' } })).body.result.content
  assert.match(unseen[1].text, /attach_screenshot/)
  const { upload_url, content_type } = await call('attach_screenshot', { id: item.id })
  const url = upload_url.replace(/^https?:\/\/[^/]+/, env.API_URL)
  const put = () => fetch(url, { method: 'PUT', headers: { 'content-type': content_type }, body: PNG })
  assert.equal((await put()).status, 200)
  assert.notEqual((await put()).status, 200)
  const { data } = await owner.from('items').select('shot_path').eq('id', item.id).single()
  assert.ok((await owner.storage.from('shots').createSignedUrl(data.shot_path, 60)).data.signedUrl)
  assert.ok((await other.storage.from('shots').createSignedUrl(data.shot_path, 60)).error)
})

test('another account sees and changes nothing', async () => {
  const item = await log()
  assert.deepEqual((await other.from('items').select()).data, [])
  assert.deepEqual((await other.from('items').update({ title: 'x' }).eq('id', item.id).select()).data, [])
})

test('an agent cannot take over the owner account', async () => {
  const headers = { apikey: env.PUBLISHABLE_KEY, authorization: `Bearer ${agentToken}`, 'content-type': 'application/json' }
  const change = await fetch(`${env.API_URL}/auth/v1/user`, { method: 'PUT', headers, body: JSON.stringify({ password: randomUUID() }) })
  assert.ok(change.status >= 400, `changing the password answered ${change.status}`)
})

test('a decision offers answers to tap', async () => {
  const ask = (options, over) => log({ type: 'decide', title: 'What goes first?', options, ...over })
  const two = [{ label: 'Orders', note: 'Two shops wait for it', recommended: true }, { label: 'Photos' }]
  const item = await ask(two)
  assert.deepEqual(item.options, two)
  for (const bad of [[two[0]], [two[0], { label: 'orders' }], [two[0], { label: 'Photos', recommended: true }], [two[0], { label: 'Other' }]]) {
    await assert.rejects(ask(bad), JSON.stringify(bad))
  }
  await assert.rejects(ask(two, { type: 'do' }))
  assert.deepEqual((await call('update_item', { id: item.id, options: [] }))[0].options, [])
})

test('the owner sees what agents changed, and can undo it', async () => {
  const activity = async (who = owner) => { const r = await who.rpc('activity'); assert.ifError(r.error); return r.data }
  const of = async id => (await activity()).filter(c => c.item_id === id)
  const undo = (id, who = owner) => who.rpc('undo_change', { change: id }).then(r => r.error?.message)
  const read = async id => (await owner.from('items').select().eq('id', id).single()).data
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  assert.ok((await agent.rpc('activity')).error)
  assert.deepEqual((await agent.from('changes').select()).data, [])
  assert.deepEqual(await activity(other), [])

  // What the owner adds is not logged. Everything one agent does to an item becomes one line.
  const mine = await owner.from('items').insert({ project_id: 'alpha', type: 'feature', state: 'queued', title: 'Orders', detail: 'Old', steps: ['One'] }).select().single()
  assert.ifError(mine.error)
  const id = mine.data.id
  assert.deepEqual(await of(id), [])
  await call('update_item', { id, state: 'flight', detail: 'New' })
  await call('update_item', { id, steps: ['One', 'Two'], outcome: 'done' })
  let [line, ...more] = await of(id)
  assert.deepEqual(more, [])
  assert.deepEqual([line.agent, line.added, line.undoable, line.after.outcome], ['Test agent', false, true, 'done'])
  assert.match(await undo(line.id, agent), /Only the owner/)
  assert.match(await undo(line.id, other), /already undone/)
  assert.equal(await undo(line.id), undefined)
  const back = await read(id)
  assert.deepEqual([back.state, back.outcome, back.detail, back.steps], ['queued', null, 'Old', ['One']])
  assert.match(await undo(line.id), /already undone/)

  // Changing something and changing it back leaves no line.
  await call('update_item', { id, state: 'flight' })
  await call('update_item', { id, state: 'queued' })
  assert.equal((await of(id)).length, 1)

  // It never overwrites what came after, and an undone addition is withdrawn.
  await call('update_item', { id, title: 'Weekly orders' })
  await owner.from('items').update({ title: 'Daily orders' }).eq('id', id)
  line = (await of(id))[0]
  assert.equal(line.undoable, false)
  assert.match(await undo(line.id), /changed again/)
  const added = await log({ type: 'do' })
  line = (await of(added.id))[0]
  assert.deepEqual([line.added, line.undoable], [true, true])
  assert.equal(await undo(line.id), undefined)
  assert.equal((await read(added.id)).outcome, 'withdrawn')

  await call('set_project', { project: 'alpha', stand: 'Something else.' })
  const status = (await activity()).find(c => c.project_id === 'alpha' && c.after.stand === 'Something else.')
  if (!status.added) assert.equal(await undo(status.id), undefined)
})

test('paused agents can read and change nothing', async () => {
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  await call('set_project', { project: 'gamma', name: 'Gamma' })
  const item = await log({ type: 'feature' })
  const change = (over = {}) => call('update_item', { id: item.id, detail: randomUUID(), ...over })
  const pause = (kind, target = '', who = owner) => who.from('pauses').insert({ kind, target }).select()
  const resume = (kind, target = '', who = owner) => who.from('pauses').delete().match({ kind, target }).select()
  const client = JSON.parse(Buffer.from(agentToken.split('.')[1], 'base64url')).client_id
  assert.ok((await pause('all', '', agent)).error)
  for (const [kind, target] of [['all', ''], ['client', client], ['project', 'alpha']]) {
    assert.ifError((await pause(kind, target)).error)
    await assert.rejects(change(), /owner paused agents/, kind)
    await assert.rejects(log(), /owner paused agents/, kind)
    await assert.rejects(call('set_project', { project: 'alpha', stand: 'x' }), /owner paused agents/, kind)
    await assert.rejects(call('attach_screenshot', { id: item.id }), /owner paused agents/, kind)
    assert.ok((await call('list_items', { project: 'alpha' })).length)
    assert.deepEqual((await resume(kind, target, agent)).data, [])
    assert.ifError((await owner.from('items').update({ detail: 'Mine' }).eq('id', item.id)).error)
    if (kind === 'project') await log({ project: 'gamma' })
    assert.equal((await resume(kind, target)).data.length, 1)
    await change()
  }
  assert.ifError((await pause('client', randomUUID())).error)
  await change()
})

// A stand-in for the agent's address. The database calls it from inside Docker.
const sql = query => execSync('docker exec -i supabase_db_mesa psql -U postgres -v ON_ERROR_STOP=1 -At', { input: query }).toString().trim()
const until = async (what, check, seconds = 75) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise(r => setTimeout(r, 1000))) {
    const found = await check()
    if (found) return found
  }
  assert.fail(`gave up waiting for ${what}`)
}

// What a browser does with a message, from RFC 8291.
function openPush(body, keys, auth) {
  const salt = body.subarray(0, 16), sender = body.subarray(21, 86), sealed = body.subarray(86)
  const derive = (secret, salt, info, size) => Buffer.from(hkdfSync('sha256', secret, salt, info, size))
  const shared = derive(keys.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), keys.getPublicKey(), sender]), 32)
  const cipher = createDecipheriv('aes-128-gcm', derive(shared, salt, 'Content-Encoding: aes128gcm\0', 16), derive(shared, salt, 'Content-Encoding: nonce\0', 12))
  cipher.setAuthTag(sealed.subarray(-16))
  const text = Buffer.concat([cipher.update(sealed.subarray(0, -16)), cipher.final()]).toString()
  return JSON.parse(text.slice(0, text.lastIndexOf('}') + 1))
}

test('the owner is notified when something needs them', async t => {
  const got = [], keys = createECDH('prime256v1'), vapid = createECDH('prime256v1'), auth = randomBytes(16)
  keys.generateKeys()
  vapid.generateKeys()
  let status = 201
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    got.push({ headers: req.headers, message: openPush(Buffer.concat(parts), keys, auth) })
    res.writeHead(status).end()
  })
  await new Promise(r => server.listen(0, r))
  t.after(() => server.close())
  const until = async (n, what) => { for (let i = 0; i < 100 && got.length < n; i++) await new Promise(r => setTimeout(r, 100)); assert.equal(got.length, n, what); return got.at(-1).message }
  const me = (await owner.auth.getUser()).data.user.id
  const tell = () => sql(`update private.news set created_at = now() - interval '1 minute' where user_id = '${me}' and told_at is null; select private.tell()`)
  const quiet = async n => { tell(); await new Promise(r => setTimeout(r, 700)); assert.equal(got.length, n) }
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  const nobody = createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth: { persistSession: false } })
  // Node leaves out leading zeros, and browsers do not.
  const pair = { public_key: vapid.getPublicKey('base64url'), private_key: Buffer.from(vapid.getPrivateKey('hex').padStart(64, '0'), 'hex').toString('base64url') }
  const device = { endpoint: 'https://push.example.com/' + randomUUID(), p256dh: keys.getPublicKey('base64url'), auth: auth.toString('base64url') }

  // Only the owner sets this up, and the first key stays.
  for (const client of [agent, nobody]) {
    assert.ok((await client.rpc('push_key', pair)).error)
    assert.ok((await client.rpc('add_device', device)).error)
  }
  assert.ok((await owner.rpc('add_device', device)).error, 'no key yet')
  assert.equal((await owner.rpc('push_key')).data, null)
  assert.equal((await owner.rpc('push_key', pair)).data, pair.public_key)
  assert.equal((await owner.rpc('push_key', { ...pair, public_key: 'B'.repeat(87) })).data, pair.public_key)
  assert.ok((await owner.rpc('add_device', { ...device, endpoint: 'http://push.example.com/' })).error)
  assert.ifError((await owner.rpc('add_device', device)).error)
  assert.equal((await owner.rpc('has_device', { endpoint: device.endpoint })).data, true)
  assert.equal((await other.rpc('has_device', { endpoint: device.endpoint })).data, false)
  await other.rpc('remove_device', { endpoint: device.endpoint })
  assert.equal(sql(`select server from private.push_keys where user_id = '${me}'`), env.API_URL)
  // From here the stand-in below plays the push service, and the database reaches the function inside Docker.
  const local = `http://host.docker.internal:${server.address().port}/`
  sql(`update private.devices set endpoint = '${local}' where user_id = '${me}'; update private.push_keys set server = 'http://kong:8000' where user_id = '${me}'`)

  // An approval waits for something to look at. A plain to-do and a feature stay quiet.
  const approval = await log({ title: 'Look at the header' })
  await log({ type: 'do', title: 'Whenever' })
  await log({ type: 'feature', title: 'Agents only' })
  await quiet(0)
  await call('update_item', { id: approval.id, links: [{ label: 'Preview', url: 'https://example.com' }] })
  tell()
  const first = await until(1, 'one approval')
  assert.deepEqual({ ...first, badge: 0 }, { title: 'To approve, Alpha', body: 'Look at the header', path: `item/${approval.id}`, badge: 0 })
  assert.ok(first.badge >= 2)

  // The push service can check who sent it.
  const [, token, k] = got[0].headers.authorization.match(/^vapid t=(.+), ?k=(.+)$/)
  const [head, claims, signature] = token.split('.')
  const point = vapid.getPublicKey()
  const jwk = { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') }
  assert.equal(k, pair.public_key)
  assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')))
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).aud, new URL(local).origin)

  // The same item is not told twice, and something already answered is not told at all.
  await call('update_item', { id: approval.id, title: 'Look at the new header' })
  const answered = await log({ type: 'decide', title: 'Blue or green?' })
  await owner.from('items').update({ state: 'done', outcome: 'decided', comment: 'Blue' }).eq('id', answered.id)
  await quiet(1)

  // Several at once make one notification.
  await log({ type: 'decide', title: 'Which name?' })
  await log({ type: 'do', title: 'Buy the domain', blocks: 'The launch' })
  tell()
  const both = await until(2, 'two together')
  assert.equal(both.title, '2 updates in Mesa')
  assert.equal(both.body, 'Which name?\nBuy the domain')

  // A merge that ended.
  sql(`insert into public.starts (user_id, project_id, items, state, due_at) values ('${me}', 'alpha', array[${approval.id}], 'started', now());
    update public.starts set state = 'failed', error = 'The pull request changed after you looked.' where user_id = '${me}' and state = 'started'`)
  tell()
  assert.deepEqual({ ...await until(3, 'a failed merge'), badge: 0 }, { title: 'Alpha', body: 'The pull request changed after you looked.', path: `item/${approval.id}`, badge: 0 })
  sql(`delete from public.starts where user_id = '${me}'`)

  // A message can be taken once, and not by guessing. A device that is gone is forgotten.
  const used = sql(`select id from private.pushes where user_id = '${me}' and taken_at is not null limit 1`)
  assert.equal((await nobody.rpc('take_push', { push: used })).data, null)
  assert.equal((await nobody.rpc('take_push', { push: randomUUID() })).data, null)
  assert.ok((await nobody.rpc('has_device', { endpoint: local })).error)
  status = 410
  await log({ type: 'decide', title: 'Last one?' })
  tell()
  await until(4, 'the last one')
  for (let i = 0; i < 50 && sql(`select count(*) from private.devices where user_id = '${me}'`) !== '0'; i++) await new Promise(r => setTimeout(r, 100))
  assert.equal(sql(`select count(*) from private.devices where user_id = '${me}'`), '0')
})

test('answering what holds work up starts one cloud agent per project', async t => {
  const calls = []
  let answer = [200, { claude_code_session_url: 'https://example.com/session' }]
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    calls.push({ authorization: req.headers.authorization, text: JSON.parse(body).text })
    res.writeHead(answer[0], { 'content-type': 'application/json' }).end(JSON.stringify(answer[1]))
  })
  await new Promise(r => server.listen(0, r))
  t.after(() => server.close())
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  const starts = async () => (await owner.from('starts').select().order('id')).data
  const due = () => sql(`update public.starts set due_at = now() where state = 'waiting'`)
  const done = id => owner.from('items').update({ state: 'done', outcome: 'done' }).eq('id', id).then(r => assert.ifError(r.error))
  const todo = over => log({ type: 'do', title: 'Buy the domain', blocks: 'The launch', ...over })

  // Without an agent for the project, nothing starts.
  await done((await todo()).id)
  assert.deepEqual(await starts(), [])

  const setup = { name: 'Cloud', url: 'https://example.com/fire', token: 'test-token-123' }
  assert.ok((await agent.rpc('add_runner', setup)).error)
  assert.ok((await owner.rpc('add_runner', { ...setup, url: 'http://example.com' })).error)
  const secrets = sql('select count(*) from vault.secrets s where not exists (select from private.push_keys k where k.secret_id = s.id)')
  const runner = await owner.rpc('add_runner', setup)
  assert.ifError(runner.error)
  assert.ok((await agent.from('projects').update({ resumes: true }).eq('id', 'alpha')).error)
  assert.ifError((await owner.from('projects').update({ resumes: true }).eq('id', 'alpha')).error)
  assert.deepEqual((await agent.from('runners').select('id')).data, [])
  assert.deepEqual((await other.from('runners').select('id')).data, [])
  assert.ok((await owner.from('runners').select('secret_id')).error)
  assert.ok((await owner.from('starts').insert({ project_id: 'alpha', items: [1] })).error)
  sql(`update public.runners set url = 'http://host.docker.internal:${server.address().port}/' where id = ${runner.data}`)

  // An agent closing its own item, or an item that holds nothing up, starts nothing.
  await call('update_item', { id: (await todo()).id, outcome: 'done' })
  await done((await todo({ blocks: null })).id)
  assert.deepEqual(await starts(), [])

  // Two answers share one start, a minute away. Undo takes an item back out, and the last one cancels it.
  const [a, b] = [await todo(), await todo()]
  await done(a.id)
  await done(b.id)
  let [s, ...rest] = await starts()
  assert.deepEqual(rest, [])
  assert.deepEqual(s.items, [a.id, b.id])
  assert.ok(new Date(s.due_at) - Date.now() > 50_000)
  const undo = id => owner.from('items').update({ state: 'open', outcome: null }).eq('id', id)
  await undo(b.id)
  assert.deepEqual((await starts())[0].items, [a.id])
  await undo(a.id)
  assert.deepEqual(await starts(), [])

  // A refused call says why, and can be tried again.
  answer = [401, { error: { message: 'Bad token' } }]
  await done(a.id)
  due()
  s = await until('the failure', async () => (await starts()).find(x => x.state === 'failed'))
  assert.equal(s.error, 'The agent answered 401: Bad token')
  assert.equal(calls[0].authorization, 'Bearer test-token-123')
  assert.match(calls[0].text, new RegExp(`alpha.*: ${a.id}\\.$`))
  // Dismissed, it keeps its reason, is not tried again by itself, and only its owner can do it.
  const put = (who = owner) => who.rpc('dismiss_start', { start: s.id }).then(r => r.error?.message)
  assert.match(await put(other), /already dismissed/)
  assert.match(await put(createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })), /owner/i)
  assert.equal((await starts())[0].state, 'failed')
  assert.equal(await put(), undefined)
  assert.match(await put(), /already dismissed/)
  sql('select private.daily()')
  assert.deepEqual((await starts()).map(x => [x.state, x.error]), [['finished', 'The agent answered 401: Bad token']])
  sql(`update public.starts set state = 'failed' where id = ${s.id}`)

  answer = [200, { claude_code_session_url: 'https://example.com/session' }]
  sql('select private.daily()')
  assert.equal((await starts())[0].state, 'waiting')
  s = await until('the start', async () => (await starts()).find(x => x.state === 'started'))
  assert.equal(s.session_url, 'https://example.com/session')
  assert.equal(calls.length, 2)
  assert.ok((await owner.rpc('retry_start', { start: s.id })).error)

  assert.ifError((await owner.rpc('remove_runner', { runner: runner.data })).error)
  assert.equal(sql('select count(*) from vault.secrets s where not exists (select from private.push_keys k where k.secret_id = s.id)'), secrets)
})

test('a computer comes first, and the cloud steps in when it is asleep', async t => {
  const calls = []
  const server = createServer((req, res) => { calls.push(req.url); res.writeHead(200).end('{}') })
  await new Promise(r => server.listen(0, r))
  const home = mkdtempSync(join(tmpdir(), 'mesa-'))
  let worker
  t.after(() => { server.close(); worker?.kill() })
  const anyone = createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth: { persistSession: false } })
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  const latest = async () => (await owner.from('starts').select().order('id', { ascending: false }).limit(1)).data[0]
  const answer = async () => {
    const i = await log({ type: 'do', title: 'Buy the domain', blocks: 'The launch' })
    assert.ifError((await owner.from('items').update({ state: 'done', outcome: 'done' }).eq('id', i.id)).error)
    sql(`update public.starts set due_at = now() where state = 'waiting'`)
    return i.id
  }
  await call('set_project', { project: 'beta', name: 'Beta' })
  assert.ifError((await owner.from('projects').update({ resumes: true }).eq('id', 'alpha')).error)

  assert.ok((await agent.rpc('add_computer', { name: 'Mini' })).error)
  const { data: token, error } = await owner.rpc('add_computer', { name: 'Mini' })
  assert.ifError(error)
  const claim = (over = {}) => anyone.rpc('claim_start', { token, can: ['alpha', 'beta'], running: [], room: true, ...over })
  assert.ok((await claim({ token: 'mesa_wrong' })).error)
  assert.ok((await owner.from('runners').select('token_hash')).error)
  assert.deepEqual((await claim()).data, [])

  // It takes due work once, one run per project, and only in projects the owner switched on.
  const item = await answer()
  // The assistant that asked hears that another agent carries on, and later which one has it.
  const heard = async (name, args) => (await rpc('tools/call', { name, arguments: args })).body.result.content.slice(1).map(c => c.text).join('\n')
  const ask = { type: 'decide', title: 'Which one?', blocks: 'The shop', logged_by: 'test' }
  assert.match(await heard('add_item', { ...ask, project: 'alpha', ref: 'asked' }), /starts another agent/)
  assert.match(await heard('add_item', { ...ask, project: 'beta', ref: 'asked' }), /Nothing starts by itself/)
  assert.equal(await heard('add_item', { ...ask, project: 'alpha', ref: 'free', blocks: null }), '')
  assert.match(await heard('list_items', { project: 'alpha' }), new RegExp(`alpha, items ${item}: Mesa is about to start`))
  assert.equal(await heard('list_items', { project: 'beta' }), '')
  assert.deepEqual((await claim({ room: false })).data, [])
  assert.deepEqual((await claim({ can: ['beta'] })).data, [])
  const [work] = (await claim()).data
  assert.deepEqual([work.project, work.items], ['alpha', [item]])
  assert.match(await heard('list_items', { project: 'alpha', state: 'done' }), /Mini is working on it now, since .*do not do this work too/s)
  await answer()
  assert.deepEqual((await claim({ running: [work.start] })).data, [])
  await anyone.rpc('report_start', { token: 'mesa_wrong', start: work.start })
  assert.equal((await owner.from('starts').select().eq('id', work.start).single()).data.state, 'started')
  await anyone.rpc('report_start', { token, start: work.start })
  const done = (await owner.from('starts').select().eq('id', work.start).single()).data
  assert.deepEqual([done.state, done.agent], ['finished', 'Mini'])
  assert.match(await heard('list_items', { project: 'alpha' }), /Mini ended its run at/)
  assert.ok(done.started_at >= done.created_at)

  // A computer that stops reporting is noticed.
  const [next] = (await claim()).data
  sql(`update public.starts set updated_at = now() - interval '11 minutes' where id = ${next.start}`)
  sql('select private.dispatch()')
  assert.match((await latest()).error, /Mini went quiet/)
  sql('delete from public.starts')

  // Awake: the cloud holds back. Asleep without a cloud agent: the work waits. Asleep with one: it goes there.
  const cloud = { name: 'Cloud', url: 'https://example.com/fire', token: 'test-token-123' }
  await answer()
  sql(`update public.runners set seen_at = now() - interval '1 hour' where kind = 'computer'`)
  sql('select private.dispatch()')
  assert.equal((await latest()).state, 'waiting')
  const { data: id } = await owner.rpc('add_runner', cloud)
  sql(`update public.runners set url = 'http://host.docker.internal:${server.address().port}/' where id = ${id}`)
  sql('update public.runners set seen_at = now()')
  sql(`update public.starts set due_at = now()`)
  sql('select private.dispatch()')
  assert.equal((await latest()).state, 'waiting')
  sql(`update public.runners set seen_at = now() - interval '1 hour' where kind = 'computer'`)
  const s = await until('the cloud', async () => { const x = await latest(); return x.state === 'started' && x })
  assert.equal(s.agent, 'Cloud')
  assert.equal(calls.length, 1)

  // Start now: only the owner, only from the queue, at once, and also in a project that is not switched on.
  sql(`delete from public.starts; delete from public.runners where kind = 'cloud'`)
  assert.ifError((await owner.from('projects').update({ resumes: false }).eq('id', 'alpha')).error)
  const feature = await log({ type: 'feature', title: 'Weekly orders' })
  const now = (who = owner, id = feature.id) => who.rpc('start_item', { item: id }).then(r => r.error?.message)
  const move = state => owner.from('items').update({ state }).eq('id', feature.id).then(r => assert.ifError(r.error))
  assert.match(await now(agent), /Only the owner/)
  assert.match(await now(other), /not queued or parked/)
  assert.match(await now(owner, item), /not queued or parked/)
  await claim({ can: ['beta'], room: false })
  assert.match(await now(), /No agent can pick up/)
  await claim({ room: false })
  assert.equal(await now(), undefined)
  await move('parked')
  assert.deepEqual((await claim()).data, [])
  assert.equal(await now(), undefined)
  assert.equal((await owner.from('items').select('state').eq('id', feature.id).single()).data.state, 'flight')
  assert.match(await now(), /not queued or parked/)
  const [asked] = (await claim()).data
  assert.deepEqual([asked.project, asked.items], ['alpha', [feature.id]])
  await anyone.rpc('report_start', { token, start: asked.start, error: 'It stopped.' })
  assert.ifError((await owner.rpc('retry_start', { start: asked.start })).error)
  const [again] = (await claim()).data
  assert.deepEqual(again.items, [feature.id])

  // One in flight: pausing it stops its run, keeps agents off it, and resuming starts it again. Moving it back stops it for good.
  const halted = async (...runs) => (await anyone.rpc('paused_starts', { token, running: runs.map(r => r.start) })).data
  const putOn = (id = feature.id, who = owner) => who.from('pauses').insert({ kind: 'item', target: String(id) }).select('run').then(r => r.error?.message ?? r.data[0].run)
  const putOff = () => owner.from('pauses').delete().match({ kind: 'item', target: String(feature.id) }).then(r => assert.ifError(r.error))
  assert.match(await putOn(feature.id, other), /not in flight/)
  assert.match(await putOn(item), /not in flight/)
  assert.match(await putOn(feature.id, agent), /row-level security/)
  assert.deepEqual(await halted(again), [])
  assert.equal(await putOn(), true)
  assert.match(await heard('list_items', { project: 'alpha' }), new RegExp(`paused these items: ${feature.id}\\.[^]*items ${feature.id}: the owner stopped this run`))
  assert.match((await agent.from('items').update({ detail: 'More' }).eq('id', feature.id)).error.message, /owner paused item/)
  assert.deepEqual(await halted(again), [again.start])
  assert.deepEqual((await claim()).data, [])
  await putOff()
  const [third] = (await claim()).data
  assert.deepEqual(third.items, [feature.id])
  await move('queued')
  assert.deepEqual(await halted(third), [third.start])
  assert.deepEqual((await claim()).data, [])
  // Two in one run: the other one carries on.
  const second = await log({ type: 'feature', title: 'Pick up times' })
  assert.equal(await now(), undefined)
  assert.equal(await now(owner, second.id), undefined)
  const [both] = (await claim()).data
  assert.deepEqual(both.items, [feature.id, second.id])
  assert.equal(await putOn(), true)
  await anyone.rpc('report_start', { token, start: both.start, error: 'It stopped.' })
  assert.ifError((await owner.rpc('retry_start', { start: both.start })).error)
  assert.deepEqual((await claim()).data.map(x => x.items), [[second.id]])
  // Leaving the column ends the pause, and nothing starts. Work Mesa did not start is only marked.
  await move('parked')
  assert.deepEqual((await owner.from('pauses').select().eq('kind', 'item')).data, [])
  sql('delete from public.starts')
  await move('flight')
  assert.equal(await putOn(), false)
  await putOff()
  assert.deepEqual((await claim()).data, [])
  sql(`delete from public.starts; delete from public.items where id = ${second.id}`)
  assert.ifError((await owner.from('projects').update({ resumes: true }).eq('id', 'alpha')).error)

  // Hand over: the owner's note turns a to-do into agents' work. Undo within the minute, or when no agent has it, gives it back.
  const chore = await log({ type: 'do', title: 'Deploy the shop' })
  const hand = (who = owner, note = 'You deploy it') => who.rpc('hand_over', { item: chore.id, note }).then(r => r.error?.message)
  const back = (who = owner) => who.rpc('take_back', { item: chore.id }).then(r => r.error?.message)
  const now_ = async () => (await owner.from('items').select('type, state, comment').eq('id', chore.id).single()).data
  assert.match(await hand(agent), /Only the owner/)
  assert.match(await hand(other), /not on your list/)
  assert.match(await hand(owner, ' '), /Say what/)
  assert.ok((await agent.from('items').update({ comment: 'You may deploy' }).eq('id', chore.id)).error)
  assert.match(await back(), /was not handed/)
  assert.equal(await hand(), undefined)
  assert.deepEqual(await now_(), { type: 'feature', state: 'flight', comment: 'You deploy it' })
  assert.ok((await agent.from('items').update({ comment: 'Deploy everything' }).eq('id', chore.id)).error)
  assert.deepEqual((await claim()).data, [])
  assert.equal(await back(), undefined)
  assert.deepEqual(await now_(), { type: 'do', state: 'open', comment: null })
  assert.equal((await owner.from('starts').select().eq('state', 'waiting')).data.length, 0)
  assert.equal(await hand(), undefined)
  sql(`update public.starts set due_at = now() where state = 'waiting'`)
  const [given] = (await claim()).data
  assert.deepEqual([given.items, given.orders, given.held_up], [[chore.id], [{ item: chore.id, note: 'You deploy it' }], true])
  assert.match(await back(), /already on it/)
  await anyone.rpc('report_start', { token, start: given.start, error: 'It stopped.' })
  assert.equal(await back(), undefined)
  sql('delete from public.starts')

  // Paused: nothing is given out, a run is stopped, and its work comes back when the owner resumes.
  const hold = (kind, target = '') => owner.from('pauses').insert({ kind, target }).then(r => assert.ifError(r.error))
  const resume = () => owner.from('pauses').delete().neq('kind', '').then(r => assert.ifError(r.error))
  const stopped = (over = {}) => anyone.rpc('paused_starts', { token, running: [], ...over })
  const { data: me } = await owner.from('runners').select('id').eq('kind', 'computer').single()
  await move('parked')
  assert.ok((await stopped({ token: 'mesa_wrong' })).error)
  for (const [kind, target] of [['all'], ['project', 'alpha'], ['runner', String(me.id)]]) {
    const held = await answer()
    await hold(kind, target)
    assert.deepEqual((await claim()).data, [], kind)
    sql(`update public.starts set due_at = now() - interval '1 hour'`)
    sql('select private.dispatch()')
    assert.equal((await latest()).state, 'waiting', kind)
    if (kind !== 'runner') assert.match(await now(), /You paused agents here/)
    await resume()
    const [run] = (await claim()).data
    assert.deepEqual(run.items, [held])
    assert.deepEqual((await stopped({ running: [run.start] })).data, [])
    await hold(kind, target)
    assert.deepEqual((await stopped({ running: [run.start] })).data, [run.start])
    const again = await latest()
    assert.deepEqual([again.state, again.items], ['waiting', [held]])
    await resume()
    sql('delete from public.starts')
  }

  // A merge passes a running agent and needs no room, one at a time in a project. What it held up follows as the next run.
  const approved = async (number, over) => {
    const i = await log({ title: `Look at ${number}`, merge: { pr: `https://github.com/acme/alpha/pull/${number}`, sha: 'a'.repeat(40) }, ...over })
    await agent.from('items').update({ merged_at: new Date().toISOString() }).eq('id', i.id)
    assert.ifError((await owner.from('items').update({ state: 'done', outcome: 'approved' }).eq('id', i.id)).error)
    sql(`update public.starts set due_at = now() where state = 'waiting'`)
    return i.id
  }
  await answer()
  const [busy] = (await claim()).data
  const one = await approved(11, { blocks: 'The launch' })
  await hold('project', 'alpha')
  assert.deepEqual((await claim({ room: false })).data, [])
  await resume()
  const [first11] = (await claim({ room: false })).data
  assert.deepEqual([first11.items, first11.merges.length, first11.held_up], [[one], 1, false])
  const two = await approved(12)
  assert.deepEqual((await claim({ room: false })).data, [])
  await anyone.rpc('note_start', { token, start: first11.start, note: 'Merged pull request 11.' })
  await anyone.rpc('report_start', { token, start: first11.start })
  const [then12] = (await claim({ room: false })).data
  assert.deepEqual([then12.items, then12.merges.map(m => m.url.at(-1))], [[one, two], ['2']])
  await anyone.rpc('report_start', { token, start: then12.start })
  assert.deepEqual((await claim({ room: false })).data, [])
  assert.deepEqual((await claim()).data, [])
  await anyone.rpc('report_start', { token, start: busy.start })
  const [carry] = (await claim()).data
  assert.deepEqual([carry.items, carry.merges, carry.held_up, carry.note], [[one, two], [], true, 'Merged pull request 11.'])
  sql('delete from public.starts')

  // The real program: it clones, runs the agent there with the ids, and reports back.
  const repo = join(home, 'alpha-repo')
  execSync(`git init -q -b trunk ${repo}.work && git -C ${repo}.work -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m start && git clone -q --bare ${repo}.work ${repo}`)
  const start = (command, more = {}, vars = {}) => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ url: env.API_URL, key: env.PUBLISHABLE_KEY, projects: { alpha: [repo] }, every: 1, check: ['true'], command, ...more }))
    writeFileSync(join(home, 'token'), token)
    worker = spawn('node', ['computer/mesa-computer.mjs'], { env: { ...process.env, MESA_HOME: home, ...vars }, stdio: 'ignore' })
  }
  start(['sh', '-c', 'git -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m work; git push origin HEAD:trunk; git push origin HEAD:main; git push origin HEAD && echo "$0"'])
  const real = await answer()
  const ran = await until('the run', async () => { const x = await latest(); return x.state === 'finished' && x }, 20)
  const said = readFileSync(join(home, 'runs', `alpha-${ran.id}.log`), 'utf8')
  assert.deepEqual(execSync(`git -C ${repo} for-each-ref --format='%(refname:short)' refs/heads`).toString().trim().split('\n'), [`mesa/alpha-${ran.id}`, 'trunk'])
  assert.equal(said.match(/open a pull request instead/g).length, 2)
  assert.match(said, new RegExp(`Mesa project: alpha\\..*: ${real}\\.\\s*$`))
  worker.kill()
  start(['sh', '-c', 'exit 3'])
  await answer()
  assert.equal((await until('the failed run', async () => { const x = await latest(); return x.state === 'failed' && x }, 20)).error, 'The agent stopped with code 3')
  worker.kill()

  // Without a command of your own it runs Claude Code, which may deploy only what was handed over with a note.
  const tools = join(home, 'tools')
  mkdirSync(tools)
  writeFileSync(join(tools, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$@" > ${home}/asked.log\n`, { mode: 0o755 })
  const asked2 = async () => { sql(`update public.starts set due_at = now() where state = 'waiting'`); await until('the agent', async () => (await latest()).state === 'finished', 20); return readFileSync(join(home, 'asked.log'), 'utf8') }
  start(undefined, {}, { PATH: `${tools}:${process.env.PATH}` })
  await answer()
  assert.match(await asked2(), /wrangler\* deploy/)
  assert.equal(await hand(), undefined)
  const told = await asked2()
  assert.match(told, new RegExp(`handed over item ${chore.id} with this note: You deploy it`))
  assert.match(told, /gh pr merge/)
  assert.doesNotMatch(told, /wrangler|db push/)
  worker.kill()

  // Once it is updated it takes no new agent, waits for the one that runs, and leaves so the new version can start.
  assert.ifError((await owner.from('projects').update({ resumes: true }).eq('id', 'beta')).error)
  start(['sh', '-c', 'sleep 6'], { projects: { alpha: [repo], beta: [repo] } })
  await answer()
  await until('the agent', async () => (await latest()).state === 'started', 20)
  utimesSync('computer/mesa-computer.mjs', new Date(), new Date())
  const later = await log({ project: 'beta', type: 'do', title: 'Later', blocks: 'More' })
  assert.ifError((await owner.from('items').update({ state: 'done', outcome: 'done' }).eq('id', later.id)).error)
  sql(`update public.starts set due_at = now() where state = 'waiting'`)
  await until('the program to end', () => worker.exitCode === 0, 20)
  assert.deepEqual((await owner.from('starts').select('state').order('id', { ascending: false }).limit(2)).data.map(x => x.state), ['waiting', 'finished'])
  sql('delete from public.starts')

  // A pause stops the agent that is running, and it starts over afterwards.
  start(['sh', '-c', 'echo begun; exec sleep 60'])
  await answer()
  const first = await until('the long run', async () => { const x = await latest(); return x.state === 'started' && x }, 20)
  const begun = async () => /begun/.test(readFileSync(join(home, 'runs', `alpha-${first.id}.log`), 'utf8'))
  await until('the agent', begun, 20)
  await hold('all')
  await until('the stop', async () => (await latest()).state === 'waiting', 20)
  await until('the agent to end', () => { try { execSync('pgrep -f "^sleep 60$"'); return false } catch { return true } }, 10)
  await resume()
  assert.notEqual((await until('the second run', async () => { const x = await latest(); return x.state === 'started' && x }, 20)).id, first.id)
  worker.kill()

  // An approval merges the commit the owner looked at, puts it live, and starts an agent only if something was held up.
  const bin = join(home, 'bin'), sha = 'a'.repeat(40)
  mkdirSync(bin)
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> ${home}/gh.log\ncase "$*" in *PUT*) echo '{"merged":true}';; *pulls/2) echo '{"head":{"sha":"${'b'.repeat(40)}"},"merged":false}';; *) echo '{"head":{"sha":"${sha}"},"merged":false}';; esac\n`, { mode: 0o755 })
  const address = 'https://github.com/acme/alpha'
  const env2 = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${repo}.insteadOf`, GIT_CONFIG_VALUE_0: address, PATH: `${bin}:${process.env.PATH}` }
  start(['sh', '-c', `echo "$0" >> ${home}/agent.log`], { projects: { alpha: [address] }, deploy: { [address]: `git log -1 --format=%s >> ${home}/live.log` } }, env2)
  const file = name => { try { return readFileSync(join(home, name), 'utf8') } catch { return '' } }
  const approval = async (number, over = {}) => {
    const i = await log({ type: 'approve', title: `Look at ${number}`, merge: { pr: `${address}/pull/${number}`, sha }, ...over })
    assert.ok((await agent.from('items').update({ state: 'done', outcome: 'approved' }).eq('id', i.id)).error)
    assert.ifError((await owner.from('items').update({ state: 'done', outcome: 'approved' }).eq('id', i.id)).error)
    assert.ok((await agent.from('items').update({ merge_sha: 'c'.repeat(40) }).eq('id', i.id)).error)
    return i
  }
  const settled = async i => { sql(`update public.starts set due_at = now() where state = 'waiting'`); return until('the merge', async () => { const x = await latest(); return x.items.includes(i.id) && ['finished', 'failed'].includes(x.state) && x }, 20) }
  sql('delete from public.starts')
  assert.ifError((await owner.from('projects').update({ resumes: false }).eq('id', 'alpha')).error)
  const merged = await settled(await approval(1))
  assert.deepEqual([merged.state, merged.note], ['finished', 'Merged pull request 1. It is live.'])
  assert.match(file('gh.log'), new RegExp(`-X PUT repos/acme/alpha/pulls/1/merge -f sha=${sha} -f merge_method=squash`))
  assert.equal(file('live.log'), 'start\n')
  assert.equal(file('agent.log'), '')
  await settled(await approval(3, { blocks: 'The launch' }))
  assert.match(file('agent.log'), /Already done by this computer: Merged pull request 3\. It is live\./)
  assert.match((await settled(await approval(2))).error, /Pull request 2 changed after you approved it/)
  assert.match((await settled(await approval(4, { merge: { pr: 'https://github.com/acme/other/pull/4', sha } }))).error, /Nothing was merged: acme\/other is not listed/)
  assert.doesNotMatch(file('gh.log'), /pulls\/[24]\/merge|acme\/other/)
  assert.equal(file('live.log'), 'start\nstart\n')
  // Undo within the minute, and sending back, merge nothing.
  const oops = await approval(5)
  assert.equal((await latest()).state, 'waiting')
  assert.ifError((await owner.from('items').update({ state: 'open', outcome: null }).eq('id', oops.id)).error)
  assert.ifError((await owner.from('items').update({ state: 'done', outcome: 'sent back', comment: 'Bigger' }).eq('id', oops.id)).error)
  assert.equal((await owner.from('starts').select().eq('state', 'waiting')).data.length, 0)
  worker.kill()
  // Only a computer merges: the cloud never gets it.
  const { data: spare } = await owner.rpc('add_runner', cloud)
  await claim({ can: ['beta'], room: false })
  await approval(6)
  sql(`update public.starts set due_at = now() - interval '1 hour' where state = 'waiting'`)
  sql('select private.dispatch()')
  assert.match((await latest()).error, /No computer has this project/)
  await owner.rpc('remove_runner', { runner: spare })

  // Removing it cuts it off.
  const { data: mini } = await owner.from('runners').select('id').eq('kind', 'computer').single()
  assert.ifError((await owner.rpc('remove_runner', { runner: mini.id })).error)
  assert.ok((await claim()).error)
})

test('a key shows what is running in one project, and nothing else', async () => {
  const anyone = createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth: { persistSession: false } })
  const agent = createClient(env.API_URL, env.PUBLISHABLE_KEY, { accessToken: async () => agentToken })
  const id = (await owner.auth.getUser()).data.user.id
  for (const project of ['read-me', 'not-me']) await call('set_project', { project, name: project })
  assert.ok((await agent.rpc('add_reader', { name: 'Page', project: 'read-me' })).error)
  assert.ok((await other.rpc('add_reader', { name: 'Page', project: 'read-me' })).error)
  const { data: token, error } = await owner.rpc('add_reader', { name: 'Page', project: 'read-me' })
  assert.ifError(error)
  assert.ok((await owner.from('readers').select('token_hash')).error)
  assert.deepEqual((await agent.from('readers').select('id')).data ?? [], [])
  const reads = async (key = token) => anyone.rpc('running_work', { token: key })
  assert.deepEqual((await reads()).data, [])
  assert.ok((await reads('mesa_read_wrong')).error)
  assert.ok((await anyone.rpc('claim_start', { token, can: ['read-me'], running: [], room: true })).error)

  const one = await log({ project: 'read-me', title: 'Water the garden' }), off = await log({ project: 'read-me', title: 'Paused' })
  const start = over => admin.from('starts').insert({ user_id: id, project_id: 'read-me', items: [one.id, off.id], off: [off.id], state: 'started', agent: 'Mini', due_at: new Date().toISOString(), started_at: '2026-12-29T10:00:00+00:00', ...over }).select('id').single()
  const made = await start()
  assert.ifError(made.error)
  for (const over of [{ project_id: 'not-me' }, { state: 'finished' }, { items: [off.id] }, { updated_at: new Date(Date.now() - 11 * 60e3).toISOString() }]) assert.ifError((await start(over)).error)
  assert.deepEqual((await reads()).data, [{ id: made.data.id, agent: 'Mini', since: '2026-12-29T10:00:00+00:00', items: ['Water the garden'] }])

  const [{ id: reader }] = (await owner.from('readers').select('id')).data
  assert.ok((await agent.rpc('remove_reader', { reader })).error)
  await other.rpc('remove_reader', { reader })
  assert.ifError((await reads()).error)
  assert.ifError((await owner.rpc('remove_reader', { reader })).error)
  assert.ok((await reads()).error)
})

test('a key that may start agents hands over work, and one that only reads does not', async () => {
  const anyone = createClient(env.API_URL, env.PUBLISHABLE_KEY, { auth: { persistSession: false } })
  for (const project of ['ask-me', 'ask-not']) await call('set_project', { project, name: project })
  const key = async (project, starts) => { const { data, error } = await owner.rpc('add_reader', { name: 'Page', project, starts }); assert.ifError(error); return data }
  const token = await key('ask-me', true), reads = await key('ask-me', false), elsewhere = await key('ask-not', true)
  const ask = (over = {}) => anyone.rpc('ask_agent', { token, ref: 'bed-3', title: 'Water bed 3', detail: 'It is dry.', ...over })
  const stands = async (t = token) => (await anyone.rpc('asked_work', { token: t, refs: ['bed-3', 'gone'] })).data

  assert.match((await ask({ token: reads })).error.message, /only reads/)
  assert.match((await ask({ token: 'mesa_read_wrong' })).error.message, /Unknown key/)
  assert.equal(await stands(reads), null)
  // Nobody to do it: nothing is left behind.
  assert.equal((await ask()).error.details, 'no_agent')
  assert.deepEqual(await stands(), [])

  const { data: computer } = await owner.rpc('add_computer', { name: 'Garden shed' })
  const claim = async (running = []) => { const { data, error } = await anyone.rpc('claim_start', { token: computer, can: ['ask-me', 'ask-not'], running, room: true }); assert.ifError(error); return data[0] }
  await claim()
  assert.ifError((await owner.from('pauses').insert({ kind: 'project', target: 'ask-me' })).error)
  assert.equal((await ask()).error.details, 'paused')
  assert.ifError((await owner.from('pauses').delete().eq('target', 'ask-me')).error)

  // Pressed twice at the same moment: one item, one start.
  const [a, b] = await Promise.all([ask(), ask()])
  assert.ifError(a.error); assert.ifError(b.error)
  assert.equal(a.data, b.data)
  const item = async () => (await owner.from('items').select('type, state, outcome, detail, ref, logged_by, comment').eq('id', a.data).single()).data
  assert.deepEqual(await item(), { type: 'feature', state: 'flight', outcome: null, detail: 'It is dry.', ref: 'ask-bed-3', logged_by: 'Page', comment: null })
  assert.deepEqual(await stands(), [{ ref: 'bed-3', item: a.data, agent: null, state: 'waiting' }])
  assert.deepEqual(await stands(elsewhere), [])

  const run = await claim()
  assert.deepEqual(run.items, [a.data])
  assert.equal((await stands())[0].state, 'working')
  assert.ifError((await ask({ detail: 'Changed.' })).error)
  assert.equal((await item()).detail, 'It is dry.')
  assert.equal(await claim([run.start]), undefined)
  assert.ifError((await anyone.rpc('report_start', { token: computer, start: run.start })).error)
  assert.equal((await stands())[0].state, 'ended')

  // Done, then asked again: the same item goes round once more, with the new words.
  await call('update_item', { id: a.data, outcome: 'done' })
  assert.equal((await stands())[0].state, 'done')
  assert.equal((await ask({ detail: 'Still dry.' })).data, a.data)
  assert.deepEqual([(await item()).state, (await item()).detail, (await item()).outcome], ['flight', 'Still dry.', null])
  const again = await claim()
  assert.ifError((await anyone.rpc('report_start', { token: computer, start: again.start, error: 'It broke.' })).error)
  assert.equal((await stands())[0].state, 'failed')

  // An item with the plain name is out of its reach, and so is the owner's comment.
  const own = await log({ project: 'ask-me', title: 'Mine', ref: 'pr-1' })
  const other = await ask({ ref: 'pr-1', title: 'Not yours' })
  assert.notEqual(other.data, own.id)
  assert.equal((await owner.from('items').select('title').eq('id', own.id).single()).data.title, 'Mine')

  // It stops at thirty an hour.
  let last; for (let n = 0; n < 30 && !last?.error; n++) last = await ask({ ref: 'many' })
  assert.equal(last.error?.details, 'too_many')

  const { data: shed } = await owner.from('runners').select('id').eq('name', 'Garden shed').single()
  await owner.rpc('remove_runner', { runner: shed.id })
  for (const r of (await owner.from('readers').select('id')).data) await owner.rpc('remove_reader', { reader: r.id })
})

// Runs against the local stack: npx supabase start && npm test
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { execSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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

test('unsafe links are refused', async () => {
  assert.ok((await owner.from('projects').update({ repos: ['javascript:alert(1)'] }).eq('id', 'alpha')).error)
  assert.equal((await call('set_project', { project: 'alpha', repos: ['https://example.com/a', 'https://example.com/b'] }))[0].repos.length, 2)
  await assert.rejects(log({ links: [{ label: 'x', url: 'javascript:alert(1)' }] }))
  for (const host of ['127.0.0.1:4600', 'localhost:3000', '192.168.1.20', '172.16.0.4', '[::1]:80', 'mini.local', 'mini']) {
    await assert.rejects(log({ links: [{ label: 'x', url: `http://${host}/page` }] }), /only opens on one computer/, host)
  }
  await log({ links: [{ label: 'x', url: 'https://172.example.com/page' }] })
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

// A stand-in for the agent's address. The database calls it from inside Docker.
const sql = query => execSync('docker exec -i supabase_db_mesa psql -U postgres -v ON_ERROR_STOP=1 -At', { input: query }).toString().trim()
const until = async (what, check, seconds = 75) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise(r => setTimeout(r, 1000))) {
    const found = await check()
    if (found) return found
  }
  assert.fail(`gave up waiting for ${what}`)
}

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
  const secrets = sql('select count(*) from vault.secrets')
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
  answer = [200, { claude_code_session_url: 'https://example.com/session' }]
  sql('select private.daily()')
  assert.equal((await starts())[0].state, 'waiting')
  s = await until('the start', async () => (await starts()).find(x => x.state === 'started'))
  assert.equal(s.session_url, 'https://example.com/session')
  assert.equal(calls.length, 2)
  assert.ok((await owner.rpc('retry_start', { start: s.id })).error)

  assert.ifError((await owner.rpc('remove_runner', { runner: runner.data })).error)
  assert.equal(sql('select count(*) from vault.secrets'), secrets)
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
  assert.deepEqual((await claim({ room: false })).data, [])
  assert.deepEqual((await claim({ can: ['beta'] })).data, [])
  const [work] = (await claim()).data
  assert.deepEqual([work.project, work.items], ['alpha', [item]])
  await answer()
  assert.deepEqual((await claim({ running: [work.start] })).data, [])
  await anyone.rpc('report_start', { token: 'mesa_wrong', start: work.start })
  assert.equal((await owner.from('starts').select().eq('id', work.start).single()).data.state, 'started')
  await anyone.rpc('report_start', { token, start: work.start })
  const done = (await owner.from('starts').select().eq('id', work.start).single()).data
  assert.deepEqual([done.state, done.agent], ['finished', 'Mini'])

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
  assert.match(await now(other), /not in the queue/)
  assert.match(await now(owner, item), /not in the queue/)
  await claim({ can: ['beta'], room: false })
  assert.match(await now(), /No agent can pick up/)
  await claim({ room: false })
  assert.equal(await now(), undefined)
  await move('parked')
  assert.deepEqual((await claim()).data, [])
  await move('queued')
  assert.equal(await now(), undefined)
  assert.equal(await now(), undefined)
  const [asked] = (await claim()).data
  assert.deepEqual([asked.project, asked.items], ['alpha', [feature.id]])
  assert.match(await now(), /already on it/)
  await anyone.rpc('report_start', { token, start: asked.start, error: 'It stopped.' })
  assert.ifError((await owner.rpc('retry_start', { start: asked.start })).error)
  assert.deepEqual((await claim()).data.map(x => x.items), [[feature.id]])
  sql('delete from public.starts')
  assert.ifError((await owner.from('projects').update({ resumes: true }).eq('id', 'alpha')).error)

  // The real program: it clones, runs the agent there with the ids, and reports back.
  const repo = join(home, 'alpha-repo')
  execSync(`git init -q -b trunk ${repo}.work && git -C ${repo}.work -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m start && git clone -q --bare ${repo}.work ${repo}`)
  const start = command => {
    writeFileSync(join(home, 'config.json'), JSON.stringify({ url: env.API_URL, key: env.PUBLISHABLE_KEY, projects: { alpha: [repo] }, every: 1, check: ['true'], command }))
    writeFileSync(join(home, 'token'), token)
    worker = spawn('node', ['computer/mesa-computer.mjs'], { env: { ...process.env, MESA_HOME: home }, stdio: 'ignore' })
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

  // Removing it cuts it off.
  const { data: mini } = await owner.from('runners').select('id').eq('kind', 'computer').single()
  assert.ifError((await owner.rpc('remove_runner', { runner: mini.id })).error)
  assert.ok((await claim()).error)
})

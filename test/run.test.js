import test from 'node:test'
import assert from 'node:assert/strict'
import { parseText, renderBlocks, inline } from '../src/text.js'
import { itemDetail } from '../src/detail.js'
import { shellLanguage, commandText, refusedCommand, selectComputer, stripAnsi, decodeOutput, runWords, elapsed,
  createOutpostClient, OutpostError, wordsBefore, passkeyMessage, pollRun, runStore, commandKey } from '../src/run.js'

const machines = [{ id: 's', name: 'Studio', online: true }, { id: 'l', name: 'Laptop', online: true }]
const ok = value => ({ ok: true, status: 200, json: async () => value })
const turn = () => new Promise(resolve => setImmediate(resolve))
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }

test('fences split computer names while preserving exact sources and old languages', () => {
  for (const [info, language, computer] of [['', '', undefined], ['sh', 'sh', undefined], ['sh on Studio', 'sh', 'Studio'], ['bash on Laptop', 'bash', 'Laptop'], ['sh on Mac mini', 'sh', 'Mac mini'], ['on Studio', '', 'Studio'], ['python', 'python', undefined], ['sh -x', 'sh -x', undefined]]) {
    const source = `Before.\n\n  \`\`\`${info}\necho garden\n\n  \`\`\` after\n`
    const blocks = parseText(source), code = blocks.find(b => b.type === 'command')
    assert.equal(blocks.map(b => b.source).join(''), source)
    assert.equal(code.language, language); assert.equal(code.computer, computer); assert.equal(code.text, 'echo garden\n\n')
  }
})
test('only enabled shell fences in open items offer Run; Copy contains only the command', () => {
  for (const language of ['', 'sh', 'bash', 'zsh', 'shell']) {
    const source = `\`\`\`${language} on Studio\necho garden\n\`\`\``
    const item = { id: 1, title: 'Garden', type: 'do', state: 'open', steps: [source], detail: source }
    const html = itemDetail(item, { outpostUrl: 'https://outpost.example.com' })
    assert.equal((html.match(/data-run /g) || []).length, 2)
    assert.match(html, /<code>echo garden\n<\/code><button type="button" data-copy/)
    assert.doesNotMatch(itemDetail(item), /data-run/)
    assert.doesNotMatch(itemDetail({ ...item, state: 'done' }, { outpostUrl: 'https://outpost.example.com' }), /data-run/)
  }
  for (const lang of ['python', 'js', 'json', 'sh -x']) assert.doesNotMatch(renderBlocks(parseText('```' + lang + '\necho garden\n```'), { run: true }), /data-run/)
  assert.doesNotMatch(inline('Use `echo garden`.'), /data-run/)
  assert.equal(shellLanguage(undefined), false)
  const dangerous = renderBlocks(parseText('```sh\necho\u202egarden\n```'), { run: true })
  assert.doesNotMatch(dangerous, /data-run/); assert.match(dangerous, /hidden or control/); assert.match(dangerous, /data-copy/)
})
test('preselection uses a named computer, a unique step name, or a sole computer; never offline', () => {
  assert.equal(selectComputer(machines, 'sTuDiO', 'Laptop').id, 's')
  assert.equal(selectComputer(machines, '', 'Run on Laptop.').id, 'l')
  assert.equal(selectComputer(machines, '', 'Studio and Laptop').id, '')
  assert.equal(selectComputer(machines, '', 'Not a Studiox').id, '')
  assert.equal(selectComputer([machines[1]], '', 'Garden').id, 'l')
  assert.equal(selectComputer(machines).id, '')
  assert.match(selectComputer(machines, 'Bakery', 'Studio').note, /does not know/)
  assert.equal(selectComputer(machines, 'Bakery', 'Studio').id, '')
  assert.equal(selectComputer([{ ...machines[0], online: false }]).id, '')
  assert.equal(selectComputer([{ ...machines[0], online: false }, machines[1]], 'Studio', 'Laptop').id, '')
  assert.equal(selectComputer([{ id: 'x', name: 'Studio (garden)', online: true }, machines[1]], '', 'On Studio (garden), run this.').id, 'x')
})
test('refuses controls, bidi and invisible formatting while preserving literal command whitespace', () => {
  for (const char of ['\0', '\x01', '\x08', '\r', '\x1b', '\x7f', '\x85', '\u061c', '\u200b', '\u200c', '\u200d', '\u202e', '\u2066', '\ufeff', '\u034f', '\u00ad', '\u00a0', '\u2028', '\u3164', '\u2800', '\ufe0f', '\u{e0001}']) assert.ok(refusedCommand('echo ' + char + 'garden'), char.codePointAt(0).toString(16))
  assert.equal(refusedCommand('printf "café"\n\tls garden\n'), '')
  assert.equal(commandText('  ls garden  \n'), '  ls garden  ')
  assert.equal(commandText('ls garden\n\n'), 'ls garden\n')
})
test('ANSI CSI, OSC, strings, incomplete sequences and C1 forms become plain output', () => {
  for (const input of ['\x1b[31mGarden\x1b[0m', '\x9b31mGarden\x9b0m', '\x1b]0;title\x07Garden', '\x1b]8;;https://example.com\x1b\\Garden\x1b]8;;\x1b\\', '\x9dtitle\x9cGarden', '\x1bPgarbage\x1b\\Garden', '\x1b(BGarden']) assert.equal(stripAnsi(input), 'Garden')
  assert.equal(stripAnsi('Garden\x1b[31'), 'Garden')
  assert.equal(stripAnsi('Garden\x1b]unclosed'), 'Garden')
  assert.equal(decodeOutput(Buffer.from('café <script>\n\x1b[32mGarden').toString('base64')), 'café <script>\nGarden')
})
test('status words and elapsed time', () => {
  for (const [status, code, words] of [['running', null, 'Running'], ['exited', 0, 'Finished'], ['exited', 1, 'Stopped with code 1'], ['killed', null, 'Stopped'], ['lost', null, 'Lost contact']]) assert.equal(runWords({ status, exitCode: code }), words)
  assert.equal(elapsed({ startedAt: 1000 }, 62000), '1m 1s')
  assert.equal(elapsed({ startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:01:02Z' }), '1m 2s')
})
test('client uses credentialed JSON, exact text minus final newline, encoded run IDs and bounded input', async () => {
  const requests = [], client = createOutpostClient('https://outpost.example.com', { fetch: async (url, options) => { requests.push([url, options]); return ok({ id: 'garden' }) } })
  await client.start('s', '  ls garden  \n'); await client.stop('a/b'); await client.input('garden', 'reply\n', true)
  assert.equal(requests[0][0], 'https://outpost.example.com/api/runs')
  assert.deepEqual(JSON.parse(requests[0][1].body), { machine: 's', command: '  ls garden  ' })
  assert.ok(requests.every(([, options]) => options.credentials === 'include' && options.headers['Content-Type'] === 'application/json'))
  assert.equal(requests[1][0], 'https://outpost.example.com/api/runs/a%2Fb/stop')
  assert.deepEqual(JSON.parse(requests[2][1].body), { data: 'reply\n', hidden: true })
  await assert.rejects(client.input('garden', 'é'.repeat(512) + '\n', false), /1024/)
  await assert.rejects(client.input('garden', 'no newline', false), /1024/)
  await assert.rejects(client.start('s', 'echo\u202egarden'), /hidden or control/)
  assert.equal(requests.length, 3)
})
test('401 signs out without a retry; 403, 404, 409 and 429 retain specific explanations', async () => {
  for (const status of [401, 403, 404, 409, 429]) {
    let calls = 0, changes = 0
    const client = createOutpostClient('https://outpost.example.com', { fetch: async () => { calls++; return { ok: false, status } } })
    client.loggedIn = true; client.subscribe(() => changes++)
    await assert.rejects(client.start('s', 'ls garden'), error => error.status === status && !error.uncertain)
    assert.equal(calls, 1); assert.equal(client.loggedIn, status === 401 ? false : true); assert.equal(changes, status === 401 ? 1 : 0)
  }
})
test('a lost, malformed, server-error or timed-out start answer is uncertain and is never retried', async () => {
  for (const fetch of [async () => { throw new TypeError('lost') }, async () => ({ ok: false, status: 503 }), async () => ({ ok: true, json: async () => { throw new Error('invalid') } }), () => new Promise(() => {})]) {
    let calls = 0
    const client = createOutpostClient('https://outpost.example.com', { timeout: 10, fetch: (...args) => { calls++; return fetch(...args) } })
    await assert.rejects(client.start('s', 'ls garden'), error => error.uncertain && /may have started/.test(error.message)); assert.equal(calls, 1)
  }
})
test('passkey preparation is shared, expires, and credentials.get runs synchronously in the tap', async () => {
  let now = 0, gets = 0; const paths = [], options = deferred()
  const client = createOutpostClient('https://outpost.example.com', { now: () => now,
    publicKeys: { parseRequestOptionsFromJSON: options => ({ ...options, parsed: true }) },
    credentials: { get({ publicKey }) { gets++; assert.equal(publicKey.parsed, true); return Promise.resolve({ toJSON: () => ({ id: 'credential' }) }) } },
    fetch: async url => { paths.push(url.split('/api/')[1]); return url.endsWith('/options') ? options.promise : ok({ ok: true }) },
  })
  const a = client.prepareUnlock(), b = client.prepareUnlock(); assert.equal(a, b)
  options.resolve(ok({ challengeId: 'one', options: { rpId: 'outpost.example.com' } })); await a
  await client.prepareUnlock(); assert.equal(paths.length, 1)
  const unlock = client.unlock(); assert.equal(gets, 1); assert.equal(client.unlock(), unlock)
  await unlock; assert.equal(client.loggedIn, true); assert.deepEqual(paths, ['auth/login/options', 'auth/login/verify'])
  await client.prepareUnlock(); assert.equal(paths.length, 3)
  now = 270001; assert.equal(client.unlockReady, false)
  await assert.rejects(client.unlock(), /expired/); assert.equal(gets, 1)
  await client.prepareUnlock(); assert.equal(paths.length, 4)
})
test('cancelled passkeys are quiet, reusable; SecurityError explains related-origin failure', async () => {
  let requests = 0
  const client = createOutpostClient('https://outpost.example.com', { fetch: async () => { requests++; return ok({ challengeId: 'one', options: {} }) },
    publicKeys: { parseRequestOptionsFromJSON: x => x }, credentials: { get: () => Promise.reject(Object.assign(new Error('cancelled'), { name: 'NotAllowedError' })) } })
  await client.prepareUnlock(); await assert.rejects(client.unlock(), { name: 'NotAllowedError' }); await client.prepareUnlock()
  assert.equal(requests, 1); assert.equal(passkeyMessage({ name: 'NotAllowedError' }), '')
  assert.match(passkeyMessage({ name: 'SecurityError' }), /Open Outpost/)
})
test('rate-limited challenge fetch is not automatically repeated', async () => {
  let requests = 0
  const client = createOutpostClient('https://outpost.example.com', { fetch: async () => { requests++; return { ok: false, status: 429 } },
    publicKeys: { parseRequestOptionsFromJSON: x => x }, credentials: { get() {} } })
  await assert.rejects(client.prepareUnlock(), { status: 429 }); await assert.rejects(client.prepareUnlock(), { status: 429 }); assert.equal(requests, 1)
})
test('polling waits for each answer, then one second; hidden pages pause, finished runs stop', async () => {
  const pending = [], scheduled = new Map(), updates = []; let handle = 0, calls = 0
  class Page extends EventTarget { hidden = false }
  const doc = new Page(), client = createOutpostClient('https://outpost.example.com', { fetch: () => { calls++; const request = deferred(); pending.push(request); return request.promise } })
  const stop = pollRun(client, 'garden', { document: doc, onRun: run => updates.push(run.status), onError: error => assert.fail(error.message), schedule: (fn, delay) => { assert.equal(delay, 1000); scheduled.set(++handle, fn); return handle }, cancel: id => scheduled.delete(id) })
  assert.equal(calls, 1); assert.equal(scheduled.size, 0)
  pending.shift().resolve(ok({ status: 'running' })); await turn(); assert.equal(scheduled.size, 1)
  doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); assert.equal(scheduled.size, 0)
  doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange')); assert.equal(calls, 2)
  doc.dispatchEvent(new Event('visibilitychange')); assert.equal(calls, 2)
  pending.shift().resolve(ok({ status: 'exited', exitCode: 0 })); await turn(); assert.equal(scheduled.size, 0)
  doc.dispatchEvent(new Event('visibilitychange')); assert.equal(calls, 2); assert.deepEqual(updates, ['running', 'exited']); stop()
})
test('a polling 401 stops and reports while retaining the last good output for the caller', async () => {
  let calls = 0, next, error, last
  const client = createOutpostClient('https://outpost.example.com', { fetch: async () => ++calls === 1 ? ok({ status: 'running', output: 'R2FyZGVu' }) : { ok: false, status: 401 } })
  pollRun(client, 'garden', { onRun: run => { last = run }, onError: value => { error = value }, schedule: fn => { next = fn; return 1 }, cancel() {} })
  await turn(); await next(); assert.equal(error.status, 401); assert.equal(last.output, 'R2FyZGVu'); assert.equal(calls, 2)
})
test('polling outlasts a brief drop in the connection but not a lasting one', async () => {
  const good = ok({ status: 'running' }), answers = [good, null, null, null, null, good, null, null, null, null, null]
  let next, error, runs = 0
  const client = createOutpostClient('https://outpost.example.com', { fetch: async () => { const a = answers.shift(); if (!a) throw new TypeError('Load failed'); return a } })
  pollRun(client, 'garden', { onRun: () => runs++, onError: value => { error = value }, schedule: fn => { next = fn; return 1 }, cancel() {} })
  await turn(); for (let n = 0; n < 9; n++) await next()
  assert.equal(runs, 2); assert.equal(error, undefined)
  await next(); assert.match(error.message, /Could not reach Outpost/)
})
test('stop and reply accept an answer without a body', async () => {
  const client = createOutpostClient('https://outpost.example.com', { fetch: async () => new Response(null, { status: 204 }) })
  assert.equal(await client.stop('garden'), null); assert.equal(await client.input('garden', 'yes\n', false), null)
})
test('the words before a command name its computer, but not those before an earlier command', () => {
  const el = (text, command) => ({ textContent: text, matches: () => !!command })
  const chain = els => els.reduce((before, e) => Object.assign(e, { previousElementSibling: before }), null)
  const block = chain([el('On Laptop:'), el('ls', true), el('On Studio, open it:'), el('ls')])
  assert.equal(wordsBefore({ closest: s => s === '.command-block' ? block : null }), 'On Studio, open it:')
  assert.equal(wordsBefore({ closest: s => s === '.detail-steps li' ? { querySelector: () => ({ dataset: { stepText: 'On Laptop' } }) } : null }), 'On Laptop')
})
test('identifier storage is capped, tolerates denied/corrupt storage and excludes command/output', async () => {
  let data = ''; const storage = { getItem: () => data, setItem: (_, value) => { data = value } }, store = runStore(storage)
  const key = await commandKey(1, 'ls garden\n', 'https://outpost.example.com')
  assert.notEqual(key, await commandKey(1, 'ls bakery\n', 'https://outpost.example.com'))
  assert.notEqual(key, await commandKey(2, 'ls garden\n', 'https://outpost.example.com'))
  store.put(key, 's', 'one'); store.put(key, 'l', 'two'); store.put(key, 's', 'three')
  assert.equal(runStore(storage).find(key, 's').id, 'three'); assert.equal(store.find(key).id, 'three')
  assert.doesNotMatch(data, /ls garden|output/)
  for (let n = 0; n < 60; n++) store.put('key' + n, 's', 'run' + n)
  assert.equal(JSON.parse(data).length, 40)
  const blocked = runStore({ getItem() { throw new Error() }, setItem() { throw new Error() } }); blocked.put(key, 's', ''); assert.equal(blocked.find(key).id, ''); blocked.remove(key, 's'); assert.equal(blocked.find(key), undefined)
  assert.equal(runStore({ getItem: () => '{bad' }).find(key), undefined)
})

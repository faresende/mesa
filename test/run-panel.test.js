import test from 'node:test'
import assert from 'node:assert/strict'
import { createOutpostClient, installRunPanels } from '../src/run.js'

// A small DOM/event harness for controller behaviour, not a layout substitute.
// Real layout and browser checks live in design/run-check.cjs.
const dataKey = name => name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
class Node {
  constructor(tag, doc) { this.tagName = tag; this.ownerDocument = doc; this.children = []; this.dataset = {}; this.attributes = {}; this.listeners = []; this.value = ''; this.text = ''; this.className = ''; this.hidden = false }
  get parentElement() { return this.parent }
  get isConnected() { return this === this.ownerDocument.body || !!this.parent?.isConnected }
  get textContent() { return this.text + this.children.map(x => x.textContent).join('') }
  set textContent(value) { this.replaceChildren(); this.text = String(value); this.changed() }
  changed() { if (this.isConnected) this.ownerDocument.notify() }
  append(...nodes) { for (const node of nodes) { node.remove(); node.parent = this; this.children.push(node) } this.changed() }
  replaceChildren(...nodes) { for (const child of this.children) child.parent = null; this.children = []; this.text = ''; this.append(...nodes) }
  remove() { if (!this.parent) return; const parent = this.parent; parent.children = parent.children.filter(x => x !== this); this.parent = null; parent.changed() }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name.startsWith('data-')) this.dataset[dataKey(name)] = String(value); if (name === 'id') this.id = String(value) }
  getAttribute(name) { return name.startsWith('data-') ? this.dataset[dataKey(name)] ?? null : this.attributes[name] ?? null }
  hasAttribute(name) { return this.getAttribute(name) != null }
  removeAttribute(name) { delete this.attributes[name]; if (name.startsWith('data-')) delete this.dataset[dataKey(name)] }
  matches(selector) {
    const parts = selector.split(' '), tail = parts.pop()
    const tag = tail.match(/^[a-z]+/i)?.[0]
    if (tag && this.tagName !== tag) return false
    const id = tail.match(/#([\w-]+)/)?.[1]; if (id && this.id !== id) return false
    if ([...tail.matchAll(/\.([\w-]+)/g)].some(([, cls]) => !this.className.split(' ').includes(cls))) return false
    for (const [, name, value] of tail.matchAll(/\[([\w-]+)(?:=([^\]]+))?\]/g)) if (!this.hasAttribute(name) || value !== undefined && this.getAttribute(name) !== value.replaceAll('"', '')) return false
    if (parts.length) return !!this.parent?.closest(parts.join(' '))
    return true
  }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector) || null }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]) }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null }
  contains(node) { return node === this || this.children.some(child => child.contains(node)) }
  focus() { this.ownerDocument.activeElement = this }
  addEventListener(type, fn, capture = false) { this.listeners.push({ type, fn, capture: capture === true }) }
  removeEventListener(type, fn) { this.listeners = this.listeners.filter(x => x.type !== type || x.fn !== fn) }
  emit(type, extra = {}) {
    const event = { type, target: this, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true }, stopImmediatePropagation() { this.stopped = true }, ...extra }
    const path = [this]; while (path.at(-1).parent) path.push(path.at(-1).parent)
    if (!path.includes(this.ownerDocument)) path.push(this.ownerDocument)
    for (const capture of [true, false]) for (const node of capture ? [...path].reverse() : path) for (const listener of node.listeners || []) {
      if (event.stopped) return event
      if (listener.type === type && listener.capture === capture) listener.fn(event)
    }
    return event
  }
  click() { if (!this.disabled) { this.focus(); this.emit('click') } }
}
function documentHarness() {
  const doc = { listeners: [], observers: new Set(), hidden: false }
  doc.body = new Node('body', doc); doc.activeElement = doc.body
  doc.notify = () => { if (!doc.queued) { doc.queued = true; queueMicrotask(() => { doc.queued = false; for (const observer of doc.observers) observer.callback() }) } }
  doc.createElement = tag => new Node(tag, doc)
  doc.querySelectorAll = selector => doc.body.querySelectorAll(selector)
  doc.querySelector = selector => doc.body.querySelector(selector)
  doc.addEventListener = Node.prototype.addEventListener; doc.removeEventListener = Node.prototype.removeEventListener
  doc.defaultView = { navigator: { clipboard: { writeText: async () => {} } }, MutationObserver: class {
    constructor(callback) { this.callback = callback }
    observe() { doc.observers.add(this) }
    disconnect() { doc.observers.delete(this) }
  } }
  return doc
}
function mount(doc, command = 'ls garden\n', named = 'Studio') {
  const el = (tag, cls) => { const node = doc.createElement(tag); node.className = cls || ''; return node }
  const form = el('form'); form.id = 'item-form'; form.dataset.item = 'garden'; form.dataset.done = 'false'
  const steps = el('ol', 'detail-steps'), li = el('li'), copy = el('div', 'step-copy'), block = el('div', 'command-block'), code = el('span', 'code'), text = el('code')
  text.textContent = command
  const button = el('button'); button.setAttribute('data-run', ''); button.setAttribute('data-computer', named)
  const tick = el('button'); tick.setAttribute('data-step', '0'); tick.dataset.stepText = 'Run on Studio'; tick.setAttribute('aria-checked', 'false')
  code.append(text, button); block.append(code); copy.append(block); li.append(copy, tick); steps.append(li); form.append(steps)
  doc.body.replaceChildren(form)
  return { form, button, tick }
}
const settle = async () => { for (let n = 0; n < 6; n++) await new Promise(resolve => setImmediate(resolve)) }
const pending = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }
function setup(t, { locked = false } = {}) {
  const doc = documentHarness(), storage = new Map(), writes = [], requests = []
  let signedIn = !locked, run, startHold, nextError
  const json = data => ({ ok: true, status: 200, json: async () => data })
  const client = createOutpostClient('https://outpost.example.com', {
    publicKeys: { parseRequestOptionsFromJSON: x => x }, credentials: { get: () => Promise.resolve({ toJSON: () => ({ id: 'offline' }) }) },
    fetch: async (url, options) => {
      const path = url.split('/api/')[1], body = options.body && JSON.parse(options.body); requests.push({ path, body })
      if (nextError) { const status = nextError; nextError = null; if (status === 401) signedIn = false; return { ok: false, status } }
      if (path === 'auth/state') return json({ loggedIn: signedIn, claimed: true })
      if (path === 'auth/login/options') return json({ challengeId: 'offline', options: {} })
      if (path === 'auth/login/verify') { signedIn = true; return json({ ok: true }) }
      if (path === 'machines') return json([{ id: 'studio', name: 'Studio', online: true, input: true }, { id: 'laptop', name: 'Laptop', online: false, input: true }])
      if (path === 'runs') {
        run = { id: 'garden-run', machineId: body.machine, command: body.command, status: 'running', hidden: true, startedAt: Date.now(), output: Buffer.from('<img src=x>\nGarden').toString('base64') }
        if (startHold) { const hold = startHold; startHold = null; await hold.promise }
        return json(run)
      }
      if (path.endsWith('/stop')) run = { ...run, status: 'killed', endedAt: Date.now() }
      return json(run || {})
    },
  })
  const initial = mount(doc)
  const stop = installRunPanels(doc, { url: client.url, client, storage: { getItem: key => storage.get(key), setItem: (key, value) => { storage.set(key, value); writes.push(value) } } })
  t.after(stop)
  return { doc, client, stop, initial, writes, requests, hold: () => (startHold = pending()), fail: status => { nextError = status }, paused: over => { doc.hidden = true; run = { ...run, ...over }; doc.hidden = false; doc.listeners.filter(l => l.type === 'visibilitychange').forEach(l => l.fn({})) }, main: () => doc.querySelector('.run-main'), status: () => doc.querySelector('.run-status').textContent,
    button: text => doc.querySelectorAll('.run-panel button').find(button => button.textContent === text), starts: () => requests.filter(r => r.path === 'runs').length }
}

test('panel opening/unlocking are separate from start; all panel buttons avoid form submits', async t => {
  const h = setup(t, { locked: true }); h.initial.button.click(); await settle()
  assert.equal(h.starts(), 0); assert.equal(h.main().textContent, 'Unlock with your passkey'); assert.equal(h.main().disabled, false)
  assert.ok(h.doc.querySelectorAll('.run-panel button').every(button => button.type === 'button'))
  h.main().click(); await settle(); assert.equal(h.starts(), 0); assert.equal(h.main().textContent, 'Run on Studio')
  const hold = h.hold(); h.main().click(); h.main().click(); await settle()
  assert.equal(h.starts(), 1); assert.equal(h.main().disabled, true)
  hold.resolve(); await settle()
  assert.equal(h.doc.querySelector('.run-output').textContent, '<img src=x>\nGarden')
  assert.equal(h.initial.tick.getAttribute('aria-checked'), 'false')
  assert.equal(h.doc.activeElement, h.doc.querySelector('.run-output'))
  assert.ok(h.writes.every(value => !value.includes('Garden') && !value.includes('ls garden') && !value.includes('output')))
})
test('a pending start survives redraw, closes/reopens with its run, and command edits close it', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); const hold = h.hold(); h.main().click(); await settle()
  mount(h.doc); await settle(); assert.equal(h.starts(), 1); assert.ok(h.doc.querySelector('.run-panel'))
  hold.resolve(); await settle(); assert.equal(h.doc.querySelector('.run-output').textContent, '<img src=x>\nGarden')
  let button = h.doc.querySelector('[data-run]'); button.click(); await settle(); assert.equal(h.doc.querySelector('.run-panel'), null); assert.equal(h.doc.activeElement, button)
  button.click(); await settle(); assert.equal(h.starts(), 1); assert.equal(h.doc.querySelector('.run-output').textContent, '<img src=x>\nGarden')
  mount(h.doc, 'ls bakery\n'); await settle(); assert.equal(h.doc.querySelector('.run-panel'), null)
})
test('a lost start is not retried on redraw or reopening and needs acknowledgement', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); const hold = h.hold(); h.main().click(); await settle(); hold.reject(new Error('connection lost')); await settle()
  assert.equal(h.starts(), 1); assert.match(h.status(), /may have started/); assert.equal(h.main().hidden, true)
  mount(h.doc); await settle(); assert.match(h.status(), /may have started/)
  const button = h.doc.querySelector('[data-run]'); button.click(); await settle(); button.click(); await settle()
  assert.match(h.status(), /may have started/); assert.equal(h.starts(), 1)
  h.button('I checked Outpost').click(); await settle(); assert.equal(h.main().hidden, true, 'The second tap of a double tap does not count')
  const now = Date.now(); t.mock.method(Date, 'now', () => now + 1500)
  h.button('I checked Outpost').click(); await settle(); assert.equal(h.starts(), 1); assert.equal(h.main().hidden, false)
})
test('a half typed hidden reply is cleared when the prompt changes, and never sent as a plain one', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); h.main().click(); await settle()
  const reply = h.doc.querySelector('.run-reply input'); assert.equal(reply.type, 'password'); reply.value = 'half a pass'
  h.paused({ output: '' }); await settle(); assert.equal(reply.value, 'half a pass', 'New output keeps what is being typed')
  h.paused({ hidden: false }); await settle(); assert.equal(reply.type, 'text'); assert.equal(reply.value, '')
})
test('Run again leaves the start button unfocused, and a repeating key presses nothing', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); h.main().click(); await settle(); h.button('Stop').click(); await settle()
  h.button('Run again').click(); await settle(); assert.equal(h.doc.activeElement, h.doc.querySelector('.run-panel'))
  assert.equal(h.main().emit('keydown', { key: 'Enter', repeat: true }).defaultPrevented, true)
  assert.equal(h.main().emit('keydown', { key: 'Enter', repeat: false }).defaultPrevented, false)
  assert.equal(h.starts(), 1)
})
test('hidden replies clear immediately; Enter and implicit submits cannot answer the item', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); h.main().click(); await settle()
  const reply = h.doc.querySelector('.run-reply input'); assert.equal(reply.type, 'password'); reply.value = 'garden'; reply.focus()
  const event = reply.emit('keydown', { key: 'Enter' }); assert.equal(event.defaultPrevented, true); assert.equal(reply.value, '')
  await settle(); assert.deepEqual(h.requests.find(r => r.path.endsWith('/input')).body, { data: 'garden\n', hidden: true })
  reply.focus(); const submit = h.initial.form.emit('submit'); assert.equal(submit.defaultPrevented, true); assert.equal(submit.stopped, true)
  h.button('Stop').click(); await settle(); assert.equal(h.status(), 'Stopped')
  h.button('Run again').click(); await settle(); assert.equal(h.starts(), 1); assert.equal(h.main().hidden, false)
})
test('later 401 retains output and unlocking resumes observation without another start', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); h.main().click(); await settle()
  h.fail(401); h.button('Stop').click(); await settle()
  assert.equal(h.main().textContent, 'Unlock with your passkey'); assert.equal(h.doc.querySelector('.run-output').textContent, '<img src=x>\nGarden')
  h.main().click(); await settle(); assert.equal(h.starts(), 1); assert.equal(h.main().hidden, true)
})
test('offline and untrusted errors prevent starts, with explicit recovery controls', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); h.fail(409); h.main().click(); await settle()
  assert.match(h.status(), /offline/); assert.equal(h.main().disabled, true)
  h.fail(403); h.button('Check again').click(); await settle(); assert.match(h.status(), /does not trust/); assert.equal(h.main().disabled, true)
})

test('unknown named computers stay unselected, and saved output follows only while at the end', async t => {
  const h = setup(t)
  const unknown = mount(h.doc, 'ls bakery\n', 'Bakery'); unknown.button.click(); await settle()
  assert.equal(h.doc.querySelector('select').value, ''); assert.equal(h.main().disabled, true)
  assert.match(h.doc.querySelector('.run-note').textContent, /does not know/)
  mount(h.doc); await settle(); h.doc.querySelector('[data-run]').click(); await settle(); h.main().click(); await settle()
  const output = h.doc.querySelector('.run-output')
  output.scrollHeight = 600; output.clientHeight = 100; output.scrollTop = 100; output.emit('scroll')
  h.client.run = async () => ({ id: 'garden-run', machineId: 'studio', command: 'ls garden', status: 'running', output: Buffer.from('new output').toString('base64') })
  h.button('Stop').click(); await settle(); assert.equal(output.textContent, 'new output'); assert.equal(output.scrollTop, 100)
  output.scrollTop = 500; output.emit('scroll')
  h.client.run = async () => ({ id: 'garden-run', machineId: 'studio', command: 'ls garden', status: 'exited', exitCode: 0, truncated: true, output: Buffer.from('finished output').toString('base64') })
  h.button('Stop').click(); await settle(); assert.equal(output.scrollTop, 600); assert.equal(h.status(), 'Finished')
  assert.ok(h.doc.querySelectorAll('.run-note').some(note => note.textContent === 'The start of the output was cut.' && !note.hidden))
  assert.equal(output.hasAttribute('aria-live'), false)
})

test('a removed saved run can be acknowledged and run again explicitly', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); h.main().click(); await settle()
  h.fail(404); h.button('Stop').click(); await settle()
  assert.match(h.status(), /no longer available/)
  assert.match(h.doc.querySelector('.run-clock').textContent, /Lost contact/)
  h.button('Run again').click(); await settle(); assert.equal(h.starts(), 1); assert.equal(h.main().hidden, false)
})

test('a fresh controller restores the stored run identifier without keeping output or starting', async t => {
  const h = setup(t); h.initial.button.click(); await settle(); h.main().click(); await settle()
  h.stop(); const next = mount(h.doc)
  const stop = installRunPanels(h.doc, { url: h.client.url, client: h.client, storage: { getItem: () => h.writes.at(-1), setItem() {} } }); t.after(stop)
  next.button.click(); await settle()
  assert.equal(h.starts(), 1)
  assert.equal(h.doc.querySelector('.run-output').textContent, '<img src=x>\nGarden')
  assert.match(h.writes.at(-1), /garden-run/); assert.doesNotMatch(h.writes.at(-1), /output|ls garden/)
})

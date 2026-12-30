// Outpost is deliberately separate from Mesa's database and agent connections.
// This module has no browser side effects until installRunPanels is called.
export const shellLanguage = language => typeof language === 'string' && /^(sh|bash|zsh|shell)?$/.test(language.trim())
export const commandText = text => text.replace(/\n$/, '')
export function refusedCommand(text) {
  // Default_Ignorable includes zero-width, bidi, variation selectors and tags.
  if (/[\p{Cc}\p{Zl}\p{Zp}\p{Zs}]/u.test(text.replace(/[ \n\t]/g, '')) || /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800\u3164\uffa0]/u.test(text)) {
    return 'Run is unavailable: this command contains hidden or control characters. Ask for a command without them.'
  }
  return ''
}
export function selectComputer(machines, named = '', step = '') {
  const lower = text => text.toLocaleLowerCase()
  let matches
  if (named) {
    matches = machines.filter(m => lower(m.name) === lower(named))
    if (!matches.length) return { id: '', note: `Outpost does not know a computer called ${named}. Choose a computer.` }
  } else {
    matches = machines.filter(m => {
      const escaped = m.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}($|[^\\p{L}\\p{N}_])`, 'iu').test(step)
    })
    if (matches.length !== 1) matches = machines.length === 1 ? machines : []
  }
  const picked = matches.length === 1 ? matches[0] : null
  return { id: picked?.online ? picked.id : '', note: picked && !picked.online ? `${picked.name} is offline. Choose an online computer.` : '' }
}
// The words that say where to run a command: its step, or in running text what stands between it and the command before.
export function wordsBefore(button) {
  const step = button.closest('.detail-steps li')?.querySelector('[data-step]')?.dataset.stepText
  if (step) return step
  const words = []
  for (let el = button.closest('.command-block')?.previousElementSibling; el && !el.matches('.command-block,.code'); el = el.previousElementSibling) words.unshift(el.textContent)
  return words.join('\n')
}
export function stripAnsi(text) {
  return text
    .replace(/(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c|$)/g, '')
    .replace(/(?:\x1b[P^_X]|[\x90\x98\x9e\x9f])[^]*?(?:\x1b\\|\x9c|$)/g, '')
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*(?:[@-~]|$)/g, '')
    .replace(/\x1b[ -/]*[0-~]?/g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
}
export function decodeOutput(value) {
  try { return stripAnsi(new TextDecoder().decode(Uint8Array.from(atob(value || ''), c => c.charCodeAt(0)))) }
  catch { return 'Output could not be read. Open Outpost to check it.' }
}
export function runWords(run) {
  if (run.status === 'running') return 'Running'
  if (run.status === 'lost') return 'Lost contact'
  if (run.status === 'killed') return 'Stopped'
  return run.exitCode === 0 ? 'Finished' : run.exitCode == null ? 'Stopped' : `Stopped with code ${run.exitCode}`
}
export function elapsed(run, now = Date.now()) {
  const date = value => typeof value === 'number' ? value : Date.parse(value)
  const seconds = Math.max(0, Math.floor(((run.endedAt ? date(run.endedAt) : now) - date(run.startedAt)) / 1000)) || 0
  return `${seconds >= 60 ? Math.floor(seconds / 60) + 'm ' : ''}${seconds % 60}s`
}
export class OutpostError extends Error {
  constructor(status, uncertain = false) {
    super(uncertain ? 'The answer did not arrive. It may have started. Check Outpost before trying again.' : ({
      401: 'Unlock Outpost to continue.', 403: 'Outpost does not trust this page. Open Outpost to check its allowed origin.',
      404: 'This run is no longer available in Outpost.', 409: 'That computer is offline. Choose an online computer.',
      429: 'Too many requests. Wait 15 minutes before trying again.',
    }[status] || 'Could not reach Outpost. Check the connection and try again.'))
    this.status = status; this.uncertain = uncertain
  }
}
export function passkeyMessage(error) {
  if (['NotAllowedError', 'AbortError'].includes(error?.name)) return ''
  if (error?.name === 'SecurityError') return 'This browser cannot use an Outpost passkey from Mesa. Open Outpost to sign in or run the command there.'
  return error?.message || 'Could not unlock Outpost. Open Outpost to sign in.'
}
export function createOutpostClient(url, { fetch: fetcher = globalThis.fetch, now = Date.now, timeout = 15000,
  credentials = globalThis.navigator?.credentials, publicKeys = globalThis.PublicKeyCredential } = {}) {
  let challenge, preparing, authenticating, retryAfter = 0
  const listeners = new Set()
  const changed = () => listeners.forEach(fn => fn())
  const client = {
    url, loggedIn: null, claimed: true,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    get unlocking() { return !!authenticating },
    get unlockReady() { return !!challenge && challenge.until > now() && !authenticating },
    async request(path, method = 'GET', body) {
      const starting = method === 'POST' && path === 'runs', abort = new AbortController()
      let timer
      try {
        return await Promise.race([
          (async () => {
            const response = await fetcher(url + '/api/' + path, { method, credentials: 'include', signal: abort.signal,
              ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) })
            if (!response.ok) {
              if (response.status === 401) { client.loggedIn = false; changed() }
              throw new OutpostError(response.status, starting && response.status >= 500)
            }
            return response.status === 204 ? null : await response.json() // Stop and reply answer without a body.
          })(),
          new Promise((_, reject) => { timer = setTimeout(() => { abort.abort(); reject(new OutpostError(0, starting)) }, timeout) }),
        ])
      } catch (error) { throw error instanceof OutpostError ? error : new OutpostError(0, starting) }
      finally { clearTimeout(timer) }
    },
    async state() {
      const state = await client.request('auth/state')
      client.claimed = state.claimed; client.loggedIn = state.loggedIn; changed()
      return state
    },
    machines: () => client.request('machines'),
    start(machine, command) {
      if (refusedCommand(command)) return Promise.reject(new Error(refusedCommand(command)))
      return client.request('runs', 'POST', { machine, command: commandText(command) })
    },
    run: id => client.request('runs/' + encodeURIComponent(id)),
    stop: id => client.request('runs/' + encodeURIComponent(id) + '/stop', 'POST', {}),
    input(id, data, hidden) {
      if (!data.endsWith('\n') || new TextEncoder().encode(data).length > 1024) return Promise.reject(new Error('Keep the reply to 1024 bytes including Return.'))
      return client.request('runs/' + encodeURIComponent(id) + '/input', 'POST', { data, hidden })
    },
    prepareUnlock() {
      if (client.unlockReady) return Promise.resolve()
      if (preparing) return preparing
      if (retryAfter > now()) return Promise.reject(new OutpostError(429))
      if (!publicKeys?.parseRequestOptionsFromJSON || !credentials?.get) return Promise.reject(new Error('This browser does not support passkeys here. Open Outpost to sign in.'))
      const began = now()
      preparing = client.request('auth/login/options', 'POST', {}).then(data => {
        challenge = { id: data.challengeId, options: publicKeys.parseRequestOptionsFromJSON(data.options), until: began + 270000 }
      }).catch(error => { if (error.status === 429) retryAfter = now() + 900000; throw error })
        .finally(() => { preparing = null; changed() })
      return preparing
    },
    // No await before credentials.get: Safari requires the original tap activation.
    unlock() {
      if (authenticating) return authenticating
      if (!client.unlockReady) return Promise.reject(new Error('The passkey request expired. Prepare it again, then tap Unlock.'))
      const used = challenge
      let credential
      try { credential = credentials.get({ publicKey: used.options }) } catch (error) { return Promise.reject(error) }
      authenticating = Promise.resolve(credential).then(async response => {
        if (!response) return false
        challenge = null
        await client.request('auth/login/verify', 'POST', { challengeId: used.id, response: response.toJSON() })
        client.loggedIn = true
        return true
      }).finally(() => { authenticating = null; changed() })
      changed()
      return authenticating
    },
  }
  return client
}

// One request at a time; the next second starts when the previous request ends.
export function pollRun(client, id, { onRun, onError, document: doc, schedule = setTimeout, cancel = clearTimeout } = {}) {
  let stopped = false, inFlight = false, misses = 0, timer
  const tick = async () => {
    timer = undefined
    if (stopped || inFlight || doc?.hidden) return
    inFlight = true
    try {
      const run = await client.run(id)
      if (stopped) return
      misses = 0
      onRun(run)
      if (run.status !== 'running') { stop(); return }
    } catch (error) {
      // A phone drops requests when it changes network or wakes up: only give up when it lasts.
      const passing = !error.status || error.status >= 500
      if (!stopped && !(passing && ++misses < 5)) { stop(); onError(error) }
    } finally { inFlight = false }
    if (!stopped && !doc?.hidden) timer = schedule(tick, 1000)
  }
  const visible = () => {
    cancel(timer)
    if (!doc.hidden) tick()
  }
  function stop() { stopped = true; cancel(timer); doc?.removeEventListener('visibilitychange', visible) }
  doc?.addEventListener('visibilitychange', visible)
  tick()
  return stop
}

export async function commandKey(item, text, origin) {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return JSON.stringify([origin, String(item), Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')])
}
// Only identifiers, never output, commands, replies, cookies or passkey material.
export function runStore(storage, name = 'mesa:outpost:runs') {
  let memory = []
  const valid = r => r && typeof r.key === 'string' && typeof r.machine === 'string' && typeof r.id === 'string' && r.key.length < 1024 && r.machine.length < 256 && r.id.length < 256
  try { const saved = JSON.parse(storage?.getItem(name) || '[]'); if (Array.isArray(saved)) memory = saved.filter(valid).slice(-40) } catch { /* Private browsing may disable storage. */ }
  return {
    find: (key, machine) => memory.filter(r => r.key === key && (machine === undefined || r.machine === machine)).at(-1),
    remove(key, machine) {
      memory = memory.filter(r => r.key !== key || r.machine !== machine)
      try { storage?.setItem(name, JSON.stringify(memory)) } catch { /* unavailable */ }
    },
    put(key, machine, id) {
      if (!valid({ key, machine, id })) return
      memory = [...memory.filter(r => r.key !== key || r.machine !== machine), { key, machine, id }].slice(-40)
      try { storage?.setItem(name, JSON.stringify(memory)) } catch { /* Keep it for this visit. */ }
    },
  }
}

// Construct once. Polling updates text nodes and does not replace focused controls.
export function createRunPanel(doc, model, client, actions) {
  const make = (tag, cls, text) => { const el = doc.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el }
  const panel = make('section', 'run-panel'); panel.tabIndex = -1; panel.setAttribute('aria-label', 'Run command')
  const status = make('p', 'run-status'); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite')
  const picker = make('label', 'run-picker', 'Computer'), select = make('select'); select.setAttribute('aria-label', 'Computer'); picker.append(select)
  const note = make('p', 'run-note'), main = make('button', 'button run-main'), check = make('button', 'text-link', 'Check again')
  const link = make('a', 'destination', 'Open Outpost'); link.href = client.url; link.target = '_blank'; link.rel = 'noopener noreferrer'
  const clock = make('p', 'run-clock'), output = make('pre', 'run-output'); output.tabIndex = 0; output.setAttribute('aria-label', 'Command output')
  const cut = make('p', 'run-note', 'The start of the output was cut.'), stop = make('button', 'text-link', 'Stop')
  const replyBox = make('div', 'run-reply'), replyLabel = make('label'), replyCaption = make('span', '', 'Reply'), reply = make('input'), send = make('button', 'text-link', 'Send reply')
  reply.setAttribute('aria-label', 'Reply'); reply.autocomplete = 'off'; reply.setAttribute('autocapitalize', 'none'); reply.spellcheck = false
  replyLabel.append(replyCaption, reply); replyBox.append(replyLabel, send)
  const finished = make('div', 'run-finished'), copy = make('button', 'text-link', 'Copy output'), again = make('button', 'text-link', 'Run again')
  finished.append(copy, again)
  for (const button of [main, check, stop, send, copy, again]) button.type = 'button'
  panel.append(status, picker, note, main, check, link, clock, output, cut, stop, replyBox, finished)
  select.addEventListener('change', () => actions.select(select.value))
  main.addEventListener('click', () => actions.main())
  check.addEventListener('click', () => actions.check())
  stop.addEventListener('click', () => actions.stop())
  again.addEventListener('click', () => actions.again())
  const sendReply = () => {
    const data = reply.value + '\n'
    reply.value = '' // Clear even on failure, before starting any asynchronous work.
    actions.reply(data, !!model.run?.hidden)
  }
  send.addEventListener('click', sendReply)
  reply.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopImmediatePropagation(); if (!e.isComposing && !send.disabled) sendReply() }
  })
  copy.addEventListener('click', () => {
    Promise.resolve().then(() => doc.defaultView.navigator.clipboard.writeText(output.textContent))
      .then(() => { status.textContent = 'Output copied' }).catch(() => { status.textContent = 'Select the output to copy it.'; output.focus() })
  })
  // A held key repeats: one long press on Run again must not go on to start the command.
  panel.addEventListener('keydown', e => { if (e.repeat && ['Enter', ' '].includes(e.key) && e.target.matches?.('button')) e.preventDefault() })
  let replyFor = '', machineSignature = '', lastOutput = '', lastEncoded, follow = true
  output.addEventListener('scroll', () => { follow = output.scrollHeight - output.clientHeight - output.scrollTop < 24 }, { passive: true })
  const text = (el, value) => { if (el.textContent !== value) el.textContent = value }
  function render() {
    const run = model.run, running = run?.status === 'running', locked = client.loggedIn === false
    const machine = model.machines.find(m => m.id === model.selected), signature = JSON.stringify(model.machines)
    if (machineSignature !== signature) {
      machineSignature = signature
      select.replaceChildren()
      const empty = make('option', '', 'Choose a computer'); empty.value = ''; select.append(empty)
      for (const m of model.machines) { const opt = make('option', '', m.name + (m.online ? '' : ' — offline')); opt.value = m.id; opt.disabled = !m.online; select.append(opt) }
    }
    select.value = model.selected || ''; select.disabled = !!model.busy || !!run || !!model.uncertain
    picker.hidden = !!run
    text(status, model.message || (model.loading ? 'Checking Outpost…' : model.busy === 'start' ? 'Starting…' : model.busy === 'stop' ? 'Stopping…' : locked ? 'Unlock Outpost to continue.' : running && run.hidden ? 'Waiting for a hidden reply' : run ? runWords(run) : 'Choose where to run this command.'))
    text(note, model.note || ''); note.hidden = !model.note
    main.hidden = !!run && !locked || !!model.uncertain || !client.claimed
    text(main, locked ? 'Unlock with your passkey' : model.busy === 'start' ? 'Starting…' : machine ? `Run on ${machine.name}` : 'Choose a computer')
    main.disabled = !!model.busy || !!model.loading || !!model.blocked || client.unlocking || (locked ? !client.unlockReady : client.loggedIn !== true || !machine?.online)
    check.hidden = !model.error || !!model.busy; check.disabled = client.unlocking
    text(check, model.uncertain ? 'I checked Outpost' : 'Check again')
    link.hidden = !model.error && !model.uncertain && client.claimed && !locked
    output.hidden = !run; clock.hidden = !run; cut.hidden = !run?.truncated
    if (run) {
      text(clock, `${runWords(run)} · ${elapsed(run)}`)
      if (run.output !== lastEncoded) {
        lastEncoded = run.output
        const next = decodeOutput(run.output)
        if (next !== lastOutput) { lastOutput = next; output.textContent = next; if (follow) output.scrollTop = output.scrollHeight }
      }
    }
    stop.hidden = !running; stop.disabled = !!model.busy || locked || !!model.blocked
    replyBox.hidden = !running || !machine?.input
    // What was typed for one prompt, perhaps a password, must not show up in or go to the next.
    const prompt = run ? run.id + !!run.hidden : ''
    if (prompt !== replyFor) { replyFor = prompt; reply.value = '' }
    reply.type = run?.hidden ? 'password' : 'text'; reply.disabled = locked || !!model.busy || !!model.blocked
    text(replyCaption, run?.hidden ? 'Hidden reply' : 'Reply'); reply.setAttribute('aria-label', replyCaption.textContent)
    send.disabled = locked || !!model.busy || !!model.blocked
    finished.hidden = !run || running; again.disabled = !!model.busy || locked
    if ((doc.activeElement === stop && stop.hidden) || replyBox.contains(doc.activeElement) && replyBox.hidden) again.focus({ preventScroll: true })
    if (doc.activeElement === main && main.hidden) (run ? output : panel).focus({ preventScroll: true })
  }
  render()
  return { panel, render, focus: () => panel.focus({ preventScroll: true }) }
}

export function installRunPanels(doc = document, { url, client = createOutpostClient(url), storage } = {}) {
  if (!url) return () => {}
  if (storage === undefined) { try { storage = doc.defaultView.localStorage } catch { /* unavailable */ } }
  const saved = runStore(storage), views = new Map(), models = new Map()
  let sequence = 0, disposed = false
  const modelFor = (item, command, slot, named) => {
    const identity = JSON.stringify([item, command, slot, named])
    if (!models.has(identity)) {
      models.set(identity, { identity, item, command, machines: [], selected: '', loading: false, key: null })
      // Models are transient; the capped identifier store survives their eviction.
      if (models.size > 40) { const old = [...models.values()].find(m => !m.busy && ![...views.values()].some(v => v.model === m)); if (old) models.delete(old.identity) }
    }
    return models.get(identity)
  }
  const paint = model => { for (const view of views.values()) if (view.model === model) view.ui.render() }
  const connected = view => !disposed && views.get(view.button) === view && view.button.isConnected
  async function prepare(view) {
    if (client.loggedIn !== false || !client.claimed || client.unlocking) return
    try { await client.prepareUnlock() }
    catch (error) { if (connected(view)) { view.model.message = passkeyMessage(error); view.model.error = true } }
    if (connected(view)) paint(view.model)
  }
  function fail(view, error) {
    const m = view.model
    m.error = true; m.message = error.message; m.blocked = error.status === 403
    if (error.uncertain) { m.uncertain = true; m.uncertainAt = Date.now() }
    if (error.status === 404 && m.run) m.run = { ...m.run, status: 'lost', endedAt: Date.now() }
    if (error.status === 409) {
      m.machines = m.machines.map(x => x.id === m.selected ? { ...x, online: false } : x)
      if (!m.run) m.selected = ''
    }
    paint(m)
    if (error.status === 401) prepare(view)
  }
  function watch(view) {
    if (!connected(view)) view = [...views.values()].find(v => v.model === view.model)
    if (!view) return
    view.stopPoll?.()
    const m = view.model
    if (!m.run || !connected(view) || !client.loggedIn) return
    view.stopPoll = pollRun(client, m.run.id, { document: doc,
      onRun(run) {
        if (run.command !== commandText(m.command) || run.machineId !== m.selected) {
          view.stopPoll?.(); m.run = null; m.blocked = true; m.message = 'This saved run belongs to a different command or computer. Open Outpost to check it.'; m.error = true
        } else { m.run = run; m.message = ''; m.error = false }
        paint(m)
      }, onError: error => fail(view, error),
    })
  }
  function restore(view) {
    const m = view.model, named = view.named && m.machines.find(x => x.name.toLocaleLowerCase() === view.named.toLocaleLowerCase())
    if (view.named && !named) return
    const record = saved.find(m.key, m.selected || named?.id || undefined)
    if (!record || m.again || m.run) return
    m.selected = record.machine
    if (!record.id) { m.uncertain = true; m.message = 'The answer did not arrive. It may have started. Check Outpost before trying again.'; m.error = true }
    else m.run = { id: record.id, machineId: record.machine, command: commandText(m.command), status: 'running' }
  }
  async function load(view) {
    const m = view.model
    if (m.loading) return
    m.loading = true; m.error = false; m.blocked = false; m.message = ''; paint(m)
    try {
      m.key ||= await commandKey(m.item, m.command, url)
      await client.state()
      if (!connected(view)) return
      if (!client.claimed) { m.message = 'Set up Outpost before running commands here.'; m.error = true; return }
      if (!client.loggedIn) { await prepare(view); return }
      m.machines = await client.machines()
      if (!connected(view)) return
      if (!m.selected) {
        const choice = selectComputer(m.machines, view.named, view.step)
        m.selected = choice.id; m.note = choice.note
      }
      restore(view)
      if (!m.run && m.selected && !m.machines.some(x => x.id === m.selected && x.online)) m.selected = ''
      if (!m.machines.length) m.note = 'Outpost has no computers yet. Add one in Outpost.'
      if (m.run) watch(view)
    } catch (error) { if (connected(view)) fail(view, error) }
    finally {
      m.loading = false
      if (connected(view)) paint(m)
      else { const next = [...views.values()].find(v => v.model === m); if (next) load(next) }
    }
  }
  function close(view, focus = false) {
    view.stopPoll?.(); view.ui.panel.remove(); views.delete(view.button)
    view.button.setAttribute('aria-expanded', 'false'); view.button.removeAttribute('aria-controls')
    if (focus && view.button.isConnected) view.button.focus({ preventScroll: true })
  }
  function open(button, retained) {
    const form = button.closest('#item-form'), command = button.closest('.code').querySelector('code').textContent
    if (!form || form.dataset.done === 'true' || refusedCommand(command)) return
    const slot = [...form.querySelectorAll('[data-run]')].indexOf(button), named = button.dataset.computer || ''
    const m = retained || modelFor(form.dataset.item, command, slot, named)
    const view = { button, model: m, slot, named, step: wordsBefore(button) }
    async function action(kind, fn) {
      if (m.busy) return
      m.busy = kind; m.message = ''; m.error = false; paint(m)
      try { await fn() } catch (error) { fail(view, error) }
      finally { m.busy = ''; paint(m) }
    }
    const actions = {
      select(id) { if (m.busy || m.run) return; m.selected = id; m.note = ''; m.message = ''; m.error = false; restore(view); if (m.run) watch(view); paint(m) },
      main() {
        if (!connected(view) || view.button.closest('.code').querySelector('code').textContent !== m.command) { close(view); return }
        if (m.busy || m.loading || m.blocked) return
        if (!client.loggedIn) {
          // Invoke synchronously, before entering any async helper.
          const unlocking = client.unlock()
          action('unlock', async () => {
            try { if (await unlocking) { m.message = ''; await load(view) } }
            catch (error) { m.message = passkeyMessage(error); m.error = !!m.message; await prepare(view) }
          })
          return
        }
        if (m.run || m.uncertain || !m.machines.some(x => x.id === m.selected && x.online)) return
        action('start', async () => {
          // A reload during POST is uncertain too: never silently offer a second start.
          saved.put(m.key, m.selected, '')
          m.again = false
          try {
            const run = await client.start(m.selected, m.command)
            if (!run?.id) throw new OutpostError(0, true)
            m.run = run; saved.put(m.key, m.selected, run.id)
            watch(view)
          } catch (error) {
            if (!error.uncertain) { saved.remove(m.key, m.selected); m.again = true }
            throw error
          }
        })
      },
      // The button appears where Run was, so the second tap of a double tap must not count as having checked.
      check() { if (m.uncertain && Date.now() - m.uncertainAt < 1000) return; if (m.uncertain) { m.uncertain = false; m.again = true; m.run = null; m.message = ''; paint(m) } else load(view) },
      stop() { if (!client.loggedIn || !m.run) return; action('stop', async () => { await client.stop(m.run.id); watch(view) }) },
      reply(data, hidden) { if (!client.loggedIn || m.run?.status !== 'running') return; action('reply', async () => { await client.input(m.run.id, data, hidden); watch(view) }) },
      again() { if (m.busy || m.run?.status === 'running') return; view.stopPoll?.(); m.run = null; m.again = true; m.message = ''; m.error = false; paint(m); /* Not the start button: the key may still be down. */ view.ui.focus() },
    }
    view.ui = createRunPanel(doc, m, client, actions)
    view.ui.panel.id = 'outpost-run-' + ++sequence
    views.set(button, view)
    button.setAttribute('aria-expanded', 'true'); button.setAttribute('aria-controls', view.ui.panel.id)
    button.closest('.command-block').append(view.ui.panel)
    if (!retained) { view.ui.focus(); load(view) } else { paint(m); if (m.run) watch(view) }
  }
  const click = event => {
    const button = event.target.closest?.('[data-run]')
    if (!button) return
    event.preventDefault()
    const view = views.get(button)
    if (view) close(view, true); else open(button)
  }
  const changed = () => {
    for (const view of [...views.values()]) {
      const command = view.button.closest('.code')?.querySelector('code')?.textContent
      const form = view.button.closest('#item-form')
      if (view.button.isConnected && command === view.model.command && form?.dataset.done !== 'true' && form?.dataset.item === view.model.item && view.button.dataset.computer === view.named) continue
      const hadFocus = view.ui.panel.contains(doc.activeElement)
      const candidate = [...doc.querySelectorAll('#item-form[data-done=false] [data-run]')].filter(b => b.closest('#item-form').dataset.item === view.model.item)[view.slot]
      const replacement = candidate?.closest('.code').querySelector('code').textContent === view.model.command && candidate.dataset.computer === view.named ? candidate : null
      close(view)
      if (replacement && !views.has(replacement)) { open(replacement, view.model); if (hadFocus) views.get(replacement).ui.focus() }
    }
  }
  let previousLogin = client.loggedIn
  const unsubscribe = client.subscribe(() => {
    const changedLogin = previousLogin !== client.loggedIn
    previousLogin = client.loggedIn
    for (const view of views.values()) {
      paint(view.model)
      if (client.loggedIn === false) { view.stopPoll?.(); if (changedLogin) prepare(view) }
      else if (changedLogin && client.loggedIn) load(view)
    }
  })
  const heartbeat = setInterval(() => {
    if (doc.hidden) return
    for (const view of views.values()) { view.ui.render(); if (client.loggedIn === false && !client.unlockReady && !view.model.error) prepare(view) }
  }, 1000)
  const observer = new doc.defaultView.MutationObserver(changed)
  observer.observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-done', 'data-item', 'data-computer'] })
  // An implicit form submission from a reply field must never answer the item.
  const submit = event => {
    if (event.target.matches?.('#item-form') && doc.activeElement?.closest?.('.run-reply')) {
      event.preventDefault(); event.stopImmediatePropagation()
    }
  }
  doc.addEventListener('click', click)
  doc.addEventListener('submit', submit, true)
  return () => { disposed = true; clearInterval(heartbeat); unsubscribe(); observer.disconnect(); doc.removeEventListener('click', click); doc.removeEventListener('submit', submit, true); for (const view of [...views.values()]) close(view) }
}

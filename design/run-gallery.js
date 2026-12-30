// Fully offline: every Outpost request goes through fakeFetch below.
import { itemDetail } from '../src/detail.js'
import { installDetailUI } from '../src/detail-ui.js'
import { createOutpostClient, installRunPanels, commandKey, runStore } from '../src/run.js'
const query = new URLSearchParams(location.search), root = document.documentElement
const state = query.get('state') || 'ready', states = ['closed', 'ready', 'locked', 'running', 'hidden', 'finished', 'failed']
root.dataset.mode = query.get('mode') === 'dark' ? 'dark' : 'light'
root.dataset.reduceMotion = 'true'; root.dataset.gallery = 'detail'
const duo = query.get('duo')
if (duo === 'open' || duo === 'closed') {
  root.dataset.compact = 'true'; root.dataset.duoLayout = duo === 'open' ? 'spread' : 'closed'; root.dataset.duoNav = 'rail'
  root.style.setProperty('--duo-rail', '84px'); root.style.setProperty('--duo-fold', Math.floor(innerWidth / 2) + 'px')
  root.style.setProperty('--duo-clock', duo === 'open' ? '224px' : '256px'); root.style.setProperty('--safe-bottom', '0px')
}
const command = 'ls garden\n', url = 'https://outpost.example.com', memory = new Map()
const storage = { getItem: key => memory.get(key), setItem: (key, value) => memory.set(key, value) }
const machines = [{ id: 'studio', name: 'Studio', online: true, input: true }, { id: 'laptop', name: 'Laptop', online: false, input: true }]
let signedIn = state !== 'locked', run, starts = 0, fault = 0, loseStart = false
const output = ['\x1b[32mGarden\x1b[0m', '<img src=x onerror=alert(1)>', ...Array.from({ length: 28 }, (_, n) => `${n + 1}. Bakery garden record: ` + (n === 7 ? 'seeds'.repeat(60) : 'ready'))].join('\n')
const b64 = text => btoa(String.fromCharCode(...new TextEncoder().encode(text)))
function newRun() { return { id: 'garden-run', machineId: 'studio', command: command.slice(0, -1), status: state === 'finished' ? 'exited' : 'running', exitCode: state === 'finished' ? 0 : null, startedAt: Date.now() - 65000, endedAt: state === 'finished' ? Date.now() : null, hidden: state === 'hidden', truncated: state === 'finished', output: b64(state === 'hidden' ? 'Enter the garden password:\n' : output) } }
if (['running', 'hidden', 'finished'].includes(state)) {
  run = newRun()
  runStore(storage).put(await commandKey('garden-command', command, url), 'studio', run.id)
}
export async function fakeFetch(address, options) {
  const path = address.slice((url + '/api/').length), json = data => ({ ok: true, status: 200, json: async () => data })
  if (fault) { const status = fault; fault = 0; if (status === 401) signedIn = false; return { ok: false, status } }
  if (state === 'failed') return { ok: false, status: 403 }
  if (path === 'auth/state') return json({ claimed: true, loggedIn: signedIn })
  if (path === 'auth/login/options') return json({ challengeId: 'offline', options: { challenge: 'offline' } })
  if (path === 'auth/login/verify') { signedIn = true; return json({ ok: true }) }
  if (path === 'machines') return json(machines)
  if (path === 'runs') { starts++; run = newRun(); if (loseStart) { loseStart = false; throw new Error('Lost start answer') } return json(run) }
  if (path.endsWith('/stop')) { run = { ...run, status: 'killed', endedAt: Date.now() }; return json(run) }
  if (path.endsWith('/input')) { const data = JSON.parse(options.body); run = { ...run, output: b64('Reply received' + (data.hidden ? ' (hidden)' : '') + '\n'), hidden: false }; return json({ ok: true }) }
  if (path === 'runs/garden-run') return json(run)
  throw new Error('Unexpected offline route')
}
const client = createOutpostClient(url, { fetch: fakeFetch, publicKeys: { parseRequestOptionsFromJSON: options => options }, credentials: { get: () => Promise.resolve({ toJSON: () => ({ offline: true }) }) } })
const item = { id: 'garden-command', type: 'do', state: 'open', title: 'Check the garden folder', updated_at: '2026-01-01', detail: 'Run this command on Studio.', steps: ['On Studio, list the garden files.\n\n```sh on Studio\n' + command + '```'], category: 'upkeep' }
const context = { project: { name: 'Garden' }, outpostUrl: url }
const html = itemDetail(item, context)
if (duo === 'open') {
  const panel = document.querySelector('#duo-detail'); panel.hidden = false; panel.innerHTML = html
} else { const dialog = document.querySelector('#item-dialog'); dialog.innerHTML = html; dialog.showModal() }
const nav = document.createElement('nav'); nav.className = 'run-gallery-nav'; nav.setAttribute('aria-label', 'Offline Run states')
for (const name of states) { const a = document.createElement('a'); a.href = '?state=' + name + '&mode=' + root.dataset.mode + (duo ? '&duo=' + duo : ''); a.textContent = name; nav.append(a) }
document.querySelector('.detail-content').append(nav)
installDetailUI(document, { still: () => true })
installRunPanels(document, { url, client, storage })
document.addEventListener('submit', event => { event.preventDefault(); window.gallerySubmits = (window.gallerySubmits || 0) + 1 })
document.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (button?.hasAttribute('data-copy')) navigator.clipboard.writeText(button.previousElementSibling.textContent).catch(() => {})
  if (button?.hasAttribute('data-close')) location.href = '?state=closed'
})
if (state !== 'closed') document.querySelector('[data-run]').click()
window.runGallery = { client, item, context, starts: () => starts, failNext: status => { fault = status }, loseNextStart: () => { loseStart = true }, redraw: () => { document.querySelector('#item-form').outerHTML = itemDetail(item, context) } }
window.galleryReady = true

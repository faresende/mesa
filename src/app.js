import { createClient } from '@supabase/supabase-js'
import { icon } from './icons.js'
import { board, COLUMNS } from './board.js'
import { pullToRefresh } from './pull.js'
import { jump, refreshSections } from './sections.js'
import { viewport } from './viewport.js'
import { itemDetail as renderItemDetail, projectHead, inkIndex } from './detail.js'
import { installDetailUI } from './detail-ui.js'
import { installRunPanels } from './run.js'
import { addMissingStyles } from './styles.js'
import { mesaHill } from './hill.js'
import { motion } from './motion.js'
import { moments } from './moments.js'
import { SCOPES, command as keyCommand, find } from './search.js'

/* global SUPABASE_URL, SUPABASE_KEY, STYLES, OUTPOST_URL -- filled in by build.js */
addMissingStyles(document, STYLES)
const db = createClient(SUPABASE_URL, SUPABASE_KEY)
const $ = s => document.querySelector(s)
const root = document.documentElement
const main = $('#main'), panel = $('#duo-detail'), notice = $('#notification')
// An old copy of the page can run this script, and it has no such dialog.
function laterDialog() {
  const dialog = Object.assign(document.createElement('dialog'), { id: 'utility-dialog' })
  dialog.setAttribute('aria-labelledby', 'utility-title')
  document.body.append(dialog)
  return dialog
}
const itemDialog = $('#item-dialog'), formDialog = $('#form-dialog'), utilityDialog = $('#utility-dialog') ?? laterDialog()
motion.configure(theme)

const KIND = { do: 'To do', approve: 'To approve', decide: 'Decision', feature: 'Feature' }
const STATE = { flight: 'In flight', queued: 'Queued', parked: 'Parked' }
const OUTCOME = { done: 'Done', approved: 'Approved', 'sent back': 'Sent back', decided: 'Decided', withdrawn: 'Dropped' }
const CATEGORY = { bug: 'Bug', new: 'New feature', improvement: 'Improvement', upkeep: 'Upkeep' }
const CLOSED_DAYS = 14
const IDLE_DAYS = 14

// Which item is open, and on the open Duo whether the right page shows it or its project.
let activeId = null, detailMode = 'project', trigger = null
let projects = [], items = [], runners = [], starts = [], pauses = [], newToken = null, newKey = null, shots = {}, drafts = {}, was = {}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const command = text => `<span class="code"><code>${esc(text)}</code><button type="button" data-copy title="Copy" aria-label="Copy: ${esc(text.slice(0, 80))}"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 5.5v-4h9v9h-4M1.5 5.5h9v9h-9z"/></svg></button></span>`
const today = () => new Date().toLocaleDateString('sv')
const day = d => new Date(d.length === 10 ? d + 'T12:00' : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
// The notice is a popover: that is the only way to show it above an open sheet.
function say(text, undo, detail, more) {
  notice.innerHTML = `<span class="notice-copy${detail ? '' : ' save-warning'}">${detail ? `<span class="notice-title">${esc(text)}</span><span class="notice-detail">${esc(detail)}</span>` : esc(text)}</span>
    ${undo ? `<button class="button secondary" ${undo}>Undo</button>` : `<button type="button" class="close-button" data-hush aria-label="Close this message">${icon('close')}</button>`}${more ? `<div class="notice-more">${more}</div>` : ''}`
  if (notice.matches(':popover-open')) notice.hidePopover()
  notice.showPopover()
  clearTimeout(say.t)
  say.t = setTimeout(() => notice.hidePopover(), undo ? 15000 : 8000)
}

const active = () => projects.filter(p => !p.archived)
const projectName = id => projects.find(p => p.id === id)?.name ?? id
const late = i => i.due && i.due <= today()
const RANK = { approve: 0, do: 1, decide: 2 }
const byUrgency = (a, b) => (late(b) ? 1 : 0) - (late(a) ? 1 : 0) || RANK[a.type] - RANK[b.type] || (b.blocks ? 1 : 0) - (a.blocks ? 1 : 0)
  || (a.due ?? '9').localeCompare(b.due ?? '9') || a.id - b.id

// Answers show at once and are saved behind them. `pending` holds the saves by item.
const pending = new Map()
let edits = 0

async function load() {
  await Promise.all(pending.values())
  const at = edits
  const since = new Date(Date.now() - CLOSED_DAYS * 864e5).toISOString()
  const [p, i, r, s, w] = await Promise.all([
    db.from('projects').select().order('created_at').order('id'),
    db.from('items').select().or(`state.neq.done,resolved_at.gte.${since}`).order('id'),
    db.from('runners').select('id, name, kind, url, seen_at, can').order('id'),
    db.from('starts').select().gte('created_at', since).order('id'),
    db.from('pauses').select('kind, target, run'),
  ])
  const failed = [p, i, r, s, w].find(x => x.error)
  if (failed) throw failed.error
  if (at !== edits) return load()
  const paths = i.data.filter(x => x.shot_path && x.state !== 'done').map(x => x.shot_path)
  const signed = paths.length ? (await db.storage.from('shots').createSignedUrls(paths, 3600)).data ?? [] : []
  if (at !== edits) return load()
  projects = p.data
  items = i.data
  runners = r.data
  starts = s.data
  pauses = w.data
  shots = Object.fromEntries(signed.filter(s => s.signedUrl).map(s => [s.path, s.signedUrl]))
  badge()
}

// Paused agents can read Mesa and change nothing, and nothing starts.
const paused = (kind, target = '') => pauses.some(x => x.kind === kind && x.target === String(target))
const runnersFor = id => runners.filter(r => r.kind === 'cloud' || r.can.includes(id))
const held = id => paused('all') || paused('project', id) || runnersFor(id).length > 0 && runnersFor(id).every(r => paused('runner', r.id))
const pauseButton = (kind, target = '', label = 'Pause', first) => paused(kind, target)
  ? `<button type="button" class="button" data-pause="${kind}" data-target="${esc(target)}" data-on>${icon('inFlight')}${kind === 'project' ? 'Resume agents here' : 'Resume'}</button>`
  : `<button type="button" class="button${first ? '' : ' secondary'}" data-pause="${kind}" data-target="${esc(target)}">${icon('parked')}${label}</button>`
const resume = (kind, target = '') => `<button type="button" class="text-action" data-pause="${kind}" data-target="${esc(target)}" data-on>Resume</button>`
const pauseNote = p => paused('all') ? `<div class="paused"><p>${icon('parked')}All agents are paused</p>${resume('all')}</div>`
  : p && paused('project', p.id) ? `<div class="paused"><p>${icon('parked')}Agents are paused in ${esc(p.name)}</p>${resume('project', p.id)}</div>` : ''

// What Mesa did about the work this item was holding up.
const resumes = i => i.blocks && projects.find(p => p.id === i.project_id)?.resumes
const awake = r => Date.now() - new Date(r.seen_at ?? 0) < 120000
const computersFor = id => runners.filter(r => r.kind === 'computer' && r.can.includes(id))
const cloud = () => runners.find(r => r.kind === 'cloud')
// Only a computer says when a run ends.
const running = s => s.state === 'started' && runners.some(r => r.id === s.runner_id && r.kind === 'computer')
const lastStart = i => starts.findLast(x => x.items.includes(i.id) && !x.off?.includes(i.id))
const starting = i => { const s = lastStart(i); return !!s && (['waiting', 'sent'].includes(s.state) || running(s)) }
// An agent has it, so it cannot be taken back.
const taken = i => { const s = lastStart(i); return !!s && (s.state === 'sent' || running(s)) }
const startable = i => !!cloud() || computersFor(i.project_id).length > 0
const merging = s => items.some(i => s.items.includes(i.id) && i.outcome === 'approved' && i.merge_url && !i.merged_at)
function startText(s) {
  const by = s.agent ? ` by ${s.agent}` : ''
  const asleep = !cloud() && computersFor(s.project_id).length && !computersFor(s.project_id).some(awake)
  if (s.state === 'waiting') return (s.note ? `${s.note} ` : '') + (held(s.project_id) ? 'Waits until you resume agents' : asleep ? `Waits for ${computersFor(s.project_id)[0].name} to wake up`
    : !merging(s) && starts.some(x => x.project_id === s.project_id && running(x)) ? 'Starts when the current run in this project ends' : new Date(s.due_at) > Date.now() ? (merging(s) ? 'Merges in about a minute' : 'Work resumes in about a minute') : 'Starts in a moment')
  if (s.state === 'finished' && s.error) return `Did not get done${by}. You dismissed it ${day(s.updated_at)}`
  if (s.note && s.state !== 'failed') return s.note + (running(s) ? ' Work goes on.' : '')
  return { sent: `Starting ${s.agent}`, started: `Picked up${by} ${day(s.updated_at)}`, finished: `Picked up${by}, run ended ${day(s.updated_at)}`, failed: s.runner_id && s.agent ? `Failed${by}` : 'Failed to start' }[s.state]
}

const viewOf = {
  // This order is the order on the page.
  approve: list => list.filter(i => i.state === 'open' && i.type === 'approve').sort(byUrgency),
  do: list => list.filter(i => i.state === 'open' && i.type === 'do').sort(byUrgency),
  decide: list => list.filter(i => i.state === 'open' && i.type === 'decide').sort(byUrgency),
  queued: list => inState(list, 'queued'),
}
const LABEL = { approve: 'To approve', do: 'To do', decide: 'Decisions', queued: 'Queued' }
const inState = (list, state) => list.filter(i => i.state === state)
const waiting = list => list.filter(i => i.state === 'open').sort(byUrgency)
const deferred = i => ['open', 'queued'].includes(i.state) && !!i.deferred_until && new Date(i.deferred_until) > Date.now()
const onBoard = () => items.filter(i => active().some(p => p.id === i.project_id) && !deferred(i))
const ofProject = p => items.filter(i => i.project_id === p.id && !deferred(i))
const number = p => String(active().indexOf(p) + 1).padStart(2, '0')

// #home, #home/<view>, #projects, #project/<id>, #project/<id>/<view>, #activity, #closed, #settings
function route() {
  const [name, a, b] = location.hash.slice(1).split('/')
  if (name === 'project') {
    const p = active().find(x => x.id === a)
    if (p) return { name, p, base: 'project/' + p.id, view: b in viewOf ? b : null }
  }
  if (['projects', 'activity', 'closed', 'settings'].includes(name)) return { name, base: 'home', view: null }
  return { name: 'home', base: 'home', view: a in viewOf ? a : null }
}
// One category at a time, on every list. It lasts until you leave Mesa or tap it again.
let only = null
const picked = list => only ? list.filter(i => i.category === only) : list
const inView = r => picked(r.name === 'project' ? ofProject(r.p) : onBoard())
const isDuo = () => viewport.state.layout !== 'regular'
const isSpread = () => viewport.state.layout === 'spread'
const isPhone = () => !!viewport.state.phone
const isCompact = () => isDuo() || isPhone()
const twoPages = () => isSpread() && ['home', 'projects', 'project'].includes(route().name)

const inkOf = id => inkIndex(active().findIndex(p => p.id === id))
const inkFor = id => `data-ink="${inkOf(id)}"`

// One set of figures for home, each project in a list and a project's own page.
function summary(list, r, sticky) {
  return figures(picked(list), r.base, r.view, r.p, sticky) + categories(list, r.view)
}
function categories(list, view) {
  const shown = view ? viewOf[view](list) : route().name === 'project' ? list.filter(i => i.state !== 'done') : Object.values(viewOf).flatMap(of => of(list))
  const counts = Object.keys(CATEGORY).map(c => [c, shown.filter(i => i.category === c).length]).filter(([c, n]) => n || c === only)
  return counts.length > 1 || only ? `<div class="categories" role="group" aria-label="Show one category">${counts.map(([c, n]) => `<button type="button" data-only="${c}" aria-pressed="${c === only}">${CATEGORY[c]} <b>${n}</b></button>`).join('')}</div>` : ''
}
// Each number opens its list, and closes it when it is already open.
function figures(list, base, view, p, sticky) {
  const counts = Object.entries(viewOf).map(([id, of]) => [id, of(list).length])
  return `<nav class="summary${p ? ' project-figures' : ''}${sticky ? ' project-filter-bar' : ''}" data-many="${counts.some(([, n]) => n > 9)}" aria-label="${p ? esc(p.name) + ', by kind' : 'Show only'}">${counts.map(([id, n]) => `<a class="summary-choice${id === 'queued' ? ' agent-summary' : ''}${n ? '' : ' none'}" href="#${esc(id === view ? base : base + '/' + id)}" data-filter="${id}" data-on="${id === view}"${id === view ? ' aria-current="true"' : ''}>
    <span class="summary-number"><b data-count="${id}"${p ? ` data-count-project="${esc(p.id)}"` : ''}>${n}</b></span><span class="summary-label">${LABEL[id]}</span></a>`).join('')}</nav>`
}

// The mountain: a layer of rock for each item that waits for you. It is drawn once its size is known.
const hillScene = (purpose, p) => `<div class="hill-scene hill-${purpose}" data-hill-purpose="${purpose}" data-hill-project="${esc(p?.id ?? '')}"></div>`
const layerOf = i => ({ id: i.id, type: i.type, title: i.title, project: i.project_id, blocks: i.blocks, overdue: !!i.due && i.due < today() })
const signInLayers = Array.from({ length: 12 }, (_, i) => ({ id: 'layer-' + i, type: 'do', title: '', project: i * 3 % 7 }))
function drawHill(mount, hour) {
  const { hillPurpose: purpose, hillProject: id } = mount.dataset, r = route()
  const size = { width: mount.clientWidth, height: mount.clientHeight, hour }
  if (purpose === 'signin') return mount.innerHTML = mesaHill(signInLayers, { ...size, projects: signInLayers.map((_, i) => ({ id: i })), interactive: false, label: 'A mountain in layers.' })
  const p = purpose === 'project' ? projects.find(x => x.id === id) : null, list = p ? ofProject(p) : onBoard(), layers = waiting(list).map(layerOf)
  const view = p ? r.p === p ? r.view : null : r.view
  mount.dataset.hillEmpty = String(!layers.length)
  mount.innerHTML = mesaHill(layers, { ...size, projects: active(), filter: view, queued: viewOf.queued(list).map(layerOf),
    projectInk: p ? inkOf(p.id) : null, start: p ? 16 : parseFloat(mount.closest('.hero')?.style.getPropertyValue('--measured-hill-start')) || undefined,
    spreadFold: !p && isSpread() && !layers.length ? Math.floor(innerWidth / 2) : null })
}
// The number, its words and the mountain share one band, whatever the number is.
function fitHero() {
  const hero = $('.hero:not(.clear-landscape)'), statement = hero?.querySelector('.hero-statement'), number = statement?.querySelector('.hero-count'), words = statement?.querySelector('h1')
  if (!number || !number.offsetWidth) return
  const box = el => el.getBoundingClientRect(), token = name => parseFloat(getComputedStyle(root).getPropertyValue(name))
  for (const key of ['fontSize', 'lineHeight', 'width']) number.style[key] = ''
  Object.assign(statement.style, { gap: 'var(--hero-number-gap)', width: 'max-content', maxWidth: 'none' })
  const style = getComputedStyle(number), base = parseFloat(style.fontSize), probe = document.createElement('span')
  probe.className = 'hero-probe'
  for (const key of ['fontFamily', 'fontSize', 'fontWeight', 'fontVariationSettings', 'fontOpticalSizing', 'letterSpacing']) probe.style[key] = style[key]
  hero.append(probe)
  // The words stand right after this number, so one digit leaves no hole beside it.
  probe.textContent = number.textContent.trim()
  const widest = () => Math.ceil(box(probe).width)
  const gap = Math.max(16, token('--hero-number-gap') || 0), hillGap = token('--hero-hill-gap') || 12, width = box(hero).width
  const room = width * (token(width < 600 ? '--hero-copy-share' : '--hero-copy-wide-share') || .5) - (box(statement).left - box(hero).left) - hillGap - box(words).width - gap
  let max = widest()
  if (max > room) {
    const size = Math.floor(Math.max(base * .55, base * room / max) / 4) * 4 + 'px'
    probe.style.fontSize = number.style.fontSize = number.style.lineHeight = size
    max = widest()
  }
  number.style.width = max + 'px'
  statement.style.gap = gap + 'px'
  probe.remove()
  // Digits can reach past their box, so the gap is measured between the letters.
  const ink = el => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect() }
  const between = ink(words).left - ink(number).right, air = Math.max(12, Math.round(parseFloat(getComputedStyle(number).fontSize) * .15))
  if (between < air) statement.style.gap = gap + air - between + 'px'
  hero.style.setProperty('--measured-hill-start', box(statement).right - box(hero).left + hillGap + 'px')
}
// A 44px target reaches below the last line of a title, so the note under it is placed from the letters.
function fitTitles() {
  for (const title of document.querySelectorAll('.work-item .item-title')) {
    title.style.removeProperty('--title-flow-adjust')
    const row = title.closest('.work-item'), text = title.querySelector('.title-text'), notes = row.querySelector('.approval-notes, .annotation')
    if (!isCompact() || !notes) continue
    const range = document.createRange()
    range.selectNodeContents(text)
    title.style.setProperty('--title-flow-adjust', 4 - (notes.getBoundingClientRect().top - range.getBoundingClientRect().bottom) + 'px')
  }
}
function refreshHills() {
  const now = new Date(), hour = now.getHours() + now.getMinutes() / 60
  root.style.setProperty('--hero-sky', `var(--sky-${mesaHill.period(hour)})`)
  fitHero()
  fitTitles()
  document.querySelectorAll('[data-hill-purpose]').forEach(mount => {
    const id = mount.contains(document.activeElement) && document.activeElement.dataset.item
    drawHill(mount, hour)
    const layers = [...mount.querySelectorAll('.hill-layer')], here = id && (layers.find(g => g.dataset.item === id) ?? layers[0])
    if (!here) return
    layers.forEach(g => g.setAttribute('tabindex', g === here ? '0' : '-1'))
    here.focus({ preventScroll: true })
  })
}

const author = i => [i.logged_by || 'You', day(i.created_at)].join(', ')
function dueNote(i) {
  if (!i.due) return ''
  if (i.due < today()) return `<p class="due is-overdue">Overdue · ${day(i.due)}</p>`
  return `<p class="due">Due ${i.due === today() ? 'today' : day(i.due)}</p>`
}
// What waits for you, and the backlog. Work an agent carries, work you parked and a date still to come are left alone.
function idleDays(i) {
  const days = Math.floor((Date.now() - new Date(i.updated_at)) / 864e5)
  return days >= IDLE_DAYS && ['open', 'queued'].includes(i.state) && !(i.due > today()) ? days : 0
}
// Defer puts an item away until tomorrow. The message after it offers the other times, on the owner's clock.
const midnight = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d }
// Three hours from now, on the next half hour.
const laterToday = () => { const d = new Date(Date.now() + 3 * 36e5); d.setMinutes(Math.ceil(d.getMinutes() / 30) * 30, 0, 0); return d }
const LATER = { today: ['Later today', laterToday], day: ['Tomorrow', () => midnight(1)], week: ['A week', () => midnight(7)], month: ['A month', () => midnight(30)] }
const laterChoices = (id, now) => Object.entries(LATER).filter(([key, [, when]]) => key !== now && (key !== 'today' || when() < midnight(1)))
  .map(([key, [label]]) => `<button type="button" class="text-link" data-defer="${id}" data-until="${key}" aria-label="Defer instead: ${label.toLowerCase()}">${label}</button>`).join('')
const backOn = at => { const d = new Date(at); return d < midnight(1) ? `today at ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : d < midnight(2) ? 'tomorrow' : day(at) }
let showDeferred = false
function deferredList(list, inProject) {
  const away = list.filter(deferred).sort((a, b) => a.deferred_until.localeCompare(b.deferred_until))
  return away.length ? `<details class="deferred"${showDeferred ? ' open' : ''}><summary>${away.length} deferred</summary><ul class="rows">${away.map(i => `<li><div><button class="text-link" data-open="${i.id}">${esc(i.title)}</button><span class="meta">${inProject ? '' : esc(projectName(i.project_id)) + ' · '}Back ${backOn(i.deferred_until)}</span></div><button class="button secondary" data-back="${i.id}" aria-label="Bring back: ${esc(i.title)}">Bring back</button></li>`).join('')}</ul></details>` : ''
}
const dropLink = i => `<button type="button" class="text-link" data-discard="${i.id}" aria-label="Drop: ${esc(i.title)}">Drop it</button>`
// Notes in the margin.
function annotation(i, compact) {
  const parts = [dueNote(i), i.blocks && `<p class="blocker">Holds up: ${esc(i.blocks)}</p>`, nothingToSee(i) && '<p>No screenshot yet</p>',
    idleDays(i) && `<p class="idle">Idle for ${idleDays(i)} days ${dropLink(i)}</p>`,
    !compact && `<p class="agent-note">${esc(author(i))}</p>`].filter(Boolean)
  if (!parts.length) return ''
  return `<aside class="annotation ${i.due || i.blocks || i.type === 'decide' ? 'attention-note' : 'quiet-note'}" aria-label="Notes for ${esc(i.title)}">${parts.join('')}</aside>`
}

// A link to someone's own machine does not open on your phone.
const isLocal = url => /^(localhost|.*\.(localhost|local)|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|\[.*\]|[^.]+)$/.test(new URL(url).hostname)
const linksOf = i => i.links.filter(l => /^https?:\/\//.test(l?.url) && URL.canParse(l.url))
const approveText = i => i.merge_url ? 'Approve and merge' : 'Approve'
const nothingToSee = i => i.type === 'approve' && !shots[i.shot_path] && !linksOf(i).some(l => !isLocal(l.url))

// Only a to-do has a mark. Approvals open, so nobody approves what they have not seen.
const check = i => `<span class="check-anchor"><button class="item-check" role="checkbox" aria-checked="false" data-check="${i.id}" aria-label="Mark done: ${esc(i.title)}"><svg class="check-glyph" viewBox="0 0 24 24" aria-hidden="true"><path class="check-outline" d="M1 1H23V23H1Z"/><path class="check-tick" d="M5 12L10 17L20 6"/></svg></button></span>`

// One tap answers. In the list the marks stand where a to-do has its box.
const choices = (i, attr, notes) => `<div class="choices">${i.options.map(o => `<button class="choice" ${attr} data-option="${esc(o.label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle class="dot" cx="12" cy="12" r="5"/></svg><span>${esc(o.label)}${notes && o.note ? `<small>${esc(o.note)}</small>` : ''}</span>${o.recommended ? '<em>Recommended</em>' : ''}</button>`).join('')}</div>`

function row(i, inProject) {
  const shot = i.type === 'approve' && shots[i.shot_path], chosen = i.id === activeId && twoPages(), compact = isCompact()
  const note = annotation(i, compact), beside = shot && compact
  const why = i.type !== 'do' && i.detail && !compact
  const action = i.type !== 'decide' ? '' : i.options.length ? choices(i, `data-choose="${i.id}"`) : `<div class="decision-options"><button class="button secondary" data-open="${i.id}">Write your answer</button></div>`
  const label = [!inProject && esc(projectName(i.project_id)), CATEGORY[i.category]].filter(Boolean).join(' · ')
  return `<article class="work-item${note ? ' has-list-note' : ''}${shot ? ' has-proof' : ''}${chosen ? ' is-selected' : ''}" data-list-item="${i.id}" data-kind="${i.type}" ${inkFor(i.project_id)}${label ? '' : ' data-project-context="true"'}>
    ${label ? `<p class="list-project">${label}</p>` : ''}
    ${beside ? '<div class="approval-list-copy">' : ''}<h3 class="item-title">${i.type === 'do' ? check(i) : ''}<button class="text-trigger" data-open="${i.id}"${chosen ? ' aria-current="true"' : ''}><span class="title-text">${withArrow(i.title)}</span></button></h3>
    ${beside ? `<div class="approval-notes"><p class="approval-author meta">${esc(author(i))}</p>${note}</div></div>` : ''}
    ${shot ? `<button class="approval-evidence" data-open="${i.id}" aria-label="Open the screenshot: ${esc(i.title)}"><img class="approval-thumbnail" src="${esc(shot)}" alt=""></button>` : ''}
    ${beside ? '' : note}${why || action ? `<div class="item-body">${why ? `<p>${esc(brief(i.detail))}</p>` : ''}${action}</div>` : ''}
  </article>`
}
// The arrow stays on the line of the last letters.
const withArrow = title => title.replace(/^([^]*?)(\S{1,12})\s*$/u, (_, start, end) => `${esc(start)}<span class="title-tail">${esc(end)}${icon('arrow')}</span>`)
// One or two sentences for the list. The whole text is in the item.
function brief(text) {
  const plain = text.replace(/```[^]*?```/g, ' ').replace(/`/g, '').replace(/^\s*[-*•]\s+/gm, '').replace(/\s+/g, ' ').trim()
  return plain.length <= 160 ? plain : plain.slice(0, 160).replace(/\s\S*$/, '') + '…'
}

const agentRow = i => {
  const notes = [CATEGORY[i.category], idleDays(i) && `Idle for ${idleDays(i)} days`].filter(Boolean)
  return `<button class="agent-row" data-open="${i.id}">${esc(i.title)}${notes.length ? `<span class="meta">${notes.join(' · ')}</span>` : ''}</button>`
}
const agentRows = (list, empty) => list.length ? list.map(agentRow).join('') : `<p class="empty">${empty}</p>`
const agentGroup = (list, state, empty, name) => `<section class="agent-group"><h4 class="agent-heading">${icon(name)}<span>${STATE[state]} · ${inState(list, state).length}</span></h4><div>${agentRows(inState(list, state), empty)}</div></section>`

// The columns of the board, and what each one in flight is doing.
const flightNote = i => paused('item', i.id) ? 'Paused' : lastStart(i) ? startText(lastStart(i)) : ''
function boardCard(i) {
  const note = i.state === 'flight' && flightNote(i), on = paused('item', i.id)
  return `<div class="board-card" data-card="${i.id}"><button type="button" class="board-grip" data-grip="${i.id}" aria-label="Move: ${esc(i.title)}">${icon('grip')}</button>
    <div>${agentRow(i)}${note ? `<p class="meta board-note">${esc(note)}</p>` : ''}</div>${i.state === 'flight' ? `<button type="button" class="board-pause" data-pause="item" data-target="${i.id}"${on ? ' data-on' : ''} aria-label="${on ? 'Resume' : 'Pause'}: ${esc(i.title)}">${icon(on ? 'inFlight' : 'pause')}<span>${on ? 'Resume' : 'Pause'}</span></button>` : ''}</div>`
}
const EMPTY = { parked: 'Nothing parked.', queued: 'No queued work.', flight: 'Nothing in flight.' }
const workBoard = list => `<div class="board">${COLUMNS.map(([state, name, mark]) => { const own = inState(list, state)
  return `<section class="board-column" data-column="${state}"><h3 class="agent-heading">${icon(mark)}<span>${name} · ${own.length}</span></h3>${own.map(boardCard).join('') || `<p class="empty">${EMPTY[state]}</p>`}</section>` }).join('')}</div>`

const trouble = list => starts.filter(s => s.state === 'failed' && list.some(p => p.id === s.project_id)).map(s => `<div class="trouble" role="alert">
  <p>Work on ${esc(projectName(s.project_id))} did not get done. ${esc(s.error)}</p><div class="trouble-actions"><button class="button secondary" data-retry="${s.id}">Try again</button><button class="button secondary" data-dismiss-run="${s.id}">Dismiss</button></div></div>`).join('')

const sectionCount = (kind, n, p) => `<span class="meta section-count" data-count="${kind}"${p ? ` data-count-project="${esc(p.id)}"` : ''}>${n}</span>`
const showAll = p => `<div class="filter-caption"><a href="#${p ? 'project/' + esc(p.id) : 'home'}">Show everything</a></div>`
// `inProject` is the project itself.
function ownerSections(list, view, inProject) {
  const ids = { approve: 'to-approve', do: 'to-do', decide: 'decisions' }
  const empty = { do: 'Nothing to do right now.', approve: 'Nothing to approve right now.', decide: 'No open decisions.' }
  const kinds = view ? [view] : Object.keys(ids).filter(k => !only || viewOf[k](list).length)
  return kinds.map(kind => {
    const rows = viewOf[kind](list)
    return `<section id="${ids[kind]}" class="owner-section" data-work-section="${kind}"><div class="section-title"><h2>${LABEL[kind]}</h2>${sectionCount(kind, rows.length, inProject)}${view ? showAll(inProject) : ''}</div>
      ${rows.map(i => row(i, inProject)).join('') || `<p class="empty empty-filter">${icon('hill')}${empty[kind]}</p>`}</section>`
  }).join('')
}
function queuedSection(list, inProject, view) {
  const groups = inProject ? agentRows(viewOf.queued(list), 'No queued work.') : active().map(p => [p, viewOf.queued(list.filter(i => i.project_id === p.id))]).filter(([, l]) => l.length)
    .map(([p, l]) => `<article class="queued-project" ${inkFor(p.id)}><h3><a href="#project/${esc(p.id)}">${esc(p.name)}</a></h3>${agentRows(l)}</article>`).join('') || '<p class="empty">No queued work.</p>'
  return `<section id="queued" class="queued-section" data-work-section="queued"><div class="section-title"><h2>Queued with agents</h2>${sectionCount('queued', viewOf.queued(list).length, inProject)}${view ? showAll(inProject) : ''}</div>${groups}</section>`
}
// Home leaves queued work to its own list, except when you ask for one category.
const lists = (list, view, inProject) => view === 'queued' ? queuedSection(list, inProject, view) : ownerSections(list, view, inProject) + (only && !view && !inProject && viewOf.queued(list).length ? queuedSection(list) : '')

const standing = p => p.stand || 'No status yet. The next assistant to work on it can write one.'
const ownFigures = (p, sticky) => figures(ofProject(p), 'project/' + p.id, null, p, sticky)
const projectColumn = p => `<article class="project-column" ${inkFor(p.id)}>
    <div class="project-heading"><a href="#project/${esc(p.id)}"><h3>${esc(p.name)}</h3><span class="mono">${number(p)}</span></a></div>
    <div class="project-summary"><p class="project-stand">${esc(standing(p))}</p>${paused('project', p.id) ? '<p class="meta">Agents paused</p>' : ''}</div>${ownFigures(p)}${agentGroup(ofProject(p), 'flight', 'Nothing in flight.', 'inFlight')}</article>`
const projectsSection = alone => `<section class="projects-section" id="projects" data-work-section="projects"><div class="section-title">${alone ? '<h1>Projects</h1>' : '<h2>Across the projects</h2>'}<button class="button secondary" data-form="project">${icon('add')}New project</button></div>
    <div class="project-grid">${active().map(projectColumn).join('') || '<p class="empty">No projects yet. Start with New project.</p>'}</div></section>`

function home(r) {
  const list = onBoard(), n = waiting(list).length, away = deferredList(items.filter(i => active().some(p => p.id === i.project_id)))
  // Nothing waits: the landscape takes the page.
  if (!n && !r.view && !only) return `<div class="home-sheet is-clear">${pauseNote()}${trouble(active())}<section class="hero clear-landscape" aria-labelledby="home-title">${hillScene('home')}<div class="hero-count" data-count="total">0</div>
      <h1 id="home-title" class="clear-title"><span>Nothing </span><span>needs you.</span></h1><div class="clear-foot">${figures(list, r.base, null)}<button class="button secondary" data-form="item">${icon('add')}${active().length ? 'Add an item' : 'Create your first project'}</button></div></section>${away}</div>`
  return `<div class="home-sheet"><section class="hero" aria-labelledby="home-title">${hillScene('home')}<div class="hero-statement" data-digits="${String(n).length}"><div class="hero-count" data-count="total" aria-hidden="true">${n}</div>
      <h1 id="home-title"><span class="unseen">${n || ''} </span><em class="mark inserted">${!n ? 'Nothing' : n === 1 ? 'item' : 'items'}</em><br><span class="need-line">${n < 2 ? 'needs' : 'need'} you.</span></h1></div></section>
    ${summary(list, r)}${pauseNote()}${trouble(active())}<div class="sheet-rule">${lists(picked(list), r.view)}${r.view ? '' : away}</div>${r.view || isDuo() ? '' : projectsSection()}</div>`
}

const pauseHere = p => paused('all') ? '' : pauseButton('project', p.id, 'Pause agents here')
const projectFoot = p => `<section class="after"><button class="button secondary" data-archive="${esc(p.id)}">Remove ${esc(p.name)} from the board</button></section>`

const clearProject = (p, list, view) => !view && !only && !waiting(list).length
// The lists of one project, or a quiet line when your part is clear.
const projectLists = (p, list, view) => (clearProject(p, list, view) ? '<div class="project-clear"><h2>Nothing needs you here.</h2></div>' : lists(picked(list), view, p))
  + (view ? '' : deferredList(items.filter(i => i.project_id === p.id), true))

function project(r) {
  const { p, view } = r, list = ofProject(p)
  return `<div class="project-sheet" ${inkFor(p.id)}><div class="page-top"><a class="meta" href="#projects">Back to all projects</a></div>
    ${detailProjectHead(p)}
    ${summary(list, r, true)}${pauseNote(p)}${trouble([p])}<div class="sheet-rule">${projectLists(p, list, view)}</div>
    ${view ? '' : `<section class="project-agent-section"><div class="agent-line"><p class="agent-intro">Work carried by agents</p>${pauseHere(p)}</div>${workBoard(picked(list))}</section>${projectFoot(p)}`}</div>`
}

const duoProjects = chosen => `<section id="projects" data-work-section="projects"><header class="duo-page-heading"><h1>Projects <span class="meta">${active().length}</span></h1><button class="button secondary" data-form="project">${icon('add')}New project</button></header>
  <div class="duo-project-list">${active().map(p => `<article class="duo-project-row" ${inkFor(p.id)}${isSpread() && p === chosen ? ' aria-current="page"' : ''}><a href="#project/${esc(p.id)}" class="project-heading-link"><span class="meta">${number(p)}</span><h2>${esc(p.name)}</h2></a><p>${esc(standing(p))}</p></article>${ownFigures(p, isSpread() && p === chosen)}`).join('') || '<p class="empty">No projects yet. Start with New project.</p>'}</div></section>`
function duoProject(r) {
  const { p, view } = r, list = ofProject(p)
  // On the open Duo the figures of this project are on the left page.
  return `<div class="duo-project-detail" ${inkFor(p.id)}><a class="duo-back meta" href="#projects">All projects</a>${detailProjectHead(p)}
    ${isSpread() ? categories(list, view) : summary(list, r, true)}${pauseNote(p)}${trouble([p])}${projectLists(p, list, view)}
    ${view ? '' : `<section class="duo-agent-work"><div class="agent-line"><h2>Work carried by agents</h2>${pauseHere(p)}</div>${workBoard(picked(list))}</section>${projectFoot(p)}`}</div>`
}

function pickup(i) {
  const s = lastStart(i)
  if (!s) return ''
  return `<p class="${s.state === 'failed' ? 'error' : 'meta'} pickup">${esc(startText(s))}${s.session_url ? ` · <a href="${esc(s.session_url)}" target="_blank" rel="noopener">Open the agent's session</a>` : ''}</p>`
}
const activityHead = on => `<header class="page-heading activity-head"><h1>Activity</h1>${paused('all') ? pauseNote() : pauseButton('all', '', 'Pause all agents')}
    <nav class="tabs" aria-label="Show">${[['activity', 'By agents'], ['closed', 'Closed']].map(([n, l]) => `<a href="#${n}"${n === on ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</nav></header>`

// What agents did in the last two weeks: a line per project and day, with the changes inside.
const unfolded = new Set()
const DID = { finished: 'Finished', added: 'Added', started: 'Started', moved: 'Moved', withdrawn: 'Withdrew', edited: 'Edited', status: 'Updated the status' }
function did(c) {
  const { state, outcome } = c.after
  if (!c.item_id) return c.added ? 'added' : 'status'
  return outcome === 'done' ? 'finished' : outcome === 'withdrawn' ? 'withdrawn' : c.added ? 'added' : state === 'flight' ? 'started' : state ? 'moved' : 'edited'
}
const changeTitle = c => c.title ?? (c.added ? 'The project' : '')
function changesLine(list) {
  const left = list.filter(c => !c.undone)
  if (!left.length) return 'All undone'
  if (left.length === 1) return `${DID[did(left[0])]} ${changeTitle(left[0])}`.trim()
  return Object.keys(DID).map(k => [k, left.filter(c => did(c) === k).length]).filter(([, n]) => n).map(([k, n]) => k === 'status' ? 'status updated' : `${n} ${k}`).join(', ').replace(/^./, c => c.toUpperCase())
}
function changeRow(c) {
  const known = items.some(i => i.id === c.item_id), title = esc(changeTitle(c))
  return `<li${c.undone ? ' class="undone"' : ''}><span class="did">${c.item_id || c.added ? DID[did(c)] : 'Updated'}</span>
    <div>${known ? `<button class="text-link" data-open="${c.item_id}">${title}</button>` : `<span>${title || 'The status'}</span>`}<span class="meta">${esc(c.agent)}, ${new Date(c.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}${c.undone ? ', undone' : c.undoable || !c.item_id ? '' : ', changed since'}</span></div>
    ${c.undoable ? `<button class="text-action" data-revert="${c.id}" aria-label="Undo: ${DID[did(c)]} ${title}">Undo</button>` : ''}</li>`
}
// What is being worked on. Mesa knows this for its own runs. Of other assistants it only sees the changes they make.
const clock = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
function ago(at) {
  const minutes = Math.floor((Date.now() - new Date(at)) / 60000)
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.floor(minutes / 60)} h ago` : day(at)
}
function workingNow() {
  const here = active().map(p => p.id), shown = new Set(), link = i => `<button class="text-link" data-open="${i.id}">${esc(i.title)}</button>`
  const row = (id, titles, note) => `<li><b>${esc(projectName(id))}</b><div>${titles}<span class="meta">${esc(note)}</span></div></li>`
  const runs = starts.filter(s => here.includes(s.project_id) && (['waiting', 'sent'].includes(s.state) || running(s))).sort((a, b) => running(b) - running(a) || a.id - b.id).map(s => {
    const from = items.filter(i => s.items.includes(i.id)), at = s.started_at
    // The features the run has touched say more than the answer that set it off.
    const on = running(s) && !merging(s) ? items.filter(i => i.project_id === s.project_id && i.state === 'flight' && new Date(i.updated_at) >= new Date(at ?? s.created_at)) : []
    for (const i of on.length ? on : from) shown.add(i.id)
    const since = at ? ` since ${day(at) === day(new Date()) ? '' : `${day(at)}, `}${clock(at)}` : ''
    const quiet = Date.now() - new Date(s.updated_at) > 120000 ? `, last heard ${ago(s.updated_at)}` : ''
    const after = on.length && from.some(i => !on.includes(i)) ? `. Follows ${from.map(i => `“${i.title}”`).join(', ')}` : ''
    return row(s.project_id, (on.length ? on : from).map(link).join('') || '<span>Work in this project</span>', running(s) ? `${s.agent} is ${merging(s) ? 'merging it' : 'on it'}${since}${quiet}${after}` : startText(s))
  })
  const rest = items.filter(i => i.state === 'flight' && here.includes(i.project_id) && !shown.has(i.id)).sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
  const fresh = i => Date.now() - new Date(i.updated_at) < 36e5, line = i => row(i.project_id, link(i), `In flight, last change ${ago(i.updated_at)}`)
  const now = [...runs, ...rest.filter(fresh).map(line)], older = rest.filter(i => !fresh(i))
  return `<section class="working"><h2>Working now</h2>${now.length ? `<ul>${now.join('')}</ul>` : '<p class="empty">Mesa sees no agent at work right now.</p>'}${older.length
    ? `<details data-key="flight"${unfolded.has('flight') ? ' open' : ''}><summary><b>In flight</b><span>${older.length} with no change in the last hour</span></summary><ul>${older.map(line).join('')}</ul></details>` : ''}</section>`
}
async function activityView() {
  const { data, error } = await db.rpc('activity')
  if (error) throw error
  const days = Object.groupBy(data, c => new Date(c.at).toLocaleDateString('sv'))
  const name = d => d === today() ? 'Today' : d === new Date(Date.now() - 864e5).toLocaleDateString('sv') ? 'Yesterday' : day(d)
  return `${activityHead('activity')}<div class="activity">${workingNow()}${Object.entries(days).map(([d, list]) => `<section><h2>${name(d)}</h2>${Object.entries(Object.groupBy(list, c => c.project_id)).map(([id, group]) => `<details data-key="${d}/${esc(id)}"${unfolded.has(`${d}/${id}`) ? ' open' : ''}>
      <summary><b>${esc(projectName(id))}</b><span>${esc(changesLine(group))}</span></summary><ul>${group.map(changeRow).join('')}</ul></details>`).join('')}</section>`).join('') || '<p class="empty">Agents have not changed anything in the last two weeks.</p>'}</div>`
}
document.addEventListener('toggle', e => { if (e.target.dataset?.key) unfolded[e.target.open ? 'add' : 'delete'](e.target.dataset.key) }, true)

function closedView() {
  const list = inState(onBoard(), 'done').sort((a, b) => b.resolved_at.localeCompare(a.resolved_at))
  return `${activityHead('closed')}<div class="closed-list">${list.map(i => `<article class="closed-row" ${inkFor(i.project_id)}><div>
      <span class="meta project-label">${esc(projectName(i.project_id))}</span><button class="text-trigger" data-open="${i.id}"><h2>${withArrow(i.title)}</h2></button>
      <span class="meta">${OUTCOME[i.outcome]} · ${day(i.resolved_at)}</span>${i.comment ? `<p>${esc(brief(i.comment))}</p>` : ''}${pickup(i)}</div>
      ${lastStart(i)?.note ? '' : `<button class="button secondary" data-undo="${i.id}">Undo</button>`}</article>`).join('') || '<p class="empty">Nothing closed yet.</p>'}</div>`
}

// Notifications on this device. A browser only allows them right after a tap, so everything else is ready before it.
let pushKey = null
const pushReady = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const device = async () => pushReady() ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null
const base64url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
async function preparePush() {
  await navigator.serviceWorker.register('/sw.js')
  await navigator.serviceWorker.ready
  let { data, error } = await db.rpc('push_key')
  if (!data && !error) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
    const [open, secret] = await Promise.all([crypto.subtle.exportKey('raw', pair.publicKey), crypto.subtle.exportKey('jwk', pair.privateKey)]);
    ({ data, error } = await db.rpc('push_key', { public_key: base64url(open), private_key: secret.d }))
  }
  if (error) throw error
  pushKey = data
}
async function pushSection() {
  const wrap = inner => `<section><h2>Notifications</h2><p class="settings-copy">Mesa tells this device when an agent needs you: something to approve, to decide, or holding up other work. It also tells you when a merge you approved is done or did not work.</p>${inner}</section>`
  const note = text => wrap(`<p class="settings-copy"><strong>${text}</strong></p>`)
  if (!pushReady()) return note(/iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1
    ? 'On an iPhone or iPad this works from the Home Screen. In Safari choose Share, then Add to Home Screen. Open Mesa from its icon and come back here.' : 'This browser cannot show notifications.')
  if (Notification.permission === 'denied') return note('Notifications from Mesa are blocked on this device. Allow them in the settings of the device or browser, then come back here.')
  try {
    await preparePush()
    const here = await device()
    const on = here && Notification.permission === 'granted' && (await db.rpc('has_device', { endpoint: here.endpoint })).data
    return wrap(`<ul class="rows"><li><span>This device<span class="meta">${on ? 'On' : 'Off'}</span></span><button class="button secondary" data-push="${on ? 'off' : 'on'}">${on ? 'Turn off' : 'Turn on'}</button></li></ul>`)
  } catch (e) { return note(`Notifications could not be prepared: ${esc(e.message)}`) }
}
async function pushOn() {
  const registration = await navigator.serviceWorker.getRegistration()
  const options = { userVisibleOnly: true, applicationServerKey: pushKey }
  let made
  try { made = await registration.pushManager.subscribe(options) } catch (e) {
    // This browser still holds an address made with another key.
    if (e.name !== 'InvalidStateError') throw e
    await (await registration.pushManager.getSubscription())?.unsubscribe()
    made = await registration.pushManager.subscribe(options)
  }
  const { endpoint, keys } = made.toJSON()
  const { error } = await db.rpc('add_device', { endpoint, ...keys })
  if (error) { await made.unsubscribe(); throw error }
}
async function pushOff() {
  const here = await device()
  if (!here) return
  const { error } = await db.rpc('remove_device', { endpoint: here.endpoint })
  await here.unsubscribe()
  if (error) throw error
}
const badge = () => navigator.setAppBadge?.(waiting(onBoard()).length).catch(() => {})

async function settings() {
  const [{ data }, push, { data: keys }] = await Promise.all([db.auth.oauth.listGrants(), pushSection(), db.from('readers').select('id, name, project_id, starts, created_at').order('id')])
  const grants = data ?? [], readers = keys ?? []
  const removed = projects.filter(p => p.archived)
  const rows = (list, empty) => list.length ? `<ul class="rows">${list.join('')}</ul>` : `<p class="settings-copy">${empty}</p>`
  const small = (label, attr) => `<button class="button secondary" ${attr}>${label}</button>`
  const field = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`
  const seen = r => r.kind === 'cloud' ? 'Cloud · ' + esc(new URL(r.url).host) : !r.seen_at ? 'Computer · not set up yet' : awake(r) ? 'Computer · ' + (r.can.length ? 'awake' : 'awake, agent signed out') : 'Computer · last seen ' + day(r.seen_at)
  return `<header class="page-heading"><h1>Settings</h1></header><div class="settings">
    <section><h2>Appearance</h2>${field('Colour mode', `<select data-theme>${[['system', 'Follow the device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<option value="${v}"${theme.mode === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}</section>
    <section><h2>Movement</h2>${field('How much moves', `<select data-movement-choice aria-describedby="movement-hint">${[['full', 'Full'], ['calm', 'Calm'], ['none', 'None']].map(([v, l]) => `<option value="${v}"${motion.mode() === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`)}
      <p class="meta" id="movement-hint">Full moves the mountain. Calm keeps the ticks and the counting. Until you choose, the setting of this device decides.</p>
      <label class="check-row"><input type="checkbox" data-sounds${theme.sounds ? ' checked' : ''}><span class="drawn-check" aria-hidden="true">${icon('done')}</span><span>Play small sounds</span></label></section>
    ${push}
    <section><h2>Pause</h2><p class="settings-copy">Paused agents can read Mesa but not change it, and nothing new starts. Work running on your computer stops, and starts over when you resume.</p>
      <ul class="rows"><li><span>All agents</span>${pauseButton('all')}</li></ul></section>
    <section><h2>Resume work by itself</h2>
      <p class="settings-copy">When you answer an item that holds something up, Mesa waits a minute and then starts an agent on it. Undo within that minute cancels it. Your computer comes first. If it is asleep or signed out, the agent in the cloud takes over. A failed start is tried again once a day for three days.</p>
      ${newToken ? `<div class="token"><p>1. Copy the token for ${esc(newToken.name)}. It is not shown again.${command(newToken.token)}</p><p>2. On that computer, in your copy of Mesa, run this and paste the token.${command('node computer/mesa-computer.mjs setup')}</p></div>` : ''}
      ${runners.length ? `<ul class="rows">${runners.map(r => `<li><span>${esc(r.name)}<span class="meta">${seen(r)}${paused('runner', r.id) ? ' · paused' : ''}</span></span>${pauseButton('runner', r.id)}${small('Remove', `data-drop="${r.id}"`)}</li>`).join('')}
        ${active().map(p => `<li${p.resumes && !computersFor(p.id).length && !cloud() ? ' class="unserved"' : ''}><label for="r-${esc(p.id)}">${esc(p.name)}<span class="meta">${esc([...computersFor(p.id), cloud()].filter(Boolean).map(r => r.name).join(', then ') || (p.resumes ? `On, but nothing starts: ${runners.find(r => r.kind === 'computer')?.name ?? 'no computer'} does not have this project` : 'No agent has this project'))}</span></label><input type="checkbox" id="r-${esc(p.id)}" data-resumes="${esc(p.id)}"${p.resumes ? ' checked' : ''}></li>`).join('')}</ul>` : ''}
      <form class="inline-form" data-form="computer">${field('Add a computer', '<input name="label" required maxlength="80" autocomplete="off" placeholder="Its name">')}<button class="button secondary">Add</button></form>
      <form class="inline-form" data-form="runner">${field('Add an agent in the cloud', '<input name="label" required maxlength="80" autocomplete="off" placeholder="Its name">')}
        ${field('Address that starts it', '<input name="url" type="url" required pattern="https://.*" maxlength="500" autocomplete="off">')}
        ${field('Its token, stored encrypted', '<input name="token" type="password" required minlength="8" maxlength="500" autocomplete="off">')}<button class="button secondary">Add</button></form></section>
    <section><h2>Connect an assistant</h2><p>Add this address as a custom connector or MCP server. You sign in and approve it once.</p>${command(SUPABASE_URL + '/functions/v1/mcp')}
      ${rows(grants.map(g => `<li><span>${esc(g.client.name)}<span class="meta">Since ${day(g.granted_at)}${paused('client', g.client.id) ? ' · paused' : ''}</span></span>${pauseButton('client', g.client.id)}${small('Disconnect', `data-revoke="${esc(g.client.id)}"`)}</li>`), 'None connected yet.')}</section>
    <section><h2>Show running work elsewhere</h2><p class="settings-copy">A key lets another page of yours show what agents are working on now in one project. It reads that and nothing else, unless you also let it start agents.</p>
      ${newKey ? `<div class="token"><p>Copy the key for ${esc(newKey.name)}. It is not shown again.${command(JSON.stringify({ url: SUPABASE_URL, key: SUPABASE_KEY, token: newKey.token }))}</p></div>` : ''}
      ${readers.length ? rows(readers.map(r => `<li><span>${esc(r.name)}<span class="meta">${esc(projects.find(p => p.id === r.project_id)?.name ?? r.project_id)} · ${r.starts ? 'can start agents · ' : ''}since ${day(r.created_at)}</span></span>${small('Remove', `data-unread="${r.id}"`)}</li>`)) : ''}
      ${active().length ? `<form class="inline-form" data-form="reader">${field('Add a key', '<input name="label" required maxlength="80" autocomplete="off" placeholder="Where it is used">')}
        ${field('Project', `<select name="project">${active().map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>`)}
        <label class="check-row"><input type="checkbox" name="starts"><span class="drawn-check" aria-hidden="true">${icon('done')}</span><span>It can also start agents on work it sends</span></label><button class="button secondary">Add</button></form>` : ''}</section>
    <section><h2>Keyboard</h2><p class="settings-copy">Press / to search and ? to see every shortcut.</p>${small('Keyboard shortcuts', 'data-help')}</section>
    <section><h2>Removed projects</h2>${rows(removed.map(p => `<li><span>${esc(p.name)}</span>${small('Restore', `data-restore="${esc(p.id)}"`)}</li>`), 'None. A removed project keeps its items and can come back.')}</section>
    <section>${small('Sign out', 'data-signout')}</section></div>`
}

const signIn = () => `<section class="signin"><div class="signin-art">${hillScene('signin')}<h1>Sign in<br>to <em class="mark">Mesa.</em></h1></div>
  <form class="signin-form" data-form="signin"><label class="field"><span>Email</span><input name="email" type="email" autocomplete="username" required></label>
  <label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required></label>
  <p></p><button class="button">Sign in</button></form></section>`

async function consent(id) {
  const { data, error } = await db.auth.oauth.getAuthorizationDetails(id)
  if (error) return `<div class="consent"><h1>This request has expired.</h1><p>Start again from the assistant you are connecting.</p></div>`
  if (data.redirect_url) { location.assign(data.redirect_url); return '' }
  return `<div class="consent"><h1>Connect <em class="mark">${esc(data.client.name)}</em>?</h1>
    <p>It will be able to read every project, add and update items, and attach screenshots. It cannot approve, send back or decide for you, and it cannot delete anything.</p>
    <p>After you allow it, you go back to <code>${esc(data.redirect_uri)}</code>. Only continue if you just started this yourself.</p>
    <div class="toolbar"><button class="button" data-consent="approve">Allow</button><button class="button secondary" data-consent="deny">Refuse</button></div></div>`
}
const authorizationId = () => location.pathname === '/oauth/consent' && new URLSearchParams(location.search).get('authorization_id')

// The app supplies data and capabilities; the offline gallery uses this same renderer.
function detailProjectHead(p) {
  const list = ofProject(p)
  const head = projectHead(p, { projectIndex: active().indexOf(p), updatedLabel: day(p.updated_at), held: held(p.id),
    counts: Object.fromEntries(Object.keys(STATE).map(state => [state, inState(list, state).length])) })
  return head.replace('class="detail-project-head', 'class="project-banner detail-project-head').replace('</header>', hillScene('project', p) + '</header>')
}
function itemDetail(i) {
  const run = lastStart(i)
  return renderItemDetail(i, {
    project: projects.find(p => p.id === i.project_id), projectIndex: active().findIndex(p => p.id === i.project_id),
    outpostUrl: OUTPOST_URL, categories: CATEGORY, shot: shots[i.shot_path], draft: drafts[i.id], today: today(), author: author(i), idleDays: idleDays(i),
    dueLabel: i.due && day(i.due), deferred: deferred(i), deferredLabel: i.deferred_until && backOn(i.deferred_until),
    resolvedLabel: i.resolved_at && day(i.resolved_at),
    hasComputer: computersFor(i.project_id).length > 0, startable: startable(i), starting: starting(i), taken: taken(i), held: held(i.project_id), paused: paused('item', i.id),
    run: run && { ...run, text: startText(run) },
  })
}

function mountDetail(kept) {
  const i = items.find(x => x.id === activeId)
  // Keeps what you typed, and your place in it, unless the item itself changed.
  const form = kept ?? panel.querySelector('#item-form')
  if (i && form && +form.dataset.item === i.id && form.dataset.at === i.updated_at) { if (form.parentElement !== panel) panel.replaceChildren(form) }
  else panel.innerHTML = i ? itemDetail(i) : '<div class="duo-rest"><h2>All clear.</h2><p>Nothing here needs you.</p></div>'
}

const still = () => motion.mode() !== 'full'
installDetailUI(document, { still })
if (OUTPOST_URL) installRunPanels(document, { url: OUTPOST_URL })
function show(dialog) {
  if (!dialog.open) dialog.showModal()
  document.body.style.overflow = 'hidden'
  moments.enter(dialog, 'sheet-open')
}
// The sheet is closed at once. What slides away is a picture of it.
function dismiss(dialog, now) {
  if (!dialog.open) return
  motion.cancel()
  const picture = !now && !still() ? motion.snapshot(dialog) : null
  dialog.close()
  document.body.style.overflow = ''
  if (dialog === itemDialog) dialog.innerHTML = ''
  ;(trigger?.isConnected ? trigger : main).focus({ preventScroll: true })
  if (!picture) return
  const group = motion.begin('sheet-close')
  group.animate(motion.echo(group, picture), [{ transform: 'translateY(0)' }, { transform: `translateY(${picture.box.height}px)` }], 'detail')
  group.seal()
}
const closeSheets = () => { dismiss(itemDialog); dismiss(formDialog) }

// What you opened last, on this device, for an empty search.
const recent = () => { try { return JSON.parse(localStorage.getItem('recent')) ?? [] } catch { return [] } }
function openItem(id) {
  const i = items.find(x => x.id === id)
  if (!i) return
  try { localStorage.setItem('recent', JSON.stringify([id, ...recent().filter(x => x !== id)].slice(0, 20))) } catch { /* Only the list of recent items is lost. */ }
  motion.cancel()
  const title = still() ? null : motion.snapshot(document.querySelector(`[data-list-item="${id}"] .title-text`))
  activeId = id
  detailMode = 'item'
  trigger = document.activeElement
  if (twoPages() && i.state !== 'done' && !deferred(i)) drawNow()
  else {
    itemDialog.innerHTML = itemDetail(i)
    show(itemDialog)
  }
  const heading = $('#dialog-title')
  heading?.focus({ preventScroll: true })
  moments.titleTravel(title, heading)
}
// On the open Duo an item opens beside its list, so go to a page that has one.
async function reveal(i) {
  if (isSpread() && i.state !== 'done' && !deferred(i)) {
    only = null
    history.replaceState(null, '', i.type === 'feature' ? `#project/${i.project_id}` : '#home')
    await draw()
  }
  openItem(i.id)
}
let addAfter = false
function openForm(kind, projectId) {
  // The first item needs a project to be in.
  addAfter = kind === 'item' && !active().length
  if (addAfter) kind = 'project'
  trigger = document.activeElement
  const field = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`
  formDialog.innerHTML = `<form data-form="${kind}"><header class="dialog-head"><h2 id="form-title">${kind === 'project' ? 'New project' : 'Add an item'}</h2><button type="button" class="close-button" data-close aria-label="Close">${icon('close')}</button></header>
    <div class="dialog-body form-stack">${kind === 'project' ? field('Project name', '<input name="name" required autofocus maxlength="80" autocomplete="off">')
      : field('What needs to happen?', '<input name="title" required autofocus maxlength="200" autocomplete="off">')
        + field('Project', `<select name="project">${active().map(p => `<option value="${esc(p.id)}"${p.id === projectId ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)
        + field('Kind', '<select name="type"><option value="feature">Work for agents</option><option value="do">To do for me</option><option value="decide">Decision</option></select>')
        + field('Category', `<select name="category"><option value="">None</option>${Object.entries(CATEGORY).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`)}</div>
    <footer class="dialog-actions"><button class="button">${kind === 'project' ? 'Create project' : 'Add item'}</button></footer></form>`
  show(formDialog)
}

let scope = 'open', wanted = ''
function openSearch() {
  trigger = document.activeElement
  scope = 'open'
  wanted = ''
  utilityDialog.dataset.utility = 'search'
  utilityDialog.innerHTML = `<div class="utility-sheet"><header class="dialog-head"><h2 id="utility-title">Search</h2><button type="button" class="close-button" data-close aria-label="Close search">${icon('close')}</button></header>
    <div class="dialog-body"><label class="field"><span>Find work or a project</span><input id="work-search" type="search" autofocus autocomplete="off" maxlength="200" aria-controls="search-results"></label>
      <div class="search-filters" role="group" aria-label="Search in">${Object.entries(SCOPES).map(([v, l]) => `<button type="button" data-scope="${v}">${l} <b></b></button>`).join('')}</div>
      <p class="meta" id="search-count" role="status"></p><ul class="search-results" id="search-results"></ul></div></div>`
  show(utilityDialog)
  search()
}
function search() {
  const text = wanted.trim(), all = { items, projects: active(), words: i => [CATEGORY[i.category], KIND[i.type], STATE[i.state], OUTCOME[i.outcome]] }
  for (const b of utilityDialog.querySelectorAll('[data-scope]')) {
    b.setAttribute('aria-pressed', String(b.dataset.scope === scope))
    b.querySelector('b').textContent = find(all, text, b.dataset.scope).length
  }
  const last = recent(), place = i => last.indexOf(i.id)
  const hits = find(all, text, scope), list = text || scope === 'projects' ? hits : hits.filter(i => place(i) >= 0).sort((a, b) => place(a) - place(b))
  $('#search-count').textContent = text ? `${list.length} ${list.length === 1 ? 'result' : 'results'}` : scope === 'projects' ? 'All projects' : 'Opened last'
  $('#search-results').innerHTML = list.map(x => scope === 'projects' ? `<li><a class="search-result" href="#project/${esc(x.id)}"><strong>${esc(x.name)}</strong><span class="meta">${esc(standing(x))}</span></a></li>`
    : `<li ${inkFor(x.project_id)}><button type="button" class="search-result" data-found="${x.id}"><strong>${esc(x.title)}</strong><span class="meta">${esc(projectName(x.project_id))} · ${x.state === 'done' ? OUTCOME[x.outcome] : deferred(x) ? 'Back ' + backOn(x.deferred_until) : STATE[x.state] ?? KIND[x.type]}</span></button></li>`).join('')
    || `<li class="empty">${text ? 'Nothing here with these words.' : 'Nothing opened here yet. Type to search.'}</li>`
}
function openHelp() {
  trigger = document.activeElement
  utilityDialog.dataset.utility = 'help'
  utilityDialog.innerHTML = `<div class="utility-sheet"><header class="dialog-head"><h2 id="utility-title" tabindex="-1">Keyboard shortcuts</h2><button type="button" class="close-button" data-close aria-label="Close">${icon('close')}</button></header>
    <div class="dialog-body"><dl class="shortcut-list">${[['j / k', 'Next or previous item'], ['Enter', 'Open it'], ['d', 'Mark a to-do done, or open an approval or decision'], ['/', 'Search'], ['?', 'These shortcuts'], ['Escape', 'Close what is open']].map(([k, what]) => `<dt>${k}</dt><dd>${what}</dd>`).join('')}</dl></div></div>`
  show(utilityDialog)
  $('#utility-title').focus({ preventScroll: true })
}

function header(r) {
  root.dataset.route = r.name
  root.dataset.phone = String(isPhone())
  root.dataset.compact = String(isCompact())
  const signedOut = r.name === 'signin', on = n => n === r.name || n === 'projects' && r.name === 'project' || n === 'activity' && r.name === 'closed'
  const pages = [['home', 'Home'], ['projects', 'Projects'], ['activity', 'Activity'], ['settings', 'Settings']]
  let line = ''
  if (['home', 'projects'].includes(r.name)) {
    const list = inView(r), kinds = Object.keys(viewOf).filter(k => k !== 'queued' || r.view === 'queued')
    line = `<nav class="section-nav header-sections" aria-label="Sections">${kinds.map(k => `<a href="#${esc(r.base + '/' + k)}" data-section-link="${k}"><span class="section-link-label">${LABEL[k]} <b data-count="${k}">${viewOf[k](list).length}</b></span></a>`).join('')}<a href="#projects" data-section-link="projects"><span class="section-link-label">Projects <b>${active().length}</b></span></a></nav>`
  }
  $('#app-header').innerHTML = `<div class="shell header-inner"><a class="brand" href="/#home" aria-label="Mesa, home"><img class="dark-logo" src="/logo/wordmark.svg" alt="Mesa" width="144" height="67"></a>
    ${signedOut || isCompact() ? '' : `<nav class="app-nav" aria-label="Main navigation">${pages.map(([n, l]) => `<a class="nav-link" href="#${n}"${on(n) ? ' aria-current="page"' : ''}>${l}</a>`).join('')}<button class="header-search nav-link" data-search aria-label="Search">${icon('search')}<span>Search</span></button></nav><button class="button secondary header-add" data-form="item"${r.p ? ` data-project="${esc(r.p.id)}"` : ''}>${icon('add')}Add an item</button>`}
    ${isCompact() && !signedOut ? `<button class="header-search nav-link" data-search aria-label="Search">${icon('search')}</button>` : ''}
    ${isCompact() && !signedOut ? '' : `<button class="mode-button" data-mode-toggle aria-label="Switch between light and dark">${icon('sun')}${icon('moon')}</button>`}</div>${line}`
  const nav = $('#workspace-nav')
  nav.hidden = !isCompact() || signedOut
  nav.dataset.position = isDuo() ? viewport.state.nav : 'bottom'
  nav.innerHTML = nav.hidden ? '' : [['home', 'do', 'Needs you'], ['projects', 'project', 'Projects'], ['add', 'add', 'Add'], ['activity', 'agent', 'Activity'], ['settings', 'settings', 'Settings']].map(([n, i, l]) => {
    const tag = n === 'add' ? 'button' : 'a'
    return `<${tag} ${n === 'add' ? `type="button" data-form="item"${r.p ? ` data-project="${esc(r.p.id)}"` : ''}` : `href="#${n}"`} class="workspace-nav-item"${on(n) ? ' aria-current="page"' : ''}><span class="nav-symbol">${n === 'home' ? `<b data-count="total">${waiting(onBoard()).length}</b>` : icon(i)}</span><span>${l}</span></${tag}>`
  }).join('')
}

// Several draws can overlap while one waits on the network; only the newest may show.
let newest = 0
async function draw(kept) {
  const mine = ++newest
  const { data: { session } } = await db.auth.getSession()
  const full = !session || authorizationId()
  const r = full ? { name: 'signin' } : route()
  const html = full ? await (session ? consent(authorizationId()) : signIn()) : r.name === 'settings' ? await settings() : r.name === 'activity' ? await activityView() : null
  if (mine === newest) page(r, html, kept)
}
// The same, at once, for pages that need nothing from the network.
function drawNow() {
  const r = route()
  if (root.dataset.route === 'signin' || ['settings', 'activity'].includes(r.name)) return false
  newest++
  page(r, null)
  return true
}
// Drawing replaces every row, so the focus moves to the new copy of what had it.
function hold(area) {
  const el = document.activeElement
  if (!area.contains(el) || el === area) return () => {}
  const attribute = [...el.attributes].find(a => a.name.startsWith('data-') && a.value && a.name !== 'data-kind')
  return () => { if (!el.isConnected && attribute) area.querySelector(`${el.localName}[${attribute.name}="${CSS.escape(attribute.value)}"]`)?.focus({ preventScroll: true }) }
}
let drawnAt = 0
function page(r, html, kept) {
  drawnAt = Date.now()
  const spot = main.scrollTop, side = panel.scrollTop, refocus = [hold(main), hold(panel)]
  header(r)
  let detail = false, projectPage = null
  if (html !== null) main.innerHTML = html
  else if (r.name === 'closed') main.innerHTML = closedView()
  else if (r.name === 'home') {
    if (isSpread()) {
      const here = r.view ? viewOf[r.view](inView(r)) : [...viewOf.approve(inView(r)), ...viewOf.do(inView(r)), ...viewOf.decide(inView(r)), ...(only ? viewOf.queued(inView(r)) : [])]
      if (!here.some(i => i.id === activeId)) activeId = here[0]?.id ?? null
      detail = true
    }
    main.innerHTML = home(r)
  } else if (!isDuo()) main.innerHTML = r.p ? project(r) : projectsSection(true)
  else {
    const first = active()[0], shown = r.p ? r : first && { name: 'project', p: first, base: 'project/' + first.id, view: null }
    main.innerHTML = isSpread() || !r.p ? duoProjects(shown?.p) : duoProject(r)
    if (isSpread()) {
      detail = detailMode === 'item' && items.some(i => i.id === activeId)
      if (!detail && shown) projectPage = shown
    }
  }
  const clear = r.name === 'home' && !!main.querySelector('.clear-landscape')
  root.dataset.clearSpread = String(clear && isSpread())
  panel.hidden = !detail && !projectPage || clear
  if (detail && !clear) mountDetail(kept)
  else panel.innerHTML = projectPage ? duoProject(projectPage) : ''
  refreshHills()
  main.scrollTop = spot
  if (projectPage) panel.scrollTop = side
  refocus.forEach(back => back())
  refreshSections()
}

// A tapped notification opens Mesa on #item/12.
async function openLinked() {
  const id = Number(location.hash.match(/^#item\/(\d+)$/)?.[1])
  if (!id || !projects.length) return
  // Agents' work is not on the home page, so the open layout shows it beside its project.
  const i = items.find(x => x.id === id)
  history.replaceState(null, '', i?.type === 'feature' ? `#project/${i.project_id}` : '#home')
  await draw()
  if (i) openItem(id)
  else say('That item is no longer here.')
}
async function refresh() {
  let loaded = true
  try {
    if ((await db.auth.getSession()).data.session && !authorizationId()) await load()
  } catch (e) { loaded = false; say(`Could not load the latest: ${because(e)}`) }
  // Drawing would cut off what is still moving.
  await motion.whenIdle().catch(() => motion.cancel())
  await columns.free()
  await draw()
  await openLinked()
  return loaded
}

// Runs one change, then shows what the database now holds.
async function change(query, done, { undo, after, ready, detail } = {}) {
  const { data, error } = await query
  const missed = data && !data.length
  await ready
  if (error || missed) say(error ? `Not saved: ${because(error)}` : 'Not saved: this changed since you opened it. Look again.')
  else { after?.(); say(done, undo, detail) }
  await refresh()
  return !error && !missed
}

// Browsers word a lost connection each in their own way.
const because = e => /fetch|network|load failed/i.test(e.message) ? 'no connection. Try again.' : e.message
const next = (i, value, comment) => value === 'reopen' ? { state: i.type === 'feature' ? was[i.id] ?? 'queued' : 'open', outcome: null, comment: null, resolved_at: null }
  : value in STATE ? { state: value } : { state: 'done', outcome: value, comment, resolved_at: new Date().toISOString() }
const words = i => i.title.trim().replace(/[^.!?]$/, '$&.')

// The page answers at once and the save follows. A save that fails brings the item back.
async function settle(i, to, query, { title, detail, undo, more, moment }) {
  const id = i.id, before = waiting(onBoard()).map(x => ({ ...x })), old = { ...i }
  const rows = [...main.querySelectorAll('.work-item')].map(x => +x.dataset.listItem), at = rows.indexOf(id), neighbour = rows[at + 1] ?? rows[at - 1] ?? null
  const picture = moments.capture(String(id)), leaves = !(to.state === 'open' || to.deferred_until === null)
  const inPanel = panel.contains(document.activeElement), inSheet = itemDialog.open
  // Another time for an item that is already away: only the message changes.
  const again = moment.kind === 'defer' && deferred(old), inNotice = notice.contains(document.activeElement)
  Object.assign(i, to)
  edits++
  delete drafts[id]
  if (!leaves) activeId = id
  else if (activeId === id) {
    activeId = neighbour
    if (route().name !== 'home') detailMode = 'project'
  }
  dismiss(itemDialog, true)
  const drawn = drawNow()
  if (drawn && leaves && !again) {
    const target = isSpread() && inPanel ? $('#dialog-title') : inSheet || !document.activeElement || document.activeElement === document.body
      ? main.querySelector(`[data-check="${neighbour}"]`) ?? main.querySelector(`[data-open="${neighbour}"]`) ?? main : null
    target?.focus({ preventScroll: true })
  }
  const left = waiting(onBoard()), gone = of => before.some(of) && !left.some(of)
  const mile = { all: gone(() => true), project: gone(x => x.project_id === old.project_id), section: gone(x => x.type === old.type), overdue: gone(x => x.due < today()) }
  say(title, undo, detail || moments.aside(moment.kind, mile), more)
  if (again && inNotice) notice.querySelector('.button')?.focus({ preventScroll: true })
  if (drawn && !again) {
    if (['hand', 'defer', 'drop'].includes(moment.kind)) moments.transfer(moment.kind, picture, moment)
    else moments.run(moment.kind, picture, { answer: moment.answer, milestones: mile })
  }
  // An Undo waits for the save it undoes.
  const save = (pending.get(id) ?? Promise.resolve()).then(() => query(items.find(x => x.id === id) ?? i)).then(({ data, error }) => {
    const now = items.find(x => x.id === id)
    if (error || data && !data.length) {
      if (now) Object.assign(now, old)
      return error ? `Not saved: ${because(error)}` : 'Not saved: this changed since you opened it. Look again.'
    }
    if (now && data) now.updated_at = data[0].updated_at
  }, e => { Object.assign(items.find(x => x.id === id) ?? i, old); return `Not saved: ${because(e)}` }).finally(() => { edits++; if (pending.get(id) === save) pending.delete(id) })
  pending.set(id, save)
  const failed = await save
  if (failed) { motion.cancel(); say(failed) }
  if (!pending.size) await refresh()
  return !failed
}
const saved = (id, to) => now => db.from('items').update(to).eq('id', id).eq('updated_at', now.updated_at).select('id, updated_at')

// Puts an item away. A date still ahead brings it back in time for it.
async function defer(id, key) {
  const i = items.find(x => x.id === id)
  if (!key) return settle(i, { deferred_until: null }, saved(id, { deferred_until: null }), { title: `Back: ${words(i)}`, moment: { kind: 'undo' } })
  const until = LATER[key][1](), due = i.due > today() ? new Date(i.due + 'T00:00') : until
  const to = { deferred_until: new Date(Math.min(until, due)).toISOString() }, back = backOn(to.deferred_until)
  return settle(i, to, saved(id, to), { title: `Deferred: ${words(i)}`, detail: `It comes back ${back}.`, undo: `data-back="${id}"`, more: laterChoices(id, key),
    moment: { kind: 'defer', returnDate: back } })
}
const MOMENT = { done: 'done', approved: 'approve', 'sent back': 'sendback', decided: 'decide', withdrawn: 'drop', reopen: 'undo' }
// Dropping a feature in "In flight" starts an agent on it. `quiet` only moves it: the Undo of work that Mesa did not start.
async function moveTo(id, to, { quiet, after } = {}) {
  const i = items.find(x => x.id === id), from = i?.state
  if (!i || from === to || !(from in STATE)) return false
  await pending.get(id)
  const last = lastStart(i), stops = !!last && running(last)
  const starts = to === 'flight' && !quiet && startable(i), ran = from === 'flight' && (starting(i) || pauses.some(p => p.kind === 'item' && p.target === String(id) && p.run))
  if (starts && (paused('all') || paused('project', i.project_id))) { say('Not moved: you paused agents here. Resume them first.'); return false }
  const query = starts ? db.rpc('start_item', { item: id }).then(({ error }) => ({ error }))
    : db.from('items').update({ state: to }).eq('id', id).eq('updated_at', i.updated_at).select('id').then(x => x)
  // The page answers at once. The save follows, and what it finds is shown.
  edits++
  i.state = to
  if (!itemDialog.open) drawNow()
  const ok = await change(query, `${STATE[to]}: ${words(i)}`, { after, undo: `data-move="${id}" data-to="${from}"${from === 'flight' && !ran ? ' data-quiet' : ''}`,
    detail: starts ? 'An agent starts on it.' : to === 'flight' ? quiet ? 'It is back where it was.' : 'No agent can pick up this project, so nothing starts.' : stops ? 'Its agent stops.' : 'Nothing starts on it.' })
  const now = items.find(x => x.id === id)
  if (!ok && now === i) { i.state = from; drawNow() }
  return ok
}
const columns = board({ clear: () => notice.hidePopover?.(), move: (id, to) => moveTo(id, to).catch(err => say(`That did not work: ${err.message}`)) })
async function answer(id, value, fromList, option) {
  const i = items.find(x => x.id === id)
  if (value === 'start' || value in STATE) return moveTo(id, value === 'start' ? 'flight' : value, { after: () => dismiss(itemDialog) })
  if (value === 'back') return change(db.rpc('take_back', { item: id }).then(({ error }) => ({ error })), 'It is back on your list.', { after: () => { drafts[id] ??= i.comment; dismiss(itemDialog) } })
  if (option && !i.options.some(o => o.label === option)) return say('Not saved: the answers changed since you opened it. Look again.')
  const comment = [option, !fromList && drafts[id]?.trim()].filter(Boolean).join('\n\n') || null
  if (!comment && ['sent back', 'decided', 'hand'].includes(value)) {
    const error = $('#item-error')
    error.textContent = value === 'decided' ? 'Write the decision first.' : value === 'hand' ? 'Say what the agent should do first.' : 'Say what should change first.'
    error.hidden = false
    return $('#item-form textarea').focus()
  }
  if (value === 'hand') return settle(i, { type: 'feature', state: 'queued', comment }, () => db.rpc('hand_over', { item: id, note: comment }).then(({ error }) => ({ error })),
    { title: `Handed over: ${words(i)}`, detail: 'An agent starts in about a minute.', undo: `data-take="${id}"`, moment: { kind: 'hand' } })
  const { resolved_at, ...to } = next(i, value, comment), finished = to.state === 'done'
  if (finished) was[id] = i.state
  // Matching updated_at means you never approve something an agent has just changed.
  return settle(i, { ...to, resolved_at }, saved(id, to), {
    title: `${finished ? OUTCOME[value] : 'Reopened'}: ${words(i)}`, undo: finished && `data-undo="${id}"`,
    detail: !finished || value === 'withdrawn' ? '' : value === 'approved' && i.merge_url && !held(i.project_id) ? 'It merges in about a minute.' : !resumes(i) ? '' : held(i.project_id) ? 'Work waits until you resume agents.' : 'Work resumes in about a minute.',
    moment: { kind: MOMENT[value], answer: option } })
}

const FORMS = {
  async signin(f) {
    const { error } = await db.auth.signInWithPassword({ email: f.email.value, password: f.password.value })
    if (error) return say(`Could not sign in: ${because(error)}`)
    await refresh()
  },
  item: f => change(db.from('items').insert({ title: f.title.value.trim(), project_id: f.project.value, type: f.type.value, category: f.category.value || null, state: f.type.value === 'feature' ? 'queued' : 'open' }), 'Added.', { after: closeSheets }),
  async computer(f) {
    const name = f.label.value.trim()
    const { data, error } = await db.rpc('add_computer', { name })
    if (error) return say(`Not saved: ${because(error)}`)
    newToken = { name, token: data }
    await refresh()
  },
  async reader(f) {
    const name = f.label.value.trim()
    const { data, error } = await db.rpc('add_reader', { name, project: f.project.value, starts: f.starts.checked })
    if (error) return say(`Not saved: ${because(error)}`)
    newKey = { name, token: data }
    await refresh()
  },
  runner: f => change(db.rpc('add_runner', { name: f.label.value.trim(), url: f.url.value.trim(), token: f.token.value.trim() }).then(({ error }) => ({ error })), 'Added. Now switch on the projects.'),
  project(f) {
    const name = f.name.value.trim()
    const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
    if (!slug) return say('Use at least one letter or number in the name.')
    if (projects.some(p => p.id === slug)) return say('There is already a project with that name. If you removed it, restore it in Settings.')
    return change(db.from('projects').insert({ id: slug, name }), 'Added.', { after: () => { const more = addAfter; closeSheets(); if (more) setTimeout(() => openForm('item', slug)) } })
  },
}

document.addEventListener('toggle', e => { if (e.target.matches?.('.deferred')) showDeferred = e.target.open }, true)
document.addEventListener('submit', async e => {
  e.preventDefault()
  const f = e.target, buttons = f.querySelectorAll('button')
  buttons.forEach(b => { b.disabled = true })
  try {
    // "name", "title" and "type" are also form attributes, so read fields through elements.
    if (f.dataset.item) await answer(+f.dataset.item, e.submitter.value, false, e.submitter.dataset.option)
    else await FORMS[f.dataset.form](f.elements)
  } catch (err) { say(`That did not work: ${err.message}`) }
  finally { buttons.forEach(b => { b.disabled = false }) }
})
document.addEventListener('input', e => {
  if (e.target.id === 'work-search') { wanted = e.target.value; search() }
  const form = e.target.closest('#item-form')
  if (!form || !e.target.matches('textarea[name=comment]')) return
  drafts[form.dataset.item] = e.target.value
  if (form.querySelector('.choices')) form.querySelector('.dialog-actions').hidden = !e.target.value.trim()
  $('#item-error').hidden = true
})
document.addEventListener('pointerdown', () => { root.dataset.inputModality = 'pointer' }, true)
document.addEventListener('keydown', () => { root.dataset.inputModality = 'keyboard' }, true)
document.addEventListener('click', async e => {
  const link = e.target.closest('[data-section-link]')
  if (link && jump(link.dataset.sectionLink, !still())) return e.preventDefault()
  if (e.target.closest('a.search-result')) dismiss(utilityDialog, true)
  const b = e.target.closest('button')
  if (!b) return
  const { check, choose, discard, undo, revert, pause, open, form, retry, move, drop, unread, archive, restore, revoke, push, defer: away, back, take, consent: verdict } = b.dataset
  const setArchived = (id, archived) => db.from('projects').update({ archived }).eq('id', id).select('id')
  if (open) openItem(+open)
  else if ('search' in b.dataset) openSearch()
  else if ('help' in b.dataset) openHelp()
  else if ('hush' in b.dataset) notice.hidePopover()
  else if (b.dataset.scope) { scope = b.dataset.scope; search() }
  else if (b.dataset.found) { dismiss(utilityDialog, true); await reveal(items.find(i => i.id === +b.dataset.found)) }
  else if (b.dataset.only) { only = only === b.dataset.only ? null : b.dataset.only; await draw(); main.querySelector(`[data-only="${b.dataset.only}"]`)?.focus({ preventScroll: true }) }
  else if (away || back) {
    b.disabled = true
    try { await defer(+(away ?? back), away && (b.dataset.until ?? 'day')) }
    catch (err) { say(`That did not work: ${err.message}`) }
    finally { b.disabled = false }
  }
  else if (form && b.type === 'button' || form && !b.form) openForm(form, b.dataset.project)
  else if ('close' in b.dataset) dismiss(b.closest('dialog'))
  else if (check || choose || discard || undo) {
    if (choose) b.classList.add('is-picked')
    const i = items.find(x => x.id === +(check ?? choose ?? discard ?? undo))
    b.disabled = true
    try { await answer(i.id, undo ? 'reopen' : choose ? 'decided' : discard ? 'withdrawn' : 'done', !undo, b.dataset.option) }
    catch (err) { say(`That did not work: ${err.message}`) }
    finally { b.disabled = false }
  } else if ('copy' in b.dataset) {
    try { await navigator.clipboard.writeText(b.previousElementSibling.textContent); say('Copied.') } catch { say('Could not copy. Select the text instead.') }
  }
  else if ('modeToggle' in b.dataset) theme.set('mode', getComputedStyle(root).colorScheme === 'dark' ? 'light' : 'dark')
  else if (retry) await change(db.rpc('retry_start', { start: Number(retry) }).then(({ error }) => ({ error })), 'Trying again.')
  else if ('dismissRun' in b.dataset) await change(db.rpc('dismiss_start', { start: Number(b.dataset.dismissRun) }).then(({ error }) => ({ error })), 'Dismissed. The item still says what happened.')
  else if (move) await moveTo(Number(move), b.dataset.to, { quiet: 'quiet' in b.dataset })
  else if (take) await answer(Number(take), 'back')
  else if (revert) await change(db.rpc('undo_change', { change: Number(revert) }).then(({ error }) => ({ error })), 'Undone.')
  else if (pause) {
    const row = { kind: pause, target: b.dataset.target }, i = pause === 'item' && items.find(x => String(x.id) === row.target)
    if (i) {
      const s = lastStart(i), on = 'on' in b.dataset, again = pauses.find(x => x.kind === 'item' && x.target === row.target)?.run
      await change(on ? db.from('pauses').delete().match(row).select('kind') : db.from('pauses').insert(row).select('kind'), `${on ? 'Resumed' : 'Paused'}: ${words(i)}`, {
        detail: on ? again ? 'An agent starts on it again.' : 'Agents can change it again.' : s && running(s) ? 'Its agent stops, and starts again when you resume.' : s?.state === 'waiting' ? 'It starts when you resume.' : 'Mesa did not start this work. Its agent finds out the next time it uses Mesa.' })
    } else
    await ('on' in b.dataset ? change(db.from('pauses').delete().match(row).select('kind'), 'Resumed.') : change(db.from('pauses').insert(row).select('kind'), 'Paused.'))
  }
  else if (push) {
    b.disabled = true
    try { await (push === 'on' ? pushOn() : pushOff()); say(push === 'on' ? 'On. A first notification is on its way.' : 'Turned off on this device.') }
    catch (err) { say(err.name === 'NotAllowedError' ? 'Not turned on: this device did not allow it.' : `That did not work: ${err.message}`) }
    await draw()
  }
  else if (drop) await change(db.rpc('remove_runner', { runner: Number(drop) }).then(({ error }) => ({ error })), 'Removed.')
  else if (unread) await change(db.rpc('remove_reader', { reader: Number(unread) }).then(({ error }) => ({ error })), 'Removed. That page can no longer read Mesa.')
  else if (archive) { location.hash = 'projects'; await change(setArchived(archive, true), 'Removed. Restore it in Settings.') }
  else if (restore) await change(setArchived(restore, false), 'Restored.')
  else if (revoke) await change(db.auth.oauth.revokeGrant({ clientId: revoke }).then(r => ({ error: r.error })), 'Disconnected.')
  else if (verdict) {
    b.disabled = true
    const { error } = await db.auth.oauth[verdict + 'Authorization'](authorizationId())
    if (error) say(`That did not work: ${because(error)}`)
  } else if ('signout' in b.dataset) { await pushOff().catch(() => {}); navigator.clearAppBadge?.().catch(() => {}); await db.auth.signOut({ scope: 'local' }); projects = items = runners = starts = pauses = []; newToken = newKey = null; await draw() }
})
document.addEventListener('change', e => {
  const id = e.target.dataset.resumes
  if (id) change(db.from('projects').update({ resumes: e.target.checked }).eq('id', id).select('id'), 'Saved.')
  if (e.target.dataset.category) change(db.from('items').update({ category: e.target.value || null }).eq('id', e.target.dataset.category).select('id'), 'Saved.')
  if ('theme' in e.target.dataset) theme.set('mode', e.target.value)
  if ('movementChoice' in e.target.dataset) { theme.set('movement', e.target.value); motion.configure(theme) }
  if ('sounds' in e.target.dataset) { theme.set('sounds', e.target.checked); motion.configure(theme); if (e.target.checked) motion.sound('approve') }
})
document.addEventListener('keydown', e => {
  const key = keyCommand(e)
  if (!key || root.dataset.route === 'signin' || $('dialog[open]')) return
  if (key === 'search' || key === 'help') { e.preventDefault(); return key === 'search' ? openSearch() : openHelp() }
  const id = document.activeElement?.closest?.('[data-list-item]')?.dataset.listItem
  if (key === 'act') {
    const i = items.find(x => x.id === +id)
    if (!i) return
    e.preventDefault()
    return i.type === 'do' ? answer(i.id, 'done', true) : openItem(i.id)
  }
  const titles = [...document.querySelectorAll('.work-item .item-title [data-open]')].filter(el => el.getClientRects().length)
  if (!titles.length) return
  e.preventDefault()
  const at = titles.findIndex(el => el.dataset.open === id), to = titles[at < 0 ? 0 : Math.max(0, Math.min(titles.length - 1, at + (key === 'next' ? 1 : -1)))]
  to.focus({ preventScroll: true })
  to.scrollIntoView({ block: 'center' })
})
for (const d of [itemDialog, formDialog, utilityDialog]) {
  d.addEventListener('cancel', e => { e.preventDefault(); dismiss(d) })
  d.addEventListener('click', e => { if (e.target === d) dismiss(d) })
}

// Folding or unfolding the phone keeps the open item, what you typed and where you were.
viewport.subscribe(state => {
  motion.cancel()
  const form = $('#item-form'), focused = document.activeElement, typing = form?.contains(focused) && focused.matches('textarea')
  const at = typing && [focused.selectionStart, focused.selectionEnd], body = form?.querySelector('.dialog-body')
  const read = body?.scrollTop, scrolled = main.scrollTop || scrollY
  if (form) form.remove()
  if (itemDialog.open) { itemDialog.close(); document.body.style.overflow = '' }
  return async () => {
    await draw(form)
    if (form && !form.isConnected && !twoPages()) { itemDialog.replaceChildren(form); show(itemDialog) }
    if (body) body.scrollTop = read
    if (state.layout === 'regular') scrollTo(0, scrolled)
    else main.scrollTop = scrolled
    if (typing && focused.isConnected) { focused.focus({ preventScroll: true }); focused.setSelectionRange(...at) }
    moments.enter(state.layout === 'spread' && !panel.hidden ? panel : main, 'fold')
  }
})

// Follow a start until it is settled and show what came back, without redrawing under someone who is typing.
setInterval(() => {
  if (!document.hidden && !document.activeElement.matches('input, textarea, select') 
    && (route().name === 'activity' && navigator.onLine || starts.some(s => s.state === 'waiting' || s.state === 'sent') || items.some(i => i.deferred_until && !deferred(i) && new Date(i.deferred_until) > drawnAt))) refresh()
}, 15000)
addEventListener('hashchange', async e => {
  // On the open Duo the list of projects stays where it is while the right page changes.
  const inProjects = url => /#project/.test(url), stay = isSpread() && inProjects(e.oldURL) && inProjects(e.newURL)
  newToken = newKey = null
  detailMode = 'project'
  motion.cancel()
  for (const d of [itemDialog, formDialog, utilityDialog]) dismiss(d, true)
  await (location.hash.startsWith('#item/') ? refresh() : draw())
  if (!stay) main.scrollTop = 0
  panel.scrollTop = 0
  scrollTo(0, 0)
  if (itemDialog.open) return
  moments.enter(stay ? panel : main, 'route')
  if (route().view) moments.character('nod')
})
addEventListener('resize', refreshHills)
document.fonts.ready.then(refreshHills)
mesaHill.bind(document, id => openItem(+id))
moments.bindHill()
moments.bindGestures({ dismiss, complete: id => answer(+id, 'done', true), notice: text => say(text) })
navigator.serviceWorker?.addEventListener('message', e => { location.hash = e.data.path })
const typing = () => [...main.querySelectorAll('form[data-form] input')].some(x => x.value)
document.addEventListener('visibilitychange', () => { if (!document.hidden && !typing()) refresh() })
pullToRefresh({
  allowed: () => root.dataset.route !== 'signin' && !typing(),
  still,
  async refresh() {
    const known = new Set(items.map(i => i.id))
    if (!await refresh()) return ''
    const fresh = items.filter(i => i.state !== 'done' && !known.has(i.id)).length
    return fresh ? `${fresh} new` : 'Up to date'
  },
})
// The first look of the day: the mountain settles into place.
refresh().then(() => motion.daily($('.hero:not(.clear-landscape) .hill-home')))

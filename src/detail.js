// Pure presentation shared by the app and offline gallery. No data writes here.
import { esc, webURL, inline, address, parseText, renderBlocks, foldableEntries, runIn, prose, cleanHeading, foldMark } from './text.js'
import { icon } from './icons.js'
export const KIND = { do: 'To do', approve: 'To approve', decide: 'Decision', feature: 'Feature' }
export const STATE = { flight: 'In flight', queued: 'Queued', parked: 'Parked' }
export const OUTCOME = { done: 'Done', approved: 'Approved', 'sent back': 'Sent back', decided: 'Decided', withdrawn: 'Dropped' }
export const CATEGORY = { bug: 'Bug', new: 'New feature', improvement: 'Improvement', upkeep: 'Upkeep' }
export const inkIndex = index => Math.max(0, Number(index) || 0) % 7 + 1
export function dayWords(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return value || ''
  const date = new Date(value.slice(0, 10) + 'T12:00:00Z')
  return Number.isNaN(+date) ? value : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}
const safeLinks = links => (links || []).filter(l => webURL(l?.url))
const link = (url, label, cls = 'inline-link') => webURL(url) ? `<a class="${cls}"${cls === 'inline-link' ? ' data-inline-reference' : ''} href="${esc(url)}" title="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label || url)}</a>` : ''
const local = value => {
  try { return /^(localhost|.*\.(localhost|local)|0\.0\.0\.0|127\..*|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|\[.*\]|[^.]+)$/.test(new URL(value).hostname) } catch { return true }
}
// If the author supplied a heading it owns the group; never print a second label.
const section = (label, html, cls = '') => html ? `<section class="detail-section ${cls}" aria-label="${esc(label)}">${/^<h3\b/.test(html) ? '' : `<h3 class="group-label">${esc(label)}</h3>`}${html}</section>` : ''
const longTitle = title => String(title).length > 110 ? ' title-long' : String(title).length > 64 ? ' title-medium' : ''
const hasShot = c => !!(c.shot && (webURL(c.shot) || /^\.?\.?\//.test(c.shot)))

export function annotation(i, c) {
  const categories = c.categories || CATEGORY
  const notes = [
    `<div><dt>Logged by</dt><dd>${esc(c.author || i.logged_by || 'You')}</dd></div>`,
    i.due ? `<div${i.due < c.today ? ' class="urgent"' : ''}><dt>${i.due < c.today ? 'Overdue' : 'Due'}</dt><dd>${esc(dayWords(c.dueLabel || i.due))}</dd></div>` : '',
    i.blocks ? `<div class="fact-blocker"><dt>Holds up</dt><dd>${inline(i.blocks)}</dd></div>` : '',
    c.idleDays ? `<div><dt>Idle</dt><dd>${esc(c.idleDays)} days without an update</dd></div>` : '',
    c.deferred ? `<div><dt>Deferred</dt><dd>Back ${esc(dayWords(c.deferredLabel || i.deferred_until))}</dd></div>` : '',
  ].join('')
  const links = safeLinks(i.links).map(l => local(l.url) ? `<p>${esc(l.label || l.url)}: only opens on the computer that logged it.</p>` : !l.label || l.label === l.url ? address(l.url, { hostOnly: true }) : link(l.url, l.label, 'destination')).join('')
  return `<aside class="detail-facts" aria-label="Facts"><dl>${notes}</dl><label class="category-field"><span>Category</span><select data-category="${esc(i.id)}" aria-label="Category"><option value=""${!i.category ? ' selected' : ''}>None</option>${Object.entries(categories).map(([v, label]) => `<option value="${esc(v)}"${i.category === v ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label>${links ? `<nav class="fact-links" aria-label="Links">${links}</nav>` : ''}</aside>`
}
export function mergeNote(i, c) {
  if (!webURL(i.merge_url)) return ''
  const number = i.merge_url.match(/\/pull\/(\d+)\/?$/)?.[1], repo = new URL(i.merge_url).pathname.replace(/\/pull\/\d+\/?$/, '').replace(/^\//, '')
  return `<p class="merge-note">Approving merges ${link(i.merge_url, number ? `pull request ${number} in ${repo}` : 'the linked pull request')}${c.hasComputer ? '. Your computer does it after a minute, then puts it live if it is set up to.' : '. No computer has this project yet, so the merge would fail.'}</p>`
}
export function choices(i) {
  return `<div class="choices detail-choices" role="group" aria-label="Choose an answer">${(i.options || []).map(o => `<button class="choice" value="decided" data-option="${esc(o.label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path class="choice-tick" pathLength="1" d="m6 12 4 4 8-9"/></svg><span><strong>${esc(o.label)}</strong>${o.recommended ? '<em>Recommended</em>' : ''}${o.note ? `<small>${esc(o.note)}</small>` : ''}</span></button>`).join('')}</div>`
}
export function pickup(run, runCommands = false) {
  if (!run) return ''
  return section('Last run', `<p${run.state === 'failed' ? ' class="urgent"' : ''}>${inline(run.text || (run.state === 'failed' ? 'The run failed.' : 'The agent left a note.'))}</p>${run.note && !run.text?.includes(run.note) ? prose(run.note, { run: runCommands }) : ''}${run.error ? `<p class="urgent">${inline(run.error)}</p>` : ''}${link(run.session_url, 'Open the agent’s session', 'destination')}${run.state === 'failed' && run.id != null ? `<button type="button" class="text-link" data-retry="${esc(run.id)}">Try again</button>` : ''}`, 'run-note')
}
export function statePicture(state, paused = false, readOnly = false, why = 'Agents are paused. Work waits until you resume them.') {
  return `<div class="state-picture${paused ? ' is-paused' : ''}" role="group" aria-label="${readOnly ? 'Feature state' : 'Move feature'}"><div class="state-choices">${['queued', 'flight', 'parked'].map((s, n) => `<${readOnly ? 'div' : 'button'} class="state-choice"${readOnly ? '' : ` value="${s}" aria-pressed="${s === state}"`}${s === state ? ' aria-current="step"' : ''}><svg viewBox="0 0 64 32" aria-hidden="true">${n === 0 ? '<path d="M0 8h32M0 16h40M0 24h48"/>' : n === 1 ? '<path d="M0 16h52M39 5l13 11-13 11"/>' : '<path d="M1 6v20h44V6M17 10v12M29 10v12"/>'}</svg><span>${STATE[s]}</span></${readOnly ? 'div' : 'button'}>`).join('')}</div>${paused ? `<p>${why}</p>` : ''}</div>`
}
const expand = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/></svg>'
export function proof(i, c) {
  if (hasShot(c)) return `<figure class="detail-proof dialog-proof"><button type="button" class="proof-open" data-proof aria-label="View screenshot full screen" title="View full screen"><img src="${esc(c.shot)}" alt="Screenshot for: ${esc(i.title)}"></button><button type="button" class="proof-full" data-proof aria-label="View screenshot full screen">Full size${expand}</button></figure>`
  const preview = safeLinks(i.links).find(l => !local(l.url))
  if (preview) return `<figure class="detail-proof preview-proof"><a class="preview-tile" href="${esc(preview.url)}" target="_blank" rel="noopener noreferrer"><strong>${esc(preview.label || 'Review the work')}</strong><span class="preview-host">${esc(new URL(preview.url).host)}</span><span class="preview-action">Open preview</span>${icon('arrow')}</a></figure>`
  return `<figure class="detail-proof missing-proof">${icon('approve')}<figcaption><strong>No proof attached</strong><span>${i.state === 'done' ? 'No screenshot is available for this record.' : 'Ask for a screenshot or a preview before you approve.'}</span></figcaption>${i.state === 'done' ? '' : '<button type="button" class="text-link" data-request-proof>Ask for proof</button>'}</figure>`
}
function steps(i, run) {
  if (!i.steps?.length) return ''
  return section('Steps', `<p class="step-help">Tick as you work. Kept only on this device.</p><ol class="detail-steps">${i.steps.map((s, n) => `<li><span class="step-number detail-number" aria-hidden="true">${String(n + 1).padStart(2, '0')}</span><div class="step-copy">${prose(s, { flow: true, run })}</div><button type="button" class="step-check" role="checkbox" aria-checked="false" data-step="${n}" data-step-text="${esc(s)}" aria-label="Step ${n + 1} complete"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 2h20v20H2z"/><path class="step-tick" pathLength="1" d="m5 12 5 5L20 6"/></svg></button></li>`).join('')}</ol><p class="step-progress" role="status">0 of ${i.steps.length} steps checked</p>`, 'steps-section')
}
function response(i, c) {
  const draft = c.draft
  if (i.type === 'feature' || i.state === 'done') return ''
  const label = i.type === 'decide' ? 'Your decision' : i.type === 'do' ? c.startable ? 'Note, or what an agent should do' : 'Note, optional' : 'Add a comment'
  const field = `<label class="field comment-field" for="item-note"><span class="unseen" data-comment-label>${label}</span><textarea id="item-note" name="comment" rows="1" maxlength="4000" placeholder="${label}" aria-describedby="item-error">${esc(draft)}</textarea></label>`
  return i.type === 'decide' && i.options?.length ? `<details class="own-answer"${draft ? ' open' : ''}><summary><span>Or write your own answer</span>${foldMark}</summary><div class="fold-body">${field}</div></details>` : `<div class="detail-response">${field}</div>`
}
function actions(i, c) {
  if (i.state === 'done') return c.run?.note ? [] : [['reopen', 'Undo']]
  if (i.type === 'approve') return [['approved', i.merge_url ? 'Approve and merge' : 'Approve', true], ['sent back', 'Send back']]
  if (i.type === 'decide') return [['decided', 'Save decision', true]]
  if (i.type === 'do') return [['done', 'Mark done', true], ...(c.startable ? [['hand', 'Hand to an agent']] : [])]
  if (i.comment) return [...(c.taken ? [] : [['back', 'Take it back']]), ['done', 'Done']]
  return i.state === 'queued' && c.startable && !c.starting && !c.held ? [['start', 'Start now', true], ['done', 'Done']] : [['done', 'Done', true]]
}
function putAway(i, c) {
  if (i.state === 'done') return ''
  const defers = c.deferred ? `<span>Deferred until ${esc(dayWords(c.deferredLabel || i.deferred_until))}</span><button type="button" class="text-link" data-back="${esc(i.id)}">Bring it back</button>`
    : ['open', 'queued'].includes(i.state) ? `<button type="button" class="text-link" data-defer="${esc(i.id)}" aria-label="Defer until tomorrow: ${esc(i.title)}">Defer</button>` : ''
  return `<div class="detail-later">${defers ? `<div class="defer-actions">${defers}</div>` : ''}<button type="button" class="text-link drop-action" data-discard="${esc(i.id)}" aria-label="Drop: ${esc(i.title)}">Drop it</button></div>`
}
export function itemDetail(i, c = {}) {
  const runCommands = !!c.outpostUrl && i.state !== 'done'
  const done = i.state === 'done', handed = !done && i.type === 'feature' && !!i.comment, approval = !done && i.type === 'approve', blocks = parseText(i.detail), lead = blocks.filter(b => b.type === 'lead')
  const consequences = blocks.filter(b => b.type === 'consequence'), remainder = blocks.filter(b => !['lead', 'consequence', 'space'].includes(b.type))
  const folds = !done && i.type === 'approve' ? foldableEntries(blocks) : new Set(), firstList = remainder.findIndex(b => b.type === 'list')
  let changes = [], background = remainder
  if (i.type === 'approve' && firstList !== -1) {
    const begin = firstList > 0 && remainder[firstList - 1].type === 'heading' ? firstList - 1 : firstList
    let end = firstList + 1
    while (end < remainder.length && remainder[end].type === 'list') end++
    changes = remainder.slice(begin, end); background = [...remainder.slice(0, begin), ...remainder.slice(end)]
  }
  const count = folds.size, words = [...folds].reduce((n, e) => n + runIn(e.text).body.trim().split(/\s+/).length, 0), buttons = actions(i, c), title = esc(i.title)
  const consequenceText = approval ? renderBlocks(consequences) + mergeNote(i, c) : ''
  const consequenceHTML = consequenceText ? `<section class="detail-consequence" id="detail-consequence" aria-label="If you approve"><h3 class="group-label">If you approve</h3>${consequenceText}</section>` : ''
  const body = renderBlocks(background, { run: runCommands }), category = (c.categories || CATEGORY)[i.category]
  const outcome = done ? `<div class="detail-outcome">${icon(i.outcome === 'sent back' ? 'sendback' : 'done')}<strong>${OUTCOME[i.outcome] || 'Closed'}</strong><span>${esc(dayWords(c.resolvedLabel || i.resolved_at))}</span></div>` : ''
  const answer = i.comment ? `<blockquote class="detail-answer" aria-label="Your answer">${prose(i.comment, { run: runCommands })}</blockquote>` : done ? '<p class="answer-empty">You left no written answer.</p>' : ''
  const feature = i.type === 'feature' && !done ? statePicture(i.state, c.held || c.paused, handed, c.paused && !c.held ? 'You paused this. Resume it on the board of its project.' : undefined) + (i.state === 'queued' && !c.startable ? '<div class="start-note"><p>To start this here, add an agent for this project.</p><a class="destination" href="#settings">Settings</a></div>' : '') : ''
  const changesHeading = changes[0]?.type === 'heading' ? inline(cleanHeading(changes[0].text)) : 'What changes'
  const changesBody = changes[0]?.type === 'heading' ? changes.slice(1) : changes
  const changesHTML = changes.length ? `<section class="detail-changes" aria-label="What changes"><div class="changes-head"><h3 class="group-label">${changesHeading}</h3>${count ? `<button type="button" class="text-link" data-fold-all>Open all ${count} explanations</button>` : ''}</div>${count ? `<p class="fold-count" data-fold-count aria-live="polite">${count} explanations folded · ${words} words</p>` : ''}${renderBlocks(changesBody, { folds, run: runCommands })}</section>` : ''
  const workSteps = steps(i.type === 'do' && !i.steps?.length ? { ...i, steps: [i.title] } : i, runCommands)
  const original = done ? `<details class="original-request"><summary><span>Original request</span>${foldMark}</summary><div class="fold-body">${renderBlocks(blocks.map(b => b.type === 'lead' ? { ...b, type: 'paragraph' } : b))}${workSteps}${i.type === 'approve' ? proof(i, c) : ''}</div></details>` : ''
  const handover = handed ? `<section class="handover-request" aria-label="What you asked for"><h3 class="group-label">What you asked for</h3><blockquote class="detail-answer">${prose(i.comment, { run: runCommands })}</blockquote></section>` : ''
  const reading = `<div class="detail-reading">${handover}${feature}${original}
        ${!done && i.type === 'decide' ? section('What it depends on', body) + (i.options?.length ? choices(i) : '<div class="decision-empty"><svg class="decision-empty-mark" viewBox="0 0 64 40" aria-hidden="true"><path d="M4 10h16v16H4zM30 14h30M30 25h20"/></svg>No options have been proposed. Write the answer you want the agent to follow.</div>') : ''}
        ${done ? '' : workSteps + changesHTML}
        ${done || i.type === 'decide' ? '' : section(i.type === 'feature' ? 'What an agent will do' : 'Background', body)}
        ${!done && i.type !== 'approve' ? renderBlocks(consequences) : ''}${done || i.type === 'feature' ? pickup(c.run, runCommands) : ''}${!done && !handed ? answer : ''}${response(i, c)}<p id="item-error" class="error inline-error" role="alert" hidden></p>${putAway(i, c)}
      </div><div class="facts-end" data-facts-end>${annotation(i, c)}</div>`
  const content = approval ? `<div class="detail-review${consequenceHTML ? '' : ' without-consequence'}"><div class="proof-stage">${proof(i, c)}<div class="proof-facts-host" data-proof-facts></div></div><div class="approval-copy">${consequenceHTML}${reading}</div></div>` : reading
  return `<form id="item-form" class="detail-sheet${longTitle(i.title)}" data-item="${esc(i.id)}" data-at="${esc(i.updated_at)}" data-kind="${esc(i.type)}" data-done="${done}" data-has-image="${hasShot(c)}" data-ink="${inkIndex(c.projectIndex)}" data-orientation="landscape">
    <header class="dialog-head"><div class="detail-head-copy"><p class="detail-crumb">${esc(done ? OUTCOME[i.outcome] || 'Closed' : KIND[i.type])}<span aria-hidden="true"> / </span>${esc(c.project?.name || '')}<span data-crumb-category${category ? '' : ' hidden'}>${category ? ' · ' + esc(category) : ''}</span></p><p class="scrolled-title" aria-hidden="true">${title}</p></div><button type="button" class="close-button" data-close aria-label="Close">${icon('close')}</button></header>
    <div class="detail-scroll-frame"><div class="dialog-body"><div class="detail-hero">${outcome}<h2 id="dialog-title" tabindex="-1">${title}</h2>${done ? answer : renderBlocks(lead)}</div>
      <div class="detail-content">${content}</div></div><span class="scroll-fade fade-top" aria-hidden="true"></span><span class="scroll-fade fade-bottom" aria-hidden="true"></span></div>
    ${buttons.length ? `<footer class="dialog-actions"${i.options?.length && !done && !c.draft?.trim() ? ' hidden' : ''}><div class="action-buttons">${buttons.map(([value, label, primary]) => `<button class="button${primary ? '' : ' secondary'}" value="${esc(value)}"${value === 'approved' && consequenceHTML ? ' aria-describedby="detail-consequence"' : ''}>${esc(label)}</button>`).join('')}</div></footer>` : ''}</form>`
}
export function repositories(p) {
  const links = [...(p.repos || []).map(u => ({ url: u, label: u.split('/').filter(Boolean).pop() })), ...(p.source_url ? [{ url: p.source_url, label: 'Source of the status' }] : [])]
  return safeLinks(links).length ? `<nav class="detail-repositories" aria-label="Repositories and sources">${safeLinks(links).map(l => link(l.url, l.label, 'destination')).join('')}</nav>` : ''
}
export function projectHead(p, c = {}) {
  return `<header class="detail-project-head${longTitle(p.name)}" data-ink="${inkIndex(c.projectIndex)}"><div class="project-heading-copy"><p class="detail-crumb">Project ${String((c.projectIndex || 0) + 1).padStart(2, '0')} / Updated ${esc(dayWords(c.updatedLabel || p.updated_at))}</p><h1>${esc(p.name)}</h1><p class="project-standing">${inline(p.stand || 'No status yet. The next assistant to work on it can write one.')}</p>${repositories(p)}${c.held ? '<p class="project-paused">Agents paused</p>' : ''}</div></header>`
}

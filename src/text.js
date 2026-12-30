// A small reader for agent text. Source slices reconstruct the input exactly.
// Fence languages are syntax; URL labels abbreviate only their visible label.
import { refusedCommand, shellLanguage } from './run.js'
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
export function webURL(value) {
  try { const u = new URL(value); return /^https?:$/.test(u.protocol) ? u.href : null } catch { return null }
}
export const consequence = text => /^(?:approving\b|approval\b|saying yes\b|if you (?:approve|say yes|accept)\b|once (?:merged|approved|accepted)\b|on approval\b|after (?:approval|merging)\b|if approved\b|this approval\b|accepting\b)/i.test(text.trim().replace(/^\*\*/, ''))
const listLine = line => line.trimEnd().match(/^\s*(?:(\d+)[.)]|([-*+]))\s+(.+)$/)
const heading = line => /^\s*#{1,6}\s+/.test(line)
const fence = line => /^\s*```/.test(line)
const sectionName = text => /^(background|context|what changes|why|notes|details|dependencies|what happens next)$/i.test(text.replace(/\*\*|:$/g, '').trim())
export const cleanHeading = text => String(text).replace(/:(\*\*)?\s*$/, '$1')
export const foldMark = '<svg class="fold-mark" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/><path class="fold-vertical" d="M12 5v14"/></svg>'
export function runIn(text) {
  const match = text.match(/^((?:\*\*)?[^\n:]{1,90}:(?:\*\*)?)(\s+[^]*)$/)
  if (!match || match[1].trim().split(/\s+/).length > 8 || /[?`]/.test(match[1])) return null
  return { title: match[1], body: match[2] }
}
export function parseText(value, { lead = true } = {}) {
  const text = String(value ?? ''), lines = text.match(/[^\n]*\n|[^\n]+$/g) || [], blocks = []
  const shortHeading = n => lines[n]?.trim().length <= 90 && /:\s*$/.test(lines[n]) && lines[n].trim().split(/\s+/).length <= 8 && !/https?:/.test(lines[n])
  let n = 0
  while (n < lines.length) {
    const start = n, line = lines[n]
    if (!line.trim()) {
      while (n < lines.length && !lines[n].trim()) n++
      blocks.push({ type: 'space', source: lines.slice(start, n).join('') }); continue
    }
    if (fence(line)) {
      const sameLine = line.trimEnd().match(/^\s*```(.*?)```(.*)$/)
      if (sameLine) { n++; blocks.push({ type: 'command', language: '', text: sameLine[1], after: sameLine[2], source: line }); continue }
      n++
      while (n < lines.length && !fence(lines[n])) n++
      const closed = n < lines.length, after = closed ? lines[n].replace(/^\s*```/, '') : '', code = lines.slice(start + 1, n).join('')
      if (closed) n++
      const info = line.trim().slice(3), named = info.match(/^(.*?)\s*\bon (.+)$/)
      blocks.push({ type: 'command', language: named ? named[1].trim() : info, ...(named ? { computer: named[2].trim() } : {}), text: code, after, source: lines.slice(start, n).join('') }); continue
    }
    if (heading(line) || shortHeading(n)) { n++; blocks.push({ type: 'heading', text: line.replace(/^\s*#{1,6}\s+/, '').trimEnd(), source: line }); continue }
    if (listLine(line)) {
      const ordered = !!listLine(line)[1], entries = []
      while (n < lines.length && listLine(lines[n]) && !!listLine(lines[n])[1] === ordered) {
        const at = n, match = listLine(lines[n]); n++
        while (n < lines.length && lines[n].trim() && !listLine(lines[n]) && !heading(lines[n]) && !shortHeading(n) && !fence(lines[n]) && !consequence(lines[n])) n++
        const body = match[3] + (n > at + 1 ? '\n' + lines.slice(at + 1, n).join('') : '')
        entries.push({ text: body.trimEnd(), number: match[1] || '', source: lines.slice(at, n).join('') })
      }
      blocks.push({ type: 'list', ordered, entries, source: lines.slice(start, n).join('') }); continue
    }
    n++
    while (n < lines.length && lines[n].trim() && !listLine(lines[n]) && !heading(lines[n]) && !shortHeading(n) && !fence(lines[n]) && !consequence(lines[n])) n++
    const source = lines.slice(start, n).join('')
    blocks.push({ type: consequence(line) ? 'consequence' : 'paragraph', text: source.trimEnd(), source })
  }
  // A lead is a complete short sentence, never a manufactured cut at 160 chars.
  const first = blocks.findIndex(b => b.type !== 'space'), b = blocks[first]
  if (lead && b?.type === 'paragraph' && !runIn(b.text)) {
    const sentence = b.text.match(/^.*?[.!?](?=\s|$)/s)?.[0] || b.text
    if (sentence.length <= 160) {
      const end = b.text.length <= 160 ? b.text.length : sentence.length
      const part = b.source.slice(0, end), rest = b.source.slice(end)
      blocks.splice(first, 1, { type: 'lead', text: part, source: part }, ...(rest ? [{ type: rest.trim() ? 'paragraph' : 'space', text: rest.trimEnd(), source: rest }] : []))
    }
  }
  return blocks
}
export function command(text, { run = false, language, computer = '' } = {}) {
  const offered = run && shellLanguage(language), refusal = offered && refusedCommand(text)
  const copy = `<span class="code"><code>${esc(text)}</code><button type="button" data-copy aria-label="Copy command">Copy</button>${offered && !refusal ? `<button type="button" data-run data-computer="${esc(computer)}" aria-expanded="false">Run</button>` : ''}</span>`
  return offered ? `<div class="command-block">${copy}${refusal ? `<p class="run-refusal">${esc(refusal)}</p>` : ''}</div>` : copy
}
const elide = (text, max) => text.length > max ? text.slice(0, max - 1) + '…' : text
export function shortAddress(value) {
  const url = new URL(value), host = elide(url.host.replace(/^www\./, ''), 14)
  let last = url.pathname.split('/').filter(Boolean).at(-1) || ''
  try { last = decodeURIComponent(last) } catch { /* Leave an encoded path legible. */ }
  return host + (last ? '/…/' + elide(last, 10) : '')
}
export function address(value, { hostOnly = false, inSentence = false, suffix = '' } = {}) {
  const url = webURL(value.startsWith('www.') ? 'https://' + value : value)
  if (!url) return esc(value)
  return `<span class="address"><a class="inline-link short-address"${inSentence ? ' data-inline-reference' : ''} href="${esc(url)}" title="${esc(value)}" aria-label="${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(hostOnly ? elide(new URL(url).host, 14) : shortAddress(url))}</a>${suffix ? `<span class="address-punctuation">${esc(suffix)}</span>` : ''}<button type="button" class="address-copy" data-copy-url="${esc(url)}" title="Copy full address" aria-label="Copy full address: ${esc(value)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 8V3h13v13h-5M3 8h13v13H3z"/></svg></button></span>`
}
export function inline(value, { inSentence: enclosingSentence = false } = {}) {
  const text = String(value ?? ''), token = /(`[^`\n]+`|\*\*[^]*?\*\*|https?:\/\/[^\s<>"'`*]+|\bwww\.[^\s<>"'`*]+)/g
  const inSentence = enclosingSentence || /[\p{L}\p{N}]/u.test(text.replace(/https?:\/\/[^\s<>"'`*]+|\bwww\.[^\s<>"'`*]+/g, ''))
  let html = '', last = 0
  for (const match of text.matchAll(token)) {
    html += esc(text.slice(last, match.index)); last = match.index + match[0].length
    const part = match[0]
    if (part.startsWith('`')) html += /\s/.test(part.slice(1, -1)) ? command(part.slice(1, -1)) : `<code>${esc(part.slice(1, -1))}</code>`
    else if (part.startsWith('**')) html += `<strong>${inline(part.slice(2, -2), { inSentence })}</strong>`
    else { const clean = part.replace(/[.,;:!?)}\]]+$/, ''); html += address(clean, { suffix: part.slice(clean.length), inSentence }) }
  }
  return html + esc(text.slice(last))
}
const textWithTitle = (text, entry = false) => {
  const title = runIn(text)
  return title ? entry ? `<strong class="entry-title">${inline(cleanHeading(title.title))}</strong><div class="entry-explanation">${inline(title.body.trimStart())}</div>` : `<strong class="run-in">${inline(title.title)}</strong>${inline(title.body)}` : inline(text)
}
export function foldableEntries(blocks) {
  if (blocks.reduce((n, b) => n + b.source.length, 0) < 1200) return new Set()
  const entries = blocks.filter(b => b.type === 'list').flatMap(b => b.entries)
  if (entries.length < 3) return new Set()
  return new Set(entries.filter(e => { const parts = runIn(e.text); return parts && parts.body.length >= 140 && !/[`?]/.test(e.text) && !consequence(e.text) }))
}
export function renderBlocks(blocks, { folds = new Set(), flow = false, run = false } = {}) {
  return blocks.map(b => {
    if (b.type === 'space') return ''
    if (b.type === 'command') return command(b.text, { run, language: b.language, computer: b.computer }) + (b.after?.trim() ? `<p class="text-paragraph">${inline(b.after)}</p>` : '')
    if (b.type === 'heading') return flow ? `<p class="text-paragraph"><strong class="run-in">${inline(b.text)}</strong></p>` : `<h3 class="text-heading">${inline(cleanHeading(b.text))}</h3>`
    if (b.type === 'list') return `<${b.ordered ? 'ol' : 'ul'} class="text-entries">${b.entries.map(e => {
      const parts = runIn(e.text), fold = folds.has(e)
      return `<li${b.ordered ? ` value="${esc(e.number)}"` : ''}><span class="entry-number detail-number" aria-hidden="true">${esc(b.ordered ? e.number.padStart(2, '0') : '—')}</span><div>${fold ? `<details class="entry-fold"><summary><span>${inline(cleanHeading(parts.title))}</span>${foldMark}</summary><div class="fold-body"><div class="entry-explanation">${inline(parts.body.trimStart())}</div></div></details>` : textWithTitle(e.text, !flow)}</div></li>`
    }).join('')}</${b.ordered ? 'ol' : 'ul'}>`
    const parts = runIn(b.text)
    if (!flow && parts && sectionName(parts.title)) return `<h3 class="text-heading">${inline(cleanHeading(parts.title))}</h3><p class="text-paragraph section-explanation">${inline(parts.body.trimStart())}</p>`
    return `<p class="text-${b.type}">${textWithTitle(b.text)}</p>`
  }).join('')
}
export const prose = (text, options) => renderBlocks(parseText(text, { lead: false }), options)

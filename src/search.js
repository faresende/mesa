// Finding work in what is already loaded, and the keys that stand for a button.
const plain = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export const SCOPES = { open: 'Open', projects: 'Projects', closed: 'Closed', agents: 'Agents' }
const inScope = {
  open: i => i.type !== 'feature' && i.state !== 'done',
  closed: i => i.state === 'done',
  agents: i => i.type === 'feature' && i.state !== 'done',
}

// Every word has to be there. Accents and capitals do not matter.
export function find({ items, projects, words = () => [] }, query, scope) {
  const terms = plain(query).split(/\s+/).filter(Boolean)
  const has = values => { const text = plain(values.join(' ')); return terms.every(t => text.includes(t)) }
  if (scope === 'projects') return projects.filter(p => has([p.name, p.stand]))
  const names = Object.fromEntries(projects.map(p => [p.id, p.name]))
  return items.filter(i => i.project_id in names && inScope[scope](i) && has([i.title, i.detail, i.blocks, i.comment, names[i.project_id], ...words(i)]))
}

const KEYS = { j: 'next', k: 'previous', d: 'act', '/': 'search', '?': 'help' }
export function command(e) {
  if (e.defaultPrevented || e.repeat || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return null
  return e.target?.closest?.('input, textarea, select, [contenteditable]') ? null : KEYS[e.key] ?? null
}

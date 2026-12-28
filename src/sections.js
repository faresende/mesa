// Which section is on screen, for the second line under the menu, and jumping to one.
import { viewport } from './viewport.js'

const ids = { do: 'to-do', approve: 'to-approve', decide: 'decisions', queued: 'queued', projects: 'projects' }
const all = s => [...document.querySelectorAll(s)]
const main = document.getElementById('main')
const duo = () => viewport.state.layout !== 'regular'
const pane = el => duo() ? el?.closest('#duo-detail') || main : null
let scheduled = false

function update() {
  scheduled = false
  const header = document.querySelector('.header-inner')
  if (!header) return
  const edge = header.getBoundingClientRect().bottom
  const line = document.querySelector('.header-sections')
  for (const summary of all('.summary')) {
    const port = pane(summary)
    const stuck = !!port && port.scrollTop > 0 && summary.getBoundingClientRect().top <= port.getBoundingClientRect().top + .5
    summary.dataset.stuck = String(stuck)
    const area = port ?? main
    const from = Math.max(edge, summary.getBoundingClientRect().bottom) + 17
    let current
    for (const s of area.querySelectorAll('[data-work-section]')) if (s.getBoundingClientRect().top <= from) current = s.dataset.workSection
    summary.querySelectorAll('[data-filter]').forEach(a => { a.dataset.current = String(stuck && a.dataset.filter === current) })
  }
  if (!line) return
  const summary = main.querySelector('.summary')
  line.hidden = duo() || !!summary && summary.getBoundingClientRect().bottom > edge
  const list = [...main.querySelectorAll('[data-work-section]')]
  let current = list[0]?.dataset.workSection
  for (const s of list) if (s.getBoundingClientRect().top <= edge + 61) current = s.dataset.workSection
  if (list.length && scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 1) current = list.at(-1).dataset.workSection
  all('[data-section-link]').forEach(a => a.dataset.sectionLink === current ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current'))
}

export function refreshSections() {
  if (!scheduled) { scheduled = true; requestAnimationFrame(update) }
}

// False when that section is not on this page.
export function jump(kind, smooth) {
  const target = document.getElementById(ids[kind])
  if (!target) return false
  const offset = document.querySelector('.header-inner').getBoundingClientRect().bottom + 60
  scrollTo({ top: target.getBoundingClientRect().top + scrollY - offset, behavior: smooth ? 'smooth' : 'instant' })
  return true
}

document.addEventListener('scroll', refreshSections, { capture: true, passive: true })
addEventListener('resize', refreshSections)
document.fonts.ready.then(refreshSections)

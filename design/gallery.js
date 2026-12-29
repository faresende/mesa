import { itemDetail, projectHead } from '../src/detail.js'
import { esc } from '../src/text.js'
import { installDetailUI } from '../src/detail-ui.js'
import { fixtures } from './fixtures.js'
const query = new URLSearchParams(location.search), root = document.documentElement
root.dataset.mode = query.get('mode') === 'dark' ? 'dark' : 'light'
root.dataset.reduceMotion = String(query.get('still') === '1')
root.dataset.detailSlow = String(query.get('slow') === '1')
const name = query.get('item'), fixture = fixtures[name], mount = document.querySelector('#gallery')
const duo = query.get('duo')
if (duo === 'open' || duo === 'closed') {
  const layout = innerWidth === 669 ? 'turned' : duo === 'open' ? 'spread' : 'closed'
  const rail = layout === 'turned' || innerWidth <= 382 ? 0 : 84
  root.dataset.compact = 'true'; root.dataset.duoLayout = layout; root.dataset.duoNav = rail ? 'rail' : 'bottom'
  root.style.setProperty('--duo-rail', rail + 'px'); root.style.setProperty('--duo-fold', Math.floor(innerWidth / 2) + 'px')
  root.style.setProperty('--duo-clock', layout === 'spread' ? '224px' : '256px')
  root.style.setProperty('--safe-bottom', '0px')
}
root.dataset.gallery = fixture ? 'detail' : 'index'
function indexLink(id) { return `?item=${encodeURIComponent(id)}&mode=${root.dataset.mode}${duo ? '&duo=' + duo : ''}${query.get('slow') === '1' ? '&slow=1' : ''}${query.get('still') === '1' ? '&still=1' : ''}` }
const index = () => `<div class="gallery-index"><h1>Detail pages</h1><p>Invented review material. Every page uses the app’s renderer.</p><nav aria-label="Gallery modes"><a href="?mode=light">Light</a><a href="?mode=dark">Dark</a></nav><ol>${Object.entries(fixtures).map(([id, f]) => `<li><a href="${indexLink(id)}">${esc(f.label)}</a></li>`).join('')}</ol></div>`
if (!fixture) mount.innerHTML = index()
else if (fixture.project) {
  mount.className = 'gallery-project'
  const counts = fixture.context.counts
  mount.innerHTML = `${projectHead(fixture.project, fixture.context)}<nav class="summary detail-project-figures" data-ink="2" aria-label="Project figures">${[['approve', 'To approve', 2], ['do', 'To do', 3], ['decide', 'Decisions', 1], ['queued', 'Queued', counts.queued]].map(([type, label, n]) => `<a class="summary-choice" href="${indexLink(type === 'queued' ? 'feature-queued' : type === 'approve' ? 'approval-long' : type === 'do' ? 'do-six' : 'decision-four')}"><span class="summary-number"><b>${name === 'project-empty' ? 0 : n}</b></span><span>${label}</span></a>`).join('')}</nav><p class="gallery-project-note">${name === 'project-empty' ? 'Nothing needs you here.' : 'Open a figure to inspect an example item.'}</p><a class="destination" href="?">All gallery states</a>`
} else {
  const c = { ...fixture.context }
  if (c.shot) c.shot = new URL(`../assets/${c.shot}.svg`, import.meta.url).href
  const html = itemDetail(fixture.item, c)
  if (root.dataset.duoLayout === 'spread') {
    const panel = document.querySelector('#duo-detail'); panel.hidden = false; panel.innerHTML = html
    mount.innerHTML = `<div class="gallery-spread-note"><a href="?">Detail gallery</a><p>${esc(fixture.label)}</p><p>The right page is the shared renderer. The centre fold and status strip stay clear.</p></div>`
  } else {
    const dialog = document.querySelector('#item-dialog'); dialog.innerHTML = html; dialog.showModal()
  }
  document.querySelector('#dialog-title').focus({ preventScroll: true })
}
installDetailUI()
const notify = message => { const status = document.querySelector('#gallery-status'); status.textContent = message; status.hidden = false }
document.addEventListener('submit', e => {
  e.preventDefault()
  const message = `Gallery only: ${e.submitter.textContent.trim()}${e.submitter.dataset.option ? ' — ' + e.submitter.dataset.option : ''}. Nothing was sent.`
  const error = e.target.querySelector('#item-error'); error.hidden = false; error.textContent = message
  notify(message)
})
document.addEventListener('input', e => {
  if (!e.target.matches('textarea[name=comment]')) return
  const form = e.target.closest('form'), footer = form.querySelector('.dialog-actions')
  if (form.querySelector('.choices')) footer.hidden = !e.target.value.trim()
  form.querySelector('#item-error').hidden = true
})
document.addEventListener('click', async e => {
  const b = e.target.closest('button')
  if (!b) return
  if ('close' in b.dataset) location.href = '?'
  if ('copy' in b.dataset) {
    try { await navigator.clipboard.writeText(b.previousElementSibling.textContent); b.textContent = 'Copied' }
    catch { b.textContent = 'Select'; notify('Select the command text to copy it.') }
  }
  if (['defer', 'back', 'discard', 'retry'].some(k => k in b.dataset)) notify('Gallery only: this action changes nothing.')
})
window.galleryReady = true

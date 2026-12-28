import { esc } from './text.js'

// Presentation only: existing app listeners own saves, categories, starts and merges.
export function installDetailUI(doc = document, { still = () => doc.documentElement.dataset.reduceMotion === 'true' || matchMedia('(prefers-reduced-motion: reduce)').matches } = {}) {
  const hydrated = new WeakSet(), forms = new Set(), foldsMoving = new WeakMap()
  const duration = ms => still() ? 0 : ms * (doc.documentElement.dataset.detailSlow === 'true' ? 6 : 1)
  const stateKey = form => `mesa:steps:${form.dataset.item}`
  const setData = (el, key, value) => { if (el.dataset[key] !== String(value)) el.dataset[key] = value }
  function progress(form, persist = false) {
    const buttons = [...form.querySelectorAll('[data-step]')], checked = buttons.filter(b => b.getAttribute('aria-checked') === 'true')
    const label = form.querySelector('.step-progress')
    if (label) label.textContent = `${checked.length} of ${buttons.length} steps checked`
    if (persist) {
      try { localStorage.setItem(stateKey(form), JSON.stringify(checked.map(b => b.dataset.stepText))) }
      catch { if (label) label.textContent += ' · Checks last for this visit; device storage is unavailable.' }
    }
  }
  const isOpen = d => d.dataset.foldTarget ? d.dataset.foldTarget === 'true' : d.open
  function foldCount(form) {
    if (!form) return
    const folds = [...form.querySelectorAll('.entry-fold')], closed = folds.filter(d => !isOpen(d))
    const label = form.querySelector('[data-fold-count]'), button = form.querySelector('[data-fold-all]')
    if (label) {
      const words = closed.reduce((n, d) => n + d.querySelector('.entry-explanation').textContent.trim().split(/\s+/).length, 0)
      label.textContent = closed.length ? `${closed.length} explanations folded · ${words} words` : 'All explanations are open'
    }
    if (button) button.textContent = closed.length ? `Open all ${folds.length} explanations` : `Fold all ${folds.length} explanations`
  }
  function edges(form) {
    const body = form.querySelector('.dialog-body'), title = form.querySelector('#dialog-title'), hero = form.querySelector('.detail-hero')
    const box = body.getBoundingClientRect(), end = hero.getBoundingClientRect().bottom
    form.classList.toggle('has-scrolled-title', title.getBoundingClientRect().bottom <= box.top + 2)
    setData(form, 'scrollTop', body.scrollTop > 1)
    setData(form, 'scrollBottom', body.scrollHeight - body.clientHeight - body.scrollTop > 1)
    form.style.setProperty('--fade-top', end > box.top ? 'var(--project-field)' : 'var(--bg)')
    form.style.setProperty('--fade-bottom', end > box.bottom ? 'var(--project-field)' : 'var(--bg)')
  }
  let frame = 0
  const refresh = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; forms.forEach(form => form.isConnected && edges(form)) }) }
  const resize = new ResizeObserver(entries => {
    for (const entry of entries) if (entry.target.matches('.dialog-body')) { placeFacts(entry.target.closest('#item-form')); const note = entry.target.querySelector('textarea'); if (note?.value) grow(note) }
    refresh()
  })
  function grow(note) {
    note.style.height = '44px'
    const wanted = Math.max(44, note.scrollHeight), limit = innerHeight * .4
    note.style.height = Math.min(wanted, limit) + 'px'
    note.style.overflowY = wanted > limit ? 'auto' : 'hidden'
    refresh()
  }
  function fold(details, open) {
    const start = details.getBoundingClientRect().height
    foldsMoving.get(details)?.cancel()
    details.open = true
    const style = getComputedStyle(details)
    const end = open ? details.getBoundingClientRect().height : details.querySelector('summary').getBoundingClientRect().height + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)
    setData(details, 'foldTarget', open)
    const finish = () => { details.open = open; delete details.dataset.foldTarget; details.style.overflow = ''; foldCount(details.closest('#item-form')); refresh() }
    if (!duration(240)) { finish(); return }
    details.style.overflow = 'hidden'
    const animation = details.animate([{ height: start + 'px' }, { height: end + 'px' }], { duration: duration(240), easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' })
    foldsMoving.set(details, animation)
    foldCount(details.closest('#item-form'))
    animation.finished.then(() => {
      if (foldsMoving.get(details) !== animation) return
      finish(); animation.cancel(); foldsMoving.delete(details)
    }).catch(() => {})
  }
  function placeFacts(form) {
    const facts = form.querySelector('.detail-facts')
    const beside = form.dataset.orientation === 'portrait' && (innerWidth <= 900 || !!doc.documentElement.dataset.duoLayout)
    const host = beside && form.querySelector('[data-proof-facts]') || form.querySelector('[data-facts-end]')
    if (facts.parentElement !== host) {
      const focus = facts.contains(doc.activeElement) ? doc.activeElement : null
      host.append(facts); focus?.focus({ preventScroll: true })
    }
  }
  function hydrate() {
    for (const form of forms) if (!form.isConnected) { resize.unobserve(form.querySelector('.dialog-body')); resize.unobserve(form.querySelector('.detail-content')); resize.unobserve(form.querySelector('.detail-hero')); forms.delete(form) }
    doc.querySelectorAll('#item-form').forEach(form => {
      if (!forms.has(form)) {
        forms.add(form)
        resize.observe(form.querySelector('.dialog-body')); resize.observe(form.querySelector('.detail-content')); resize.observe(form.querySelector('.detail-hero'))
      }
      if (hydrated.has(form)) return
      hydrated.add(form)
      let saved = []
      try { const data = JSON.parse(localStorage.getItem(stateKey(form)) || '[]'); if (Array.isArray(data)) saved = data } catch { /* Device storage may be unavailable. */ }
      form.querySelectorAll('[data-step]').forEach(b => b.setAttribute('aria-checked', String(saved.includes(b.dataset.stepText))))
      progress(form); foldCount(form)
      const body = form.querySelector('.dialog-body')
      body.addEventListener('scroll', refresh, { passive: true })
      const note = form.querySelector('[name=comment]'); if (note?.value) grow(note)
      const image = form.querySelector('[data-proof] img')
      if (image) {
        const orient = () => {
          if (!image.naturalWidth) return
          const portrait = image.naturalHeight > image.naturalWidth
          setData(form, 'orientation', portrait ? 'portrait' : 'landscape')
          placeFacts(form)
          refresh()
        }
        image.addEventListener('load', orient); if (image.complete) orient()
        image.addEventListener('error', () => { image.alt = 'Screenshot could not load. Open to retry.' })
      }
    })
    refresh()
  }
  let viewer, opener, moving = false
  const motion = (from, to) => [
    { transform: `translate(${from.left - to.left}px,${from.top - to.top}px) scale(${from.width / Math.max(1, to.width)},${from.height / Math.max(1, to.height)})`, opacity: .8 },
    { transform: 'none', opacity: 1 },
  ]
  async function closeProof() {
    if (!viewer || moving) return
    moving = true
    const image = viewer.querySelector('img'), origin = opener?.closest('.detail-proof')?.querySelector('img')
    if (duration(180) && origin?.isConnected && !viewer.classList.contains('is-zoomed')) {
      image.getAnimations().forEach(a => a.cancel())
      await image.animate(motion(origin.getBoundingClientRect(), image.getBoundingClientRect()).reverse(), { duration: duration(180), easing: 'cubic-bezier(.2,.8,.2,1)' }).finished.catch(() => {})
    }
    viewer.close(); viewer.remove(); viewer = null; moving = false
    if (opener?.isConnected) opener.focus({ preventScroll: true })
  }
  function openProof(button) {
    if (viewer) return
    opener = button
    const original = button.closest('.detail-proof').querySelector('img'), from = original.getBoundingClientRect()
    viewer = doc.createElement('dialog'); viewer.id = 'detail-lightbox'; viewer.dataset.ink = button.closest('#item-form').dataset.ink; viewer.setAttribute('aria-label', 'Screenshot viewer')
    viewer.innerHTML = `<header><p>Screenshot</p><div><button type="button" data-proof-zoom aria-pressed="false">Actual size</button><button type="button" data-proof-close aria-label="Close screenshot">Close</button></div></header><div class="proof-scroll"><img src="${esc(original.src)}" alt="${esc(original.alt)}"></div><p class="proof-instruction">Pinch to zoom, or choose Actual size and scroll.</p>`
    doc.body.append(viewer); viewer.showModal()
    viewer.addEventListener('cancel', e => { e.preventDefault(); closeProof() })
    viewer.addEventListener('click', e => { if (e.target === viewer) closeProof() })
    const image = viewer.querySelector('img')
    const animate = () => { if (image.isConnected && duration(240)) image.animate(motion(from, image.getBoundingClientRect()), { duration: duration(240), easing: 'cubic-bezier(.2,.8,.2,1)' }) }
    if (image.complete) animate(); else image.addEventListener('load', animate, { once: true })
    viewer.querySelector('[data-proof-close]').focus({ preventScroll: true })
  }
  function focusComment(form, { askProof = false, action = 'sent back' } = {}) {
    const note = form.querySelector('[name=comment]'), own = note?.closest('details')
    if (!note) return
    if (own) own.open = true
    if (action !== 'hand') {
      note.placeholder = 'What should change?'
      form.querySelector('[data-comment-label]').textContent = 'What should change?'
    }
    if (askProof && !note.value.trim()) {
      note.value = 'Please attach a screenshot or a preview so I can review the work.'
      note.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const message = form.querySelector('#item-error')
    message.textContent = action === 'hand' ? 'Say what the agent should do first.' : askProof ? 'Edit the comment if needed, then choose Send back.' : 'Add a comment, then choose Send back.'
    message.hidden = false; message.dataset.prompt = 'true'
    grow(note); note.scrollIntoView({ block: 'center', behavior: 'instant' }); note.focus({ preventScroll: true })
  }
  function click(e) {
    const summary = e.target.closest?.('#item-form details > summary')
    if (summary && !e.target.closest('a,button')) { e.preventDefault(); fold(summary.parentElement, !isOpen(summary.parentElement)); return }
    const target = e.target.closest?.('button,a'), form = target?.closest('#item-form')
    if (!target) return
    if (target.hasAttribute('data-proof-close')) { e.preventDefault(); closeProof(); return }
    if (target.hasAttribute('data-proof-zoom')) {
      const zoomed = viewer.classList.toggle('is-zoomed'); target.setAttribute('aria-pressed', String(zoomed)); target.textContent = zoomed ? 'Fit to screen' : 'Actual size'; return
    }
    if (!form) return
    if (target.hasAttribute('data-proof')) { e.preventDefault(); openProof(target) }
    if (target.hasAttribute('data-step')) { target.setAttribute('aria-checked', String(target.getAttribute('aria-checked') !== 'true')); progress(form, true) }
    if (target.hasAttribute('data-fold-all')) {
      const folds = [...form.querySelectorAll('.entry-fold')], open = folds.some(d => !isOpen(d))
      folds.forEach(d => fold(d, open)); foldCount(form)
    }
    if (target.hasAttribute('data-request-proof') || ['sent back', 'hand'].includes(target.value) && !form.querySelector('[name=comment]')?.value.trim()) { e.preventDefault(); focusComment(form, { askProof: target.hasAttribute('data-request-proof'), action: target.value }) }
    if (target.matches('.state-choice[aria-pressed=true]')) e.preventDefault()
    if (target.hasAttribute('data-option')) { form.querySelectorAll('.is-picked').forEach(b => b.classList.remove('is-picked')); target.classList.add('is-picked') }
    if (target.hasAttribute('data-copy-url')) {
      e.preventDefault()
      Promise.resolve().then(() => navigator.clipboard.writeText(target.dataset.copyUrl)).then(() => {
        target.title = 'Full address copied'; target.setAttribute('aria-label', 'Full address copied')
        let status = form.querySelector('[data-copy-status]')
        if (!status) { status = doc.createElement('span'); status.className = 'unseen'; status.dataset.copyStatus = ''; status.setAttribute('role', 'status'); form.append(status) }
        status.textContent = 'Full address copied'
      }).catch(() => { target.title = 'Copy the full address from the link'; target.setAttribute('aria-label', target.title) })
    }
  }
  const submit = e => {
    if (!e.target.matches('#item-form') || !['sent back', 'hand'].includes(e.submitter?.value) || e.target.querySelector('[name=comment]')?.value.trim()) return
    e.preventDefault(); e.stopImmediatePropagation(); focusComment(e.target, { action: e.submitter.value })
  }
  const input = e => { if (e.target.matches?.('#item-form textarea')) grow(e.target) }
  const change = e => {
    if (!e.target.matches?.('#item-form [data-category]')) return
    const crumb = e.target.closest('form').querySelector('[data-crumb-category]')
    crumb.hidden = !e.target.value; crumb.textContent = e.target.value ? ' · ' + e.target.selectedOptions[0].textContent : ''
  }
  const toggle = e => { if (e.target.matches?.('#item-form details')) { foldCount(e.target.closest('#item-form')); const note = e.target.querySelector('textarea'); if (e.target.open && note) grow(note); refresh() } }
  doc.addEventListener('click', click, true); doc.addEventListener('submit', submit, true); doc.addEventListener('input', input); doc.addEventListener('change', change); doc.addEventListener('toggle', toggle, true)
  const observer = new MutationObserver(hydrate)
  observer.observe(doc.body, { childList: true, subtree: true }); hydrate()
  return () => { observer.disconnect(); resize.disconnect(); cancelAnimationFrame(frame); doc.removeEventListener('click', click, true); doc.removeEventListener('submit', submit, true); doc.removeEventListener('input', input); doc.removeEventListener('change', change); doc.removeEventListener('toggle', toggle, true); forms.forEach(f => f.querySelector('.dialog-body').removeEventListener('scroll', refresh)); viewer?.remove() }
}

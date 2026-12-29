// Moving a feature between the columns of the board: drag it, or press its handle and pick a column.
// With a finger the handle is what drags, so the page still scrolls. Where the columns are stacked,
// they come to the bottom of the screen while you drag.
import { icon } from './icons.js'

export const COLUMNS = [['parked', 'Parked', 'parked'], ['queued', 'Queued', 'queued'], ['flight', 'In flight', 'inFlight']]
const SLOP = 6, EDGE = 72

export function board({ move, clear }) {
  const root = document.documentElement
  const tray = document.createElement('div')
  tray.className = 'move-tray'
  tray.hidden = true
  document.body.append(tray)
  let press = null, drag = null, picked = null, idle = []

  function show(card, menu) {
    // A message would lie on top of the columns.
    clear()
    const now = card.closest('[data-column]').dataset.column
    tray.innerHTML = `<p id="move-title">${menu ? 'Move to' : 'Drop it on'}</p><div>${COLUMNS.map(([id, name, mark]) =>
      `<button type="button" class="move-choice" data-column="${id}"${id === now ? menu ? ' disabled' : ' data-now' : ''}>${icon(mark)}<span>${name}</span></button>`).join('')}</div>${menu ? `<button type="button" class="close-button" aria-label="Close">${icon('close')}</button>` : ''}`
    for (const [name, value] of menu ? [['role', 'dialog'], ['aria-labelledby', 'move-title']] : [['aria-hidden', 'true']]) tray.setAttribute(name, value)
    tray.hidden = false
  }
  function hide() {
    const id = picked
    tray.hidden = true
    for (const name of ['role', 'aria-labelledby', 'aria-hidden']) tray.removeAttribute(name)
    picked = null
    return id
  }
  const grip = id => document.querySelector(`[data-grip="${id}"]`)
  const close = () => { const id = hide(); if (id) grip(id)?.focus({ preventScroll: true }) }

  function lift(e) {
    const { card } = press, box = card.getBoundingClientRect(), columns = [...card.closest('.board').querySelectorAll('.board-column')]
    if (picked) hide()
    clear()
    const ghost = card.cloneNode(true)
    ghost.classList.add('board-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.inert = true
    document.body.append(ghost)
    drag = { ...press, ghost, dx: press.x - box.left, dy: press.y - box.top, from: card.closest('[data-column]').dataset.column, over: null,
      stacked: columns[0].getBoundingClientRect().left === columns[1].getBoundingClientRect().left, port: card.closest('#duo-detail, #main') }
    ghost.style.width = (drag.stacked ? Math.min(box.width, 260) : box.width) + 'px'
    // Above your finger, so you see the column you drop it on.
    if (drag.stacked) Object.assign(drag, { dx: Math.min(drag.dx, 130), dy: ghost.offsetHeight + 28 })
    card.classList.add('is-lifted')
    root.dataset.dragging = ''
    if (drag.stacked) show(card, false)
    follow(e)
    scroll()
  }
  function follow(e) {
    Object.assign(drag, { px: e.clientX, py: e.clientY })
    drag.ghost.style.transform = `translate(${Math.max(8, Math.min(e.clientX - drag.dx, innerWidth - drag.ghost.offsetWidth - 8))}px,${e.clientY - drag.dy}px)`
    aim()
  }
  function aim() {
    const hit = document.elementFromPoint(drag.px, drag.py)?.closest('.move-choice, .board-column')
    const over = hit && hit.dataset.column !== drag.from ? hit : null
    if (over === drag.over) return
    drag.over?.classList.remove('is-over')
    over?.classList.add('is-over')
    drag.over = over
  }
  // Long columns: the page moves when you hold the item near its top or bottom.
  function scroll() {
    if (!drag) return
    const own = drag.port.scrollHeight > drag.port.clientHeight + 1 && getComputedStyle(drag.port).overflowY !== 'visible'
    const box = own ? drag.port.getBoundingClientRect() : { top: 0, bottom: innerHeight }
    const by = drag.py < box.top + EDGE ? -1 : !drag.stacked && drag.py > box.bottom - EDGE ? 1 : 0
    if (by) { (own ? drag.port : window).scrollBy(0, by * 10); aim() }
    requestAnimationFrame(scroll)
  }
  function drop(done) {
    const { card, ghost, over, stacked, id } = drag
    ghost.remove()
    card.classList.remove('is-lifted')
    over?.classList.remove('is-over')
    delete root.dataset.dragging
    if (stacked) hide()
    drag = null
    idle.splice(0).forEach(f => f())
    if (done && over) move(id, over.dataset.column)
  }

  document.addEventListener('pointerdown', e => {
    if (picked && !tray.contains(e.target) && !e.target.closest('[data-grip]')) hide()
    const card = e.target.closest?.('.board-card')
    if (!card || !e.isPrimary || e.button || drag || e.target.closest('[data-pause]') || e.pointerType !== 'mouse' && !e.target.closest('[data-grip]')) return
    press = { card, id: +card.dataset.card, x: e.clientX, y: e.clientY, pointer: e.pointerId }
  })
  document.addEventListener('pointermove', e => {
    if (drag?.pointer === e.pointerId) return follow(e)
    if (press?.pointer !== e.pointerId || Math.hypot(e.clientX - press.x, e.clientY - press.y) < SLOP) return
    if (!press.card.isConnected) { press = null; return }
    lift(e)
  })
  // The click that ends a drag opens nothing.
  const swallow = e => { e.preventDefault(); e.stopPropagation() }
  document.addEventListener('pointerup', e => {
    press = null
    if (drag?.pointer !== e.pointerId) return
    document.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => document.removeEventListener('click', swallow, true), 50)
    drop(true)
  })
  document.addEventListener('pointercancel', () => { press = null; if (drag) drop(false) })
  addEventListener('blur', () => { press = null; if (drag) drop(false) })
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !drag && !picked) return
    e.preventDefault()
    e.stopPropagation()
    press = null
    if (drag) drop(false)
    else close()
  }, true)
  document.addEventListener('click', e => {
    const handle = e.target.closest?.('[data-grip]')
    if (handle) {
      const id = +handle.dataset.grip
      if (picked === id) return close()
      show(handle.closest('.board-card'), true)
      picked = id
      tray.querySelector('.move-choice:not(:disabled)').focus({ preventScroll: true })
    } else if (picked && tray.contains(e.target)) {
      const to = e.target.closest('.move-choice')?.dataset.column
      if (to) { const id = hide(); move(id, to).then(() => grip(id)?.focus({ preventScroll: true })) }
      else if (e.target.closest('.close-button')) close()
    }
  })
  addEventListener('hashchange', () => { if (picked) hide() })
  // Drawing again would take the item out of your hand.
  return { free: () => drag ? new Promise(done => idle.push(done)) : Promise.resolve() }
}

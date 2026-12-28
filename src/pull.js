// Pull down at the top of the page to load the latest. A page on the home screen has no such gesture of its own.
// The caret from the logo draws itself behind the list, hops while Mesa loads, and inserts what it found.
import { viewport } from './viewport.js'

const READY = 72, FAR = 150
const main = document.getElementById('main')
const back = document.createElement('div')
back.className = 'pull'
back.hidden = true
back.innerHTML = '<div class="pull-mark"><b></b><svg viewBox="0 0 32 20" aria-hidden="true"><path pathLength="1" d="M3 17 16 3 29 17"/></svg></div>'
const word = back.querySelector('b')
const told = document.createElement('p')
told.className = 'unseen'
told.setAttribute('role', 'status')
main.before(back, told)

const pause = ms => new Promise(r => setTimeout(r, ms))
const atTop = () => (viewport.state.layout === 'regular' ? scrollY : main.scrollTop) <= 0

function place(y) {
  back.style.height = y + 'px'
  back.style.setProperty('--drawn', Math.min(1, y / READY))
  main.style.transform = y ? `translateY(${y}px)` : ''
}
function open() {
  // Right under the menu, and as wide as the list, which is half the screen on an open Duo.
  const edges = ['#app-header', '.header-sections:not([hidden])'].map(s => document.querySelector(s)?.getBoundingClientRect().bottom ?? 0)
  const { left, width } = main.getBoundingClientRect()
  Object.assign(back.style, { top: Math.max(...edges) + 'px', left: left + 'px', width: width + 'px' })
  word.textContent = told.textContent = ''
  back.dataset.step = 'pull'
  back.hidden = false
}

// `refresh` answers with the words to insert, or nothing when it failed.
export function pullToRefresh({ allowed, still, refresh }) {
  let from = null, pulled = 0, busy = false

  async function settle(run) {
    busy = true
    back.classList.toggle('still', still())
    main.classList.add('settling')
    if (run) {
      place(READY)
      back.dataset.step = 'load'
      const [words] = await Promise.all([refresh(), pause(700)])
      if (words) {
        word.textContent = told.textContent = words
        back.dataset.step = 'found'
        await pause(1100)
      }
    }
    if (run || pulled) back.dataset.step = 'leave'
    place(0)
    await pause(320)
    main.classList.remove('settling')
    back.hidden = true
    busy = false
  }

  main.addEventListener('touchstart', e => {
    from = !busy && e.touches.length === 1 && atTop() && allowed() ? { x: e.touches[0].clientX, y: e.touches[0].clientY, mine: false } : null
    pulled = 0
  }, { passive: true })
  main.addEventListener('touchmove', e => {
    if (!from) return
    const y = e.touches[0].clientY - from.y, x = e.touches[0].clientX - from.x
    if (!from.mine) {
      if (!x && !y) return
      // The first movement decides. After that the browser would already be scrolling.
      if (e.touches.length > 1 || !e.cancelable || y <= Math.abs(x)) { from = null; return }
      from.mine = true
      back.classList.toggle('still', still())
      open()
    }
    e.preventDefault()
    pulled = FAR * (1 - Math.exp(-Math.max(0, y) / 170))
    back.dataset.step = pulled >= READY ? 'ready' : 'pull'
    place(pulled)
  }, { passive: false })
  const end = e => {
    if (!from?.mine || busy) return
    from = null
    settle(e.type === 'touchend' && pulled >= READY)
  }
  main.addEventListener('touchend', end)
  main.addEventListener('touchcancel', end)
}

// Runs before the first paint, so a chosen light or dark mode never flashes the other one.
window.theme = {
  get mode() { return localStorage.getItem('mode') || 'system' },
  // full, calm or none. Until one is chosen the device decides. "still" is how Mesa kept this before.
  get movement() { return localStorage.getItem('movement') || (localStorage.getItem('still') === 'true' ? 'none' : null) },
  get sounds() { return localStorage.getItem('sounds') === 'true' },
  set(key, value) { localStorage.setItem(key, value); this.apply() },
  apply() {
    const root = document.documentElement
    if (this.mode === 'system') delete root.dataset.mode
    else root.dataset.mode = this.mode
    root.dataset.reduceMotion = String(this.movement === 'none')
    for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = (this.mode === 'system' ? m.media.includes('dark') : this.mode === 'dark') ? '#17242F' : '#FAFCFE'
  },
}
theme.apply()

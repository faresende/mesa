// Runs before the first paint, so a chosen light or dark mode never flashes the other one.
window.theme = {
  get mode() { return localStorage.getItem('mode') || 'system' },
  get still() { return localStorage.getItem('still') === 'true' },
  set(key, value) { localStorage.setItem(key, value); this.apply() },
  apply() {
    const root = document.documentElement
    if (this.mode === 'system') delete root.dataset.mode
    else root.dataset.mode = this.mode
    root.dataset.reduceMotion = String(this.still)
    for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = (this.mode === 'system' ? m.media.includes('dark') : this.mode === 'dark') ? '#17242F' : '#FAFCFE'
  },
}
theme.apply()

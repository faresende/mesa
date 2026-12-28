/* Run after npm run gallery: node design/check.cjs
   Uses the same installed playwright-core resolution as the read-only study.
   No install or remote server. Chromium is required; MESA_WEBKIT=1 additionally
   checks the Safari-sized profile in WebKit if that browser is already installed.
   The 382x580 default is Safari viewport geometry, not a claim of Safari coverage. */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..')
let playwright
try { playwright = require('playwright-core') }
catch { playwright = createRequire(path.resolve(root, '../studies/mesa-2/alignment.cjs'))('playwright-core') }
const profiles = [
  { width: 466, height: 678, duo: 'closed', label: 'closed' },
  { width: 382, height: 580, duo: 'closed', label: 'safari-geometry' },
  { width: 951, height: 669, duo: 'open', label: 'open' },
  { width: 669, height: 867, duo: 'closed', label: 'turned' },
  { width: 390, height: 844, label: 'phone' },
  { width: 768, height: 1024, label: 'tablet' },
  { width: 1440, height: 900, label: 'computer' },
]
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' }
const server = http.createServer(async (req, res) => {
  try {
    const name = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    const file = path.resolve(root, '.' + name)
    if (!file.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return }
    const data = await fs.readFile(file)
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' }); res.end(data)
  } catch { res.writeHead(404); res.end('Not found') }
})
const failures = [], captures = [], unexpectedRequests = [], pageErrors = [], responses = []
let browser, base, pagesChecked = 0, pagesPassed = 0
const began = Date.now()
const deadline = setTimeout(() => { console.error('FAIL: browser check exceeded 9 minutes 40 seconds.'); process.exit(1) }, 580000)
function bounded(promise, ms, label) {
  let timer
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + ' timed out')), ms) })]).finally(() => clearTimeout(timer))
}
async function ready(page) {
  await page.waitForFunction(() => window.galleryReady === true, null, { timeout: 5000 })
  await bounded(page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].map(image => image.decode().catch(() => {})))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }), 5000, 'Fonts and images')
}
async function measure(page) {
  return page.evaluate(() => {
    const area = document.querySelector('#item-form') || document.querySelector('.gallery-project')
    const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }
    const shown = el => el.getClientRects().length && !el.closest('[hidden],.unseen,details:not([open]) > :not(summary)') && getComputedStyle(el).visibility !== 'hidden'
    const place = el => {
      const parts = []
      for (let e = el; e && e !== area && parts.length < 5; e = e.parentElement) {
        let part = e.id ? '#' + e.id : e.tagName.toLowerCase() + [...e.classList].slice(0, 2).map(c => '.' + c).join('')
        if (e.parentElement && [...e.parentElement.children].filter(c => c.tagName === e.tagName).length > 1) part += ':nth-of-type(' + ([...e.parentElement.children].filter(c => c.tagName === e.tagName).indexOf(e) + 1) + ')'
        parts.unshift(part)
      }
      return parts.join(' > ')
    }
    const sentenceLink = el => {
      if (!el.matches('a[data-inline-reference]')) return false
      const flow = el.closest('p,dd,.entry-explanation,.entry-title,.step-copy')
      if (!flow) return false
      const rest = flow.cloneNode(true)
      rest.querySelectorAll('a,button,[aria-hidden=true]').forEach(e => e.remove())
      return /[\p{L}\p{N}]/u.test(rest.textContent)
    }
    const clipped = (r, el) => {
      let left = 0, right = innerWidth, top = 0, bottom = innerHeight
      // The page behind an open sheet never clips it.
      for (let p = el; p && p !== document.body; p = p.parentElement) {
        const s = getComputedStyle(p), b = p.getBoundingClientRect()
        if (/auto|scroll|hidden|clip/.test(s.overflowY)) { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom) }
        if (/auto|scroll|hidden|clip/.test(s.overflowX)) { left = Math.max(left, b.left); right = Math.min(right, b.right) }
      }
      return { left: Math.max(left, r.left), right: Math.min(right, r.right), top: Math.max(top, r.top), bottom: Math.min(bottom, r.bottom) }
    }
    // Canvas resolves rgb(), color(srgb ...) and color-mix() to the same sRGB space.
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true }), colors = new Map(), backgrounds = new WeakMap()
    const rgb = color => {
      if (!colors.has(color)) { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); const a = [...ctx.getImageData(0, 0, 1, 1).data]; a[3] /= 255; colors.set(color, a) }
      return colors.get(color)
    }
    const over = (fg, bg) => { const a = fg[3] + bg[3] * (1 - fg[3]); return [0, 1, 2].map(n => (fg[n] * fg[3] + bg[n] * bg[3] * (1 - fg[3])) / (a || 1)).concat(a) }
    const bgAt = el => {
      if (!el) return [255, 255, 255, 1]
      if (!backgrounds.has(el)) backgrounds.set(el, over(rgb(getComputedStyle(el).backgroundColor), bgAt(el.parentElement)))
      return backgrounds.get(el)
    }
    const lum = a => a.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, k) => n + v * [.2126, .7152, .0722][k], 0)
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05)
    const text = [], sizes = new Set(), targets = [], overflow = [], collision = [], narrow = [], gaps = [], textRects = [], covers = []
    const rail = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--duo-rail')) || 0
    const spread = document.documentElement.dataset.duoLayout === 'spread', clock = spread ? 224 : 256
    const hinge = { left: Math.floor(innerWidth / 2) - 12, right: Math.floor(innerWidth / 2) + 12 }
    const usableWidth = rect(area).width - 2 * (parseFloat(getComputedStyle(area).getPropertyValue('--d-edge')) || 16)
    const collisionAt = (b, el, label) => {
      const v = clipped(b, el)
      if (v.bottom <= v.top || v.right <= v.left) return
      if (rail && v.right > innerWidth - rail + .5 && v.top < clock) collision.push('status: ' + label)
      if (spread && v.left < hinge.right && v.right > hinge.left) collision.push('hinge: ' + label)
    }
    const walk = document.createTreeWalker(area, NodeFilter.SHOW_TEXT)
    for (let node; (node = walk.nextNode());) {
      const el = node.parentElement
      if (!node.textContent.trim() || !shown(el) || el.closest('svg,option')) continue
      const style = getComputedStyle(el)
      if (+style.opacity === 0) continue
      const range = document.createRange(); range.selectNodeContents(node)
      const boxes = [...range.getClientRects()]
      textRects.push({ el, boxes })
      // Do measure decorative entry/step numerals; aria-hidden must not hide a broken column.
      ctx.font = style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const longest = (node.textContent.match(/\S+/g) || []).map(word => ({ word, width: ctx.measureText(word).width + Math.max(0, word.length - 1) * (parseFloat(style.letterSpacing) || 0) })).sort((a, b) => b.width - a.width)[0]
      const box = rect(el), width = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      // A deliberately unbroken identifier longer than the entire sheet may wrap.
      // Ordinary words/numbers fitting the sheet may never be squeezed by a subcolumn.
      const need = Math.min(longest.width, usableWidth)
      if (!el.matches('.detail-crumb,.scrolled-title') && width + 2 < need) narrow.push({ text: longest.word, width, needed: need, place: place(el) })
      if (!el.closest('[aria-hidden=true]')) {
        const size = parseFloat(style.fontSize), bg = bgAt(el), contrast = ratio(over(rgb(style.color), bg), bg)
        sizes.add(size)
        text.push({ place: place(el), text: node.textContent.trim().slice(0, 100), size, contrast, head: !!el.closest('.detail-hero,.dialog-head,.detail-project-head') })
      }
      for (const r of boxes) {
        if (r.left < rect(area).left - 1 || r.right > rect(area).right + 1) overflow.push({ text: node.textContent.slice(0, 60), left: r.left, right: r.right })
        collisionAt(r, el, node.textContent.slice(0, 50))
      }
    }
    for (const el of area.querySelectorAll('button,a,textarea,summary,select')) if (shown(el)) {
      let b = rect(el)
      // The copy icon's pseudo-element extends its hit area without a taller line box.
      const after = getComputedStyle(el, '::after')
      if (after.content !== 'none' && after.position === 'absolute') {
        const top = parseFloat(after.top) || 0, bottom = parseFloat(after.bottom) || 0, left = parseFloat(after.left) || 0, right = parseFloat(after.right) || 0
        b = { ...b, top: b.top + Math.min(0, top), bottom: b.bottom - Math.min(0, bottom), left: b.left + Math.min(0, left), right: b.right - Math.min(0, right), height: b.height - Math.min(0, top) - Math.min(0, bottom), width: b.width - Math.min(0, left) - Math.min(0, right) }
      }
      targets.push({ place: place(el), sentence: sentenceLink(el), text: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 60), width: b.width, height: b.height })
      collisionAt(b, el, 'target')
      if (el.matches('textarea') && !el.value && b.height > 64) gaps.push({ place: place(el), element: 'empty comment', gap: b.height })
    }
    const occupied = el => {
      const boxes = textRects.filter(t => el.contains(t.el)).flatMap(t => t.boxes)
      for (const e of el.querySelectorAll('img,svg,textarea,select')) if (shown(e)) boxes.push(rect(e))
      if (!boxes.length) return null
      return { top: Math.min(...boxes.map(r => r.top)), bottom: Math.max(...boxes.map(r => r.bottom)), left: rect(el).left, right: rect(el).right }
    }
    // A display:contents wrapper contributes its children to the parent's grid.
    const flowChildren = parent => [...parent.children].flatMap(el => getComputedStyle(el).display === 'contents' ? flowChildren(el) : shown(el) ? [el] : [])
    // Group simultaneous columns into occupied bands; their image counts as content.
    // Independently stacked columns also get their own gap check.
    for (const parent of area.querySelectorAll('.detail-hero,.detail-content,.detail-review,.approval-copy,.detail-reading,.detail-section,.text-entries,.detail-steps,.detail-later')) {
      if (getComputedStyle(parent).display === 'contents') continue
      const children = flowChildren(parent).map(el => ({ el, box: occupied(el) })).filter(e => e.box).sort((a, b) => a.box.top - b.box.top)
      let previous
      for (const child of children) {
        if (previous && child.box.top - previous.bottom > 64.5) gaps.push({ place: place(parent), before: previous.place, after: place(child.el), gap: child.box.top - previous.bottom })
        previous = { bottom: Math.max(previous?.bottom || -Infinity, child.box.bottom), place: place(child.el) }
      }
    }
    // Both geometry and paint order: an image's own button is allowed, an overlay is not.
    for (const picture of area.querySelectorAll('.proof-open img')) if (shown(picture)) {
      const imageBox = clipped(rect(picture), picture)
      if (imageBox.right <= imageBox.left || imageBox.bottom <= imageBox.top) continue
      for (const el of area.querySelectorAll('*')) {
        if (el === picture || el.contains(picture) || !shown(el) || el.closest('.scroll-fade')) continue
        const style = getComputedStyle(el)
        if (+style.opacity === 0 || !(/absolute|fixed|sticky/.test(style.position) || el.matches('button,a,summary,select,textarea'))) continue
        const b = rect(el), intersection = { left: Math.max(b.left, imageBox.left), right: Math.min(b.right, imageBox.right), top: Math.max(b.top, imageBox.top), bottom: Math.min(b.bottom, imageBox.bottom) }
        if (intersection.right - intersection.left <= 1 || intersection.bottom - intersection.top <= 1) continue
        const x = (intersection.left + intersection.right) / 2, y = (intersection.top + intersection.bottom) / 2
        const stack = document.elementsFromPoint(x, y), imageAt = stack.indexOf(picture), overlayAt = stack.findIndex(e => e === el || el.contains(e))
        if (imageAt >= 0 && overlayAt >= 0 && overlayAt < imageAt) covers.push({ place: place(el), picture: place(picture), intersection })
      }
    }
    const headings = [...area.querySelectorAll('h1,h2,h3,h4')].filter(shown).map(e => e.textContent.trim().replace(/:$/, '').toLowerCase())
    const duplicates = headings.filter((heading, n) => n && headings[n - 1] === heading)
    const languages = [...area.querySelectorAll('.command-language')].filter(shown).map(e => e.textContent)
    const closedRows = [...area.querySelectorAll('.entry-fold:not([open])')].filter(shown).map(e => ({ height: rect(e.closest('li')).height, title: rect(e.querySelector('summary > span')).height }))
    const scrollports = [document.documentElement, ...area.querySelectorAll('.dialog-body,.code,.detail-reading,.detail-facts,.proof-stage')]
    const horizontal = scrollports.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => ({ tag: e.tagName, class: e.className, scroll: e.scrollWidth, client: e.clientWidth }))
    const get = selector => { const e = area.querySelector(selector); return e && shown(e) ? rect(e) : null }
    const firstLine = area.querySelector('.detail-consequence p')
    const first = firstLine && textRects.find(t => firstLine.contains(t.el))?.boxes[0]
    const category = area.querySelector('[data-category]')
    const original = area.querySelector('.original-request'), facts = area.querySelector('.facts-end')
    const closedRule = original && shown(original) && !original.open && !area.querySelector('.run-note') ? { bottomRule: getComputedStyle(original).borderBottomWidth, factsRule: getComputedStyle(facts.querySelector('.detail-facts')).borderTopWidth, gap: rect(facts).top - rect(original).bottom } : null
    const copies = [...area.querySelectorAll('.address-copy')].filter(shown).map(el => ({ place: place(el), width: rect(el).width, air: rect(el).left - rect(el.previousElementSibling).right, hit: getComputedStyle(el, '::after').position }))
    const deferCommas = [...area.querySelectorAll('[data-defer]')].filter(shown).filter(el => el.textContent.includes(',') || getComputedStyle(el, '::after').content.includes(',')).map(place)

    return { closedRule, copies, deferCommas, covers, orientation: area.dataset.orientation, reading: get('.detail-reading'), note: get('textarea'), facts: get('.detail-facts'), changes: get('.detail-changes'), fullSize: get('.proof-full'), projectTitle: get('.detail-project-head h1'), projectFigure: get('.detail-project-figures .summary-number'), text, sizes: [...sizes], targets, overflow, horizontal, collision, narrow, gaps, duplicates, languages, closedRows, category: category && { value: category.value, count: area.querySelectorAll('[data-category]').length, crumb: area.querySelector('[data-crumb-category]').textContent }, proof: get('[data-proof] img'), frame: get('[data-proof]'), preview: get('.preview-tile'), body: get('.dialog-body'), hero: get('.detail-hero'), title: get('#dialog-title'), consequence: get('.detail-consequence'), first: first && { top: first.top, bottom: first.bottom }, footer: get('.dialog-actions'), area: rect(area), rail, hinge, imageErrors: [...document.images].filter(i => !i.naturalWidth).map(i => i.src), proofBorder: area.querySelector('[data-proof]') && getComputedStyle(area.querySelector('[data-proof]')).borderTopWidth }
  })
}
function assertPage(m, label, profile, fixture) {
  for (const [key, description] of [['horizontal', 'sideways overflow'], ['overflow', 'text outside sheet'], ['collision', 'status / hinge collision'], ['imageErrors', 'broken image'], ['narrow', 'column narrower than its longest word'], ['duplicates', 'consecutive duplicate headings'], ['languages', 'visible fence language'], ['gaps', 'empty gap over 64px'], ['covers', 'element covering picture'], ['deferCommas', 'comma in Defer controls']]) assert.deepEqual(m[key], [], label + ': ' + description)
  assert.ok(m.sizes.length <= 4, `${label}: ${m.sizes.length} text sizes (${m.sizes.join(', ')})`)
  assert.deepEqual(m.text.filter(t => t.size < 14), [], label + ': text below 14px')
  assert.deepEqual(m.text.filter(t => t.contrast < 4.5 - .01), [], label + ': text contrast below 4.5:1')
  assert.deepEqual(m.text.filter(t => t.head && t.contrast < 7 - .01), [], label + ': head text contrast below 7:1')
  assert.deepEqual(m.targets.filter(t => !t.sentence && (t.width < 43.5 || t.height < 43.5)), [], label + ': targets below 44px')
  assert.deepEqual(m.closedRows.filter(r => r.height > Math.max(48, r.title + 16) + 2), [], label + ': closed entry has excess space')
  const fenceLanguages = [fixture.item?.detail, ...(fixture.item?.steps || [])].filter(Boolean).flatMap(source => [...source.matchAll(/^\s*```([^`\n]+)\n/gm)].map(match => match[1].trim()))
  assert.deepEqual(m.text.filter(t => fenceLanguages.includes(t.text)), [], label + ': fence language printed as a word')
  if (fixture.item) { assert.equal(m.category.count, 1, label + ': one category select'); assert.equal(m.category.value, fixture.item.category || '', label + ': selected category') }
  if (m.preview) assert.ok(m.preview.height >= 120, label + ': substantial preview tile')
  if (fixture.item?.type === 'approve' && fixture.item.state !== 'done' && m.proof) {
    assert.equal(m.proofBorder, '1px', label + ': proof frame')
    assert.ok(m.proof.height <= profile.height * (profile.label === 'computer' && m.orientation === 'portrait' ? .6 : .45) + 1, label + ': proof height cap')
    assert.ok(m.fullSize.top >= m.proof.bottom && m.fullSize.height >= 44, label + ': Full size line below the picture')
    assert.ok(m.hero.bottom - m.frame.top >= 24 && m.hero.bottom - m.frame.top <= 40, label + ': proof overlaps field by 24–40px')
    if (profile.duo === 'closed' && profile.width !== 669) {
      const visible = Math.min(m.proof.bottom, m.body.bottom) - Math.max(m.proof.top, m.body.top)
      assert.ok(visible >= 80, `${label}: screenshot visible before scrolling (${visible}px visible)`)
    }
    if (profile.label === 'computer') {
      if (m.consequence) assert.ok(m.consequence.left >= m.frame.right, label + ': consequence beside proof')
      assert.ok(m.proof.bottom <= m.body.bottom + 1 && (!m.consequence || m.consequence.bottom <= m.body.bottom + 1) && m.footer.bottom <= profile.height, label + ': proof, consequence and actions together')
      if (m.orientation === 'portrait') {
        for (const [part, box] of [['reading', m.reading], ['comment', m.note], ['facts', m.facts]]) assert.ok(box && box.left >= m.frame.right, label + ': ' + part + ' in the right column')
        if (label.endsWith('/approval-tall')) assert.ok(m.note.top < m.proof.bottom, label + ': comment beside the tall proof, not below it')
      } else if (m.changes) assert.ok(m.changes.width >= m.area.width - 80, label + ': explanations use the full reading width')
    }
    if (profile.label === 'closed' && label.endsWith('/approval-short')) {
      for (const [name, box] of [['title', m.title], ['picture', m.frame], ['consequence first line', m.first]]) assert.ok(box && box.top >= m.body.top - 1 && box.bottom <= m.body.bottom + 1, label + ': first screen contains full ' + name)
    }
  }
  assert.deepEqual(m.copies.filter(c => c.width > 16.5 || c.air > 4.5 || c.hit !== 'absolute'), [], label + ': copy icon occupies excess line space')
  if (m.closedRule) {
    assert.equal(m.closedRule.bottomRule, '0px', label + ': Original request has no second bottom rule')
    assert.equal(m.closedRule.factsRule, '1px', label + ': one rule before Logged by')
    assert.ok(Math.abs(m.closedRule.gap) <= 1, label + ': no empty band before Logged by')
  }
  if (fixture.project) assert.ok(Math.abs(m.projectTitle.left - m.projectFigure.left) <= 1, label + ': project title and figures share a left edge')
  if (profile.label === 'computer' && fixture.item && (!fixture.context.shot || fixture.item.state === 'done')) assert.ok(m.area.width <= 760, label + ': narrower non-proof sheet')
}
async function flowChecks(page, profile, mode) {
  const url = name => `${base}/design/gallery.html?item=${name}&mode=${mode}&still=1${profile.duo ? '&duo=' + profile.duo : ''}`
  await page.goto(url('approval-long')); await ready(page)
  await page.locator('[data-fold-all]').click()
  assert.equal(await page.locator('.entry-fold:not([open])').count(), 0, 'Open all explanations')
  await page.locator('[data-fold-all]').click()
  assert.equal(await page.locator('.entry-fold[open]').count(), 0, 'Fold all explanations')
  await page.locator('.entry-fold summary').first().focus(); await page.keyboard.press('Enter')
  assert.equal(await page.locator('.entry-fold[open]').count(), 1, 'Keyboard opens a fold')
  await page.locator('.proof-open').scrollIntoViewIfNeeded()
  const before = await page.locator('.dialog-body').evaluate(e => e.scrollTop)
  await page.locator('.proof-open').click(); await page.waitForSelector('#detail-lightbox[open]')
  await page.locator('[data-proof-zoom]').click(); assert.equal(await page.locator('#detail-lightbox').getAttribute('class'), 'is-zoomed')
  await page.keyboard.press('Escape'); await page.waitForSelector('#detail-lightbox', { state: 'detached' })
  assert.equal(await page.locator('.dialog-body').evaluate(e => e.scrollTop), before, 'Proof returns to same reading position')
  assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-proof')), true, 'Focus returns to proof')
  await page.locator('.proof-full').click(); await page.waitForSelector('#detail-lightbox[open]')
  await page.keyboard.press('Escape'); await page.waitForSelector('#detail-lightbox', { state: 'detached' })
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('proof-full')), true, 'Full size returns focus to its own line')
  await page.locator('[value="sent back"]').click()
  assert.equal(await page.evaluate(() => document.activeElement.id), 'item-note', 'Send back focuses the comment')
  assert.match(await page.locator('#item-error').textContent(), /Add a comment/)
  assert.equal(await page.locator('#item-note').getAttribute('placeholder'), 'What should change?')
  const emptyHeight = await page.locator('#item-note').evaluate(e => e.getBoundingClientRect().height)
  assert.ok(emptyHeight <= 48, 'Empty comment is one quiet line')
  await page.locator('#item-note').fill('Keep the date visible.\nKeep the season.\nCheck the amount.\nAdd the source.')
  assert.ok(await page.locator('#item-note').evaluate(e => e.getBoundingClientRect().height) > emptyHeight, 'Comment grows with typing')
  await page.locator('#item-note').fill('Keep the date visible.')
  await page.locator('[value="sent back"]').click(); assert.match(await page.locator('#item-error').textContent(), /Gallery only/)
  await page.locator('.dialog-body').evaluate(e => { e.scrollTop = e.scrollHeight })
  await page.waitForFunction(() => document.querySelector('#item-form').classList.contains('has-scrolled-title'))
  const end = await page.locator('.dialog-body').evaluate(e => ({ scroll: e.scrollTop, max: e.scrollHeight - e.clientHeight, last: e.lastElementChild.getBoundingClientRect().bottom, bottom: e.getBoundingClientRect().bottom }))
  assert.ok(Math.abs(end.scroll - end.max) <= 1, 'Last line is reachable above the action footer')
  await page.waitForFunction(() => document.querySelector('#item-form').dataset.scrollBottom === 'false')
  assert.equal(await page.locator('#item-form').getAttribute('data-scroll-top'), 'true')
  await page.locator('.dialog-body').evaluate(e => { e.scrollTop = 0 })
  await page.waitForFunction(() => document.querySelector('#item-form').dataset.scrollTop === 'false')
  assert.equal(await page.locator('#item-form').getAttribute('data-scroll-bottom'), 'true')
  await page.locator('[data-category]').selectOption('bug')
  assert.match(await page.locator('[data-crumb-category]').textContent(), /Bug/)
  await page.locator('[data-category]').selectOption('')
  assert.equal(await page.locator('[data-crumb-category]').isVisible(), false)
  await page.goto(url('do-six')); await ready(page)
  await page.locator('[data-step="0"]').click(); await page.reload(); await ready(page)
  assert.equal(await page.locator('[data-step="0"]').getAttribute('aria-checked'), 'true', 'Step progress stays on this device')
  await page.locator('[data-step="0"]').click()
  await page.goto(url('decision-four')); await ready(page)
  assert.equal(await page.locator('.dialog-actions').isVisible(), false)
  await page.locator('.own-answer summary').click(); await page.locator('#item-note').fill('Use the full page.')
  assert.equal(await page.locator('.dialog-actions').isVisible(), true)
  await page.locator('[data-option]').first().click(); assert.match(await page.locator('#item-error').textContent(), /A single folded sheet/)
  // Moving the actual form between hosts preserves input, folds and scroll; this
  // mirrors mountDetail's kept-node contract without mocking a database save.
  const kept = await page.evaluate(() => {
    const f = document.querySelector('#item-form'), note = f.querySelector('textarea'), value = note.value, host = f.parentElement
    const parking = document.createElement('div'); document.body.append(parking); parking.append(f); host.append(f); parking.remove()
    return { same: f === document.querySelector('#item-form'), value: note.value === value }
  })
  assert.deepEqual(kept, { same: true, value: true })
  await page.goto(url('do-startable')); await ready(page)
  await page.locator('[value=hand]').click()
  assert.equal(await page.evaluate(() => document.activeElement.id), 'item-note', 'Hand focuses the note')
  assert.equal(await page.locator('#item-error').textContent(), 'Say what the agent should do first.')
  const prompt = await page.locator('#item-error').evaluate(e => { const r = e.getBoundingClientRect(), body = e.closest('form').querySelector('.dialog-body').getBoundingClientRect(); return r.top >= body.top && r.bottom <= body.bottom })
  assert.equal(prompt, true, 'Hand guidance is visible at the note')
  await page.locator('#item-form').evaluate(form => form.requestSubmit(form.querySelector('[value=hand]')))
  assert.equal(await page.locator('#item-error').textContent(), 'Say what the agent should do first.', 'Empty keyboard submission uses the same guidance')
  await page.locator('#item-note').fill('Compare the sources and correct the growing windows.')
  await page.locator('[value=hand]').click(); assert.match(await page.locator('#item-error').textContent(), /Gallery only: Hand to an agent/)
  for (const name of ['handover-waiting', 'handover-taken', 'handover-failed']) {
    await page.goto(url(name)); await ready(page)
    assert.equal(await page.locator('.handover-request').count(), 1)
    assert.equal(await page.locator('.state-choice[value]').count(), 0, 'Handed-over state is a read-only picture')
    assert.equal(await page.locator('[value=back]').count(), name === 'handover-taken' ? 0 : 1)
    if (name !== 'handover-taken') { await page.locator('[value=back]').click(); assert.match(await page.locator('#item-error').textContent(), /Gallery only: Take it back/) }
  }
  await page.goto(url('feature-queued')); await ready(page)
  await page.locator('.state-choice[value=flight]').click()
  assert.match(await page.locator('#item-error').textContent(), /In flight/)
  await page.goto(url('done-decide-decided')); await ready(page)
  assert.equal(await page.locator('.original-request').getAttribute('open'), null)
  await page.locator('.original-request summary').click()
  assert.equal(await page.locator('.original-request .fold-body').isVisible(), true)
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0, 'Still means no animation')
}
async function checkerGuards(page, profile) {
  const url = name => `${base}/design/gallery.html?item=${name}&mode=light&still=1${profile.duo ? '&duo=' + profile.duo : ''}`
  await page.goto(url('do-six')); await ready(page)
  const running = await measure(page)
  assert.ok(running.targets.some(t => t.sentence && t.text.includes('/catalogue')), 'Sentence references get the narrow exemption')
  await page.locator('.detail-reading').evaluate(el => {
    const p = document.createElement('p'), a = document.createElement('a')
    a.textContent = 'Lone link'; a.href = '#'; a.dataset.inlineReference = ''; a.style.cssText = 'display:inline-block;width:42px;height:42px;padding:0;min-height:0;min-width:0;font-size:14px'
    p.append(a); el.append(p)
  })
  const alone = (await measure(page)).targets.find(t => t.text === 'Lone link')
  assert.ok(!alone.sentence && alone.height < 44, 'A lone link is not exempt, even if incorrectly marked')
  await page.goto(url('feature-unserved')); await ready(page)
  const settings = (await measure(page)).targets.find(t => t.text === 'Settings')
  assert.ok(!settings.sentence && settings.height >= 44 && settings.width >= 44, 'Settings remains a real 44px destination')
  await page.goto(url('approval-short')); await ready(page)
  await page.locator('.proof-open').evaluate(el => {
    const probe = document.createElement('span'); probe.className = 'overlap-probe'; probe.textContent = 'Cover'
    probe.style.cssText = 'position:absolute;top:8px;right:8px;width:44px;height:44px;background:white;color:black'; el.append(probe)
  })
  assert.ok((await measure(page)).covers.some(c => c.place.includes('overlap-probe')), 'Checker catches a picture overlay')
  await page.locator('.overlap-probe').evaluate(e => e.remove())
  assert.deepEqual((await measure(page)).covers, [], 'Uncovered picture has no overlap')
}
async function motionChecks(page, profile) {
  const url = name => `${base}/design/gallery.html?item=${name}&mode=light&slow=1${profile.duo ? '&duo=' + profile.duo : ''}`
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(url('approval-long')); await ready(page)
  assert.equal(await page.locator('#dialog-title').evaluate(e => parseFloat(getComputedStyle(e).animationDuration)), 1.44, 'Arrival slows sixfold')
  await page.locator('.entry-fold summary').first().evaluate(e => e.click())
  const opening = await page.locator('.entry-fold').first().evaluate(e => ({ height: e.getBoundingClientRect().height, duration: e.getAnimations()[0]?.effect.getTiming().duration }))
  assert.equal(opening.duration, 1440, 'Measured fold slows sixfold')
  await page.waitForFunction(() => !document.querySelector('.entry-fold').dataset.foldTarget, null, { timeout: 2500 })
  assert.ok(await page.locator('.entry-fold').first().evaluate(e => e.getBoundingClientRect().height) > opening.height + 20, 'Fold moves the following content by growing')
  await page.locator('.proof-open').evaluate(e => e.click())
  await page.waitForSelector('#detail-lightbox[open]')
  await page.waitForFunction(() => document.querySelector('#detail-lightbox img').getAnimations().some(a => a.effect.getTiming().duration === 1440), null, { timeout: 1000 })
  await page.keyboard.press('Escape'); await page.waitForSelector('#detail-lightbox', { state: 'detached', timeout: 2500 })
  await page.goto(url('do-six')); await ready(page)
  assert.equal(await page.locator('.step-tick').first().evaluate(e => parseFloat(getComputedStyle(e).transitionDuration)), 1.08, 'Step mark slows sixfold')
  await page.locator('[data-step]').first().evaluate(e => e.click())
  assert.equal(await page.locator('[data-step]').first().getAttribute('aria-checked'), 'true')
  await page.goto(url('decision-four')); await ready(page)
  assert.equal(await page.locator('.choice-tick').first().evaluate(e => parseFloat(getComputedStyle(e).transitionDuration)), 1.08, 'Option mark slows sixfold')
  await page.locator('[data-option]').first().evaluate(e => e.click())
  assert.equal(await page.locator('.choice.is-picked').count(), 1)
  await page.goto(url('approval-short') + '&still=1'); await ready(page)
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0, 'Still takes precedence over slow')
  await page.emulateMedia({ reducedMotion: 'reduce' })
}
async function run(browserType, list, engine) {
  browser = await browserType.launch({ ...(engine === 'chromium' ? { channel: 'chrome' } : {}), timeout: 15000 })
  const { fixtures } = await import('./fixtures.js')
  await Promise.all(list.map(async profile => {
    const context = await bounded(browser.newContext({ viewport: { width: profile.width, height: profile.height }, reducedMotion: 'reduce', ...(profile.label === 'safari-geometry' ? { isMobile: true, hasTouch: true } : {}) }), 5000, 'New context')
    await context.route('**/*', route => {
      if (route.request().url().startsWith(base + '/')) return route.continue()
      unexpectedRequests.push(route.request().url()); return route.abort()
    })
    const page = await bounded(context.newPage(), 5000, 'New page'); page.setDefaultTimeout(5000); page.setDefaultNavigationTimeout(7000)
    page.on('pageerror', e => pageErrors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) responses.push(`${r.status()} ${r.url()}`) })
    if (profile === list[0]) {
      await page.goto(base + '/design/gallery.html'); await ready(page)
      assert.equal(await page.locator('.gallery-index ol a').count(), Object.keys(fixtures).length, 'Index links to every state')
      await page.goto(base + '/design/out/index.html?item=approval-short'); await ready(page)
      assert.equal(await page.locator('#item-form').count(), 1, 'Built index also works from the repository server')
    }
    for (const mode of ['light', 'dark']) {
      for (const [name, fixture] of Object.entries(fixtures)) {
        const label = `${engine}/${profile.label}/${mode}/${name}`
        try {
          await page.goto(`${base}/design/gallery.html?item=${name}&mode=${mode}&still=1${profile.duo ? '&duo=' + profile.duo : ''}`)
          await ready(page); pagesChecked++; assertPage(await bounded(measure(page), 5000, 'Page measurement'), label, profile, fixture); pagesPassed++
          if (['approval-short', 'approval-tall'].includes(name) || ['closed', 'computer'].includes(profile.label) && ['approval-long', 'decision-four', 'do-six', 'feature-failed', 'done-decide-decided', 'project', 'handover-waiting', 'handover-taken', 'handover-failed'].includes(name)) {
            const file = `design/out/check/${engine}-${profile.label}-${mode}-${name}.png`
            await page.screenshot({ path: path.join(root, file), timeout: 5000 }); captures.push(file)
          }
        } catch (error) { failures.push({ label, error: error.message }); console.error('FAIL', label, error.message) }
      }
      try { await flowChecks(page, profile, mode) } catch (error) { const label = `${engine}/${profile.label}/${mode}/${new URL(page.url()).searchParams.get('item')}/flow`; failures.push({ label, error: error.message }); console.error('FAIL', label, error.message) }
    }
    if (profile.label === 'closed') try { await checkerGuards(page, profile); await motionChecks(page, profile) } catch (error) { const label = `${engine}/${profile.label}/${new URL(page.url()).searchParams.get('item')}/checker-or-motion`; failures.push({ label, error: error.message }); console.error('FAIL', label, error.message) }
    await bounded(context.close(), 3000, 'Context close'); console.log(`Checked ${engine} ${profile.width}x${profile.height}, both modes.`)
  }))
  await bounded(browser.close(), 3000, 'Browser close'); browser = null
}
;(async () => {
  try {
    await fs.access(path.join(root, 'design/out/gallery.js'))
    await fs.mkdir(path.join(root, 'design/out/check'), { recursive: true })
    await bounded(new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) }), 5000, 'Local server')
    base = `http://127.0.0.1:${server.address().port}`
    await run(playwright.chromium, profiles, 'chromium')
    if (process.env.MESA_WEBKIT === '1') await run(playwright.webkit, [profiles[1]], 'webkit')
    assert.deepEqual(pageErrors, [], 'Browser page errors'); assert.deepEqual(unexpectedRequests, [], 'Unexpected network calls'); assert.deepEqual(responses, [], 'Missing local resources')
  } catch (error) { failures.push({ label: 'runner', error: error.message }); console.error(error.message) }
  finally {
    if (browser) await bounded(browser.close(), 3000, 'Browser close').catch(() => {})
    server.closeAllConnections(); server.close()
    clearTimeout(deadline)
    const report = { pagesChecked, pagesPassed, elapsedSeconds: Math.round((Date.now() - began) / 1000), failures, pageErrors, unexpectedRequests, responses, captures }
    await fs.mkdir(path.join(root, 'design/out/check'), { recursive: true }); await fs.writeFile(path.join(root, 'design/out/check/report.json'), JSON.stringify(report, null, 2))
    console.log(`${failures.length ? 'FAIL' : 'PASS'}: ${pagesChecked} pages checked; ${pagesPassed} passed; ${failures.length} failures. See design/out/check/report.json.`)
    process.exitCode = failures.length ? 1 : 0
  }
})()

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { itemDetail, projectHead, inkIndex, dayWords } from '../src/detail.js'
import { fixtures } from '../design/fixtures.js'
const render = name => { const f = fixtures[name]; return itemDetail(f.item, { ...f.context, shot: f.context.shot ? '/design/assets/' + f.context.shot + '.svg' : null }) }

test('all gallery states render with one title and preserved action identity', () => {
  assert.ok(Object.keys(fixtures).length >= 35)
  for (const [name, f] of Object.entries(fixtures)) {
    if (f.project) { assert.match(projectHead(f.project, f.context), /project-standing/); continue }
    const html = render(name)
    assert.equal((html.match(/id="dialog-title"/g) || []).length, 1, name)
    assert.match(html, /id="item-form"/); assert.ok(html.includes(`data-item="${f.item.id}"`)); assert.match(html, /data-at=/)
    assert.match(html, /tabindex="-1"/); assert.match(html, /id="item-error"[^>]+role="alert"/)
    if (f.item.state !== 'done' && f.item.type !== 'feature') assert.match(html, /name="comment" rows="1" maxlength="4000"/)
    if (f.item.state !== 'done') assert.match(html, /data-discard=/)
  }
})
test('approval reading order is title, lead, proof, consequence, entries, background', () => {
  const html = render('approval-long')
  const at = ['id="dialog-title"', 'class="text-lead"', 'class="detail-proof', 'id="detail-consequence"', 'class="detail-changes"', 'aria-label="Background"'].map(s => html.indexOf(s))
  assert.ok(at.every(x => x >= 0)); assert.deepEqual(at, [...at].sort((a, b) => a - b))
  assert.match(html, /pull request 12/); assert.match(html, /value="approved" aria-describedby="detail-consequence"/)
  assert.match(html, /value="sent back"/); assert.equal((html.match(/class="entry-fold"/g) || []).length, 6)
})
test('proof opens inside the app; missing and preview-only states have distinct objects', () => {
  const tall = render('approval-tall')
  assert.match(tall, /data-proof aria-label="View screenshot full screen"/)
  assert.ok(!/<a[^>]+href="\/design\/assets/.test(tall))
  assert.match(render('approval-preview'), /class="preview-tile"/)
  assert.match(render('approval-missing'), /data-request-proof/)
  assert.match(render('approval-no-computer'), /No computer has this project yet, so the merge would fail/)
})
test('decisions preserve option values, recommendations, notes and quiet custom answer', () => {
  const html = render('decision-four')
  assert.equal((html.match(/data-option=/g) || []).length, 4)
  assert.equal((html.match(/value="decided"/g) || []).length, 5)
  assert.match(html, /Recommended/); assert.match(html, /<small>/)
  assert.match(html, /<details class="own-answer">/); assert.match(html, /class="dialog-actions" hidden/)
  assert.match(render('decision-draft'), /class="own-answer" open/)
  assert.match(render('decision-empty'), /No options have been proposed/)
})
test('steps stay fully visible, offer local ticks, clear destinations and copyable commands', () => {
  const html = render('do-six')
  assert.equal((html.match(/data-step=/g) || []).length, 6)
  assert.equal((html.match(/data-copy aria-label="Copy command"/g) || []).length, 2)
  assert.ok(!html.includes('entry-fold')); assert.match(html, /Kept only on this device/)
  assert.match(html, /value="done"/); assert.match(html, /href="https:\/\/example.com\/garden\/catalogue"/)
})
test('feature states, pause, failure and start availability use the shared renderer', () => {
  for (const state of ['queued', 'flight', 'parked']) {
    const html = render('feature-' + state)
    assert.match(html, /class="state-picture/); assert.match(html, /aria-current="step"/)
    assert.match(html, /What an agent will do/); assert.match(html, /Last run/)
  }
  assert.match(render('feature-queued'), /value="start"/)
  assert.ok(!render('feature-paused').includes('value="start"'))
  assert.match(render('feature-paused'), /Agents are paused/)
  assert.match(render('feature-unserved'), /add an agent/)
  assert.match(render('feature-failed'), /data-retry="9"/)
  assert.match(render('feature-failed'), /A reference image was unavailable/)
})
test('completed items lead with outcome and answer, retain date and existing Undo availability', () => {
  for (const [name, f] of Object.entries(fixtures).filter(([, f]) => f.item?.state === 'done')) {
    const html = render(name)
    assert.ok(html.indexOf('detail-outcome') < html.indexOf('id="dialog-title"'))
    assert.match(html, /Your answer/); assert.match(html, /14 Jun/)
    if (!f.context.run?.note) assert.match(html, /value="reopen"/)
    assert.ok(!html.includes('data-discard=')); assert.ok(!html.includes('name="comment"'))
  }
})
test('metadata covers deferred, idle, due, blockers and safely escaped authors', () => {
  assert.match(render('approval-deferred'), /data-back=/)
  assert.match(render('approval-idle'), /26 days/)
  assert.match(render('approval-overdue'), /Overdue/); assert.match(render('approval-overdue'), /Holds up/)
  const f = fixtures['approval-short'], html = itemDetail({ ...f.item, title: '<script>bad</script>', links: [{ url: 'javascript:alert(1)', label: 'bad' }] }, { ...f.context, author: '<img>' })
  assert.ok(!html.includes('<script>')); assert.ok(!html.includes('<img>')); assert.ok(!html.includes('href="javascript:'))
})
test('project heads contain standing and repositories but leave counts to the four existing figures', () => {
  const f = fixtures.project, html = projectHead(f.project, f.context)
  assert.match(html, /project-standing/); assert.match(html, /Repositories and sources/); assert.ok(!html.includes('project-state-picture'))
  assert.ok(!html.includes('Queued')); assert.ok(!html.includes('In flight')); assert.ok(!html.includes('Parked'))
  assert.deepEqual(Array.from({ length: 9 }, (_, n) => inkIndex(n)), [1, 2, 3, 4, 5, 6, 7, 1, 2])
})
test('long titles use a smaller role, while all original words remain in the DOM', () => {
  assert.equal(fixtures['approval-long-title'].item.title.length, 200)
  assert.match(render('approval-long-title'), /detail-sheet title-long/)
  const html = render('approval-long')
  for (const sentence of ['The earlier catalogue put the full description before the growing window.', 'The review includes']) assert.ok(html.includes(sentence))
})
test('app and gallery use one renderer and one presentation interaction module', () => {
  for (const path of ['src/app.js', 'design/gallery.js']) {
    const source = readFileSync(path, 'utf8')
    assert.match(source, /from ['"].*detail.js['"]/); assert.match(source, /installDetailUI/)
  }
  const app = readFileSync('src/app.js', 'utf8')
  assert.match(app, /function mountDetail\(kept\)/); assert.match(app, /form.dataset.at === i.updated_at/)
  assert.ok(!readFileSync('src/detail.js', 'utf8').includes('document.'))
})
test('all seven mineral text inks clear 4.5:1 on both app backgrounds', () => {
  const css = readFileSync('public/tokens.css', 'utf8')
  const luminance = hex => [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, k) => n + v * [.2126, .7152, .0722][k], 0)
  for (const [mode, bg] of [['light', '#FAFCFE'], ['dark', '#17242F']]) {
    const block = css.match(mode === 'light' ? /:root,\[data-mode=light\]\{([^}]+)/ : /\[data-mode=dark\]\{([^}]+)/)[1]
    for (const [, ink] of block.matchAll(/--project-\d-text:(#[A-Fa-f0-9]{6})/g)) {
      const a = luminance(ink), b = luminance(bg)
      assert.ok((Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5, `${mode} ${ink}`)
    }
  }
})
test('a to-do without supplied steps still presents one local working check', () => {
  const f = fixtures['do-six'], html = itemDetail({ ...f.item, steps: [] }, f.context)
  assert.equal((html.match(/data-step=/g) || []).length, 1)
  assert.match(html, /Kept only on this device/)
})
test('option notes cannot create nested buttons or interactive markup', () => {
  const f = fixtures['decision-four']
  const html = itemDetail({ ...f.item, options: [{ label: 'Use the preview', note: 'Try `npm run preview` and <button>ignore this</button>.' }] }, f.context)
  const choice = html.match(/<button class="choice"[^]*?<\/button>/)[0]
  assert.equal((choice.match(/<button/g) || []).length, 1)
  assert.match(choice, /&#60;button&#62;/)
})


test('category appears in the crumb and one facts select with existing save identity', () => {
  const base = fixtures['approval-short']
  for (const [category, label] of [['', 'None'], ['bug', 'Bug'], ['new', 'New feature'], ['improvement', 'Improvement'], ['upkeep', 'Upkeep']]) {
    const html = itemDetail({ ...base.item, category }, base.context)
    assert.equal((html.match(/data-category=/g) || []).length, 1)
    assert.ok(html.includes(`data-category="${base.item.id}"`))
    assert.ok(html.includes(`<option value="${category}" selected>${label}</option>`))
    assert.equal((html.match(/<option /g) || []).length, 5)
    if (category) assert.ok(html.includes(`data-crumb-category> · ${label}</span>`))
    else assert.match(html, /data-crumb-category hidden/)
  }
})
test('source headings are not repeated by generated section labels', () => {
  for (const [name, heading] of [['approval-long', 'What changes'], ['approval-long', 'Background'], ['do-six', 'Background']]) {
    const html = render(name)
    assert.equal((html.match(new RegExp(`<h3[^>]*>${heading}</h3>`, 'g')) || []).length, 1, name + ' ' + heading)
  }
})
test('Full size follows the unobstructed picture and consequence stays in the reading block', () => {
  const html = render('approval-short'), footer = html.slice(html.indexOf('<footer'))
  assert.match(html, /<img[^>]+><\/button><button[^>]+class="proof-full"[^>]+>Full size<svg/)
  assert.ok(!html.includes('proof-expand'))
  assert.equal((html.match(/data-proof /g) || []).length, 2)
  assert.ok(!html.includes('proof-caption'))
  assert.ok(!footer.includes('consequence-jump')); assert.ok(!footer.includes('<a '))
  assert.match(html, /class="detail-review"[^]*?class="proof-stage"[^]*?class="detail-consequence"/)
})
test('state picture owns state submissions; Start and Done are the only footer controls', () => {
  for (const state of ['queued', 'flight', 'parked']) {
    const html = render('feature-' + state), footer = html.slice(html.indexOf('<footer'))
    for (const s of ['queued', 'flight', 'parked']) assert.ok(html.includes(`class="state-choice" value="${s}" aria-pressed="${s === state}"`))
    assert.ok(!/value="(?:queued|flight|parked)"/.test(footer))
    if (state === 'queued') assert.match(footer, /class="button secondary" value="done"/)
    else assert.match(footer, /class="button" value="done"/)
  }
})
test('closed items use an answer quotation and keep the original request folded', () => {
  const html = render('done-decide-decided')
  assert.match(html, /<blockquote class="detail-answer" aria-label="Your answer">/)
  assert.match(html, /<details class="original-request"><summary>/)
  assert.ok(html.indexOf('detail-answer') < html.indexOf('original-request'))
})
test('Defer and Drop share a group with unchanged attributes and word dates', () => {
  const html = render('approval-short')
  assert.match(html, /class="detail-later"><div class="defer-actions">[^]*?data-defer="3" data-days="1"[^]*?data-discard="3"/)
  const deferred = render('feature-idle')
  assert.match(deferred, /Deferred until 1 Oct/); assert.ok(!deferred.includes('2026-10-01'))
  assert.equal(dayWords('2026-07-01'), '1 Jul')
})

test('all seven head fields clear 7:1 and filled state labels clear 4.5:1', () => {
  const css = readFileSync('public/tokens.css', 'utf8')
  const rgb = hex => [1, 3, 5].map(n => parseInt(hex.slice(n, n + 2), 16))
  const lum = values => values.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, k) => n + v * [.2126, .7152, .0722][k], 0)
  const contrast = (a, b) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05)
  for (const [mode, bg, text, mix] of [['light', '#FAFCFE', '#172A38', .12], ['dark', '#17242F', '#F4F7FA', .18]]) {
    const block = css.match(mode === 'light' ? /:root,\[data-mode=light\]\{([^}]+)/ : /\[data-mode=dark\]\{([^}]+)/)[1]
    for (const [, index, ink] of block.matchAll(/--project-(\d)-ink:(#[A-Fa-f0-9]{6})/g)) {
      const field = rgb(ink).map((v, n) => v * mix + rgb(bg)[n] * (1 - mix))
      assert.ok(contrast(rgb(text), field) >= 7, `${mode} field ${index}`)
      assert.ok(contrast(rgb(mode === 'dark' || index === '4' ? '#17242F' : '#FAFCFE'), rgb(ink)) >= 4.5, `${mode} filled state ${index}`)
    }
  }
})


test('to-do note and hand action follow the startable capability', () => {
  const ready = render('do-startable'), unserved = render('do-unserved')
  assert.match(ready, /placeholder="Note, or what an agent should do"/)
  assert.match(ready, /data-comment-label>Note, or what an agent should do/)
  assert.match(ready, /value="done">Mark done[^]*?value="hand">Hand to an agent/)
  assert.match(unserved, /placeholder="Note, optional"/)
  assert.ok(!unserved.includes('value="hand"'))
  const draft = itemDetail(fixtures['do-startable'].item, { ...fixtures['do-startable'].context, draft: 'Check the source first.' })
  assert.match(draft, />Check the source first\.<\/textarea>/)
})
test('handed work quotes the request once before its state and run', () => {
  for (const name of ['handover-waiting', 'handover-taken', 'handover-failed']) {
    const html = render(name), comment = fixtures[name].item.comment
    assert.equal(html.split(comment).length - 1, 1, name)
    assert.match(html, /aria-label="What you asked for"><h3[^>]*>What you asked for<\/h3><blockquote/)
    assert.ok(html.indexOf('handover-request') < html.indexOf('class="state-picture'))
    assert.ok(html.indexOf('handover-request') < html.indexOf('Last run'))
    const footer = html.slice(html.indexOf('<footer'))
    assert.ok(!footer.includes('value="start"'))
    assert.equal(footer.includes('value="back"'), name !== 'handover-taken')
    if (name !== 'handover-taken') assert.match(footer, /value="back">Take it back[^]*?value="done">Done/)
    else assert.match(footer, /value="done">Done/)
    assert.ok(!html.includes('value="queued"')); assert.ok(!html.includes('value="flight"')); assert.ok(!html.includes('value="parked"'))
  }
  assert.match(render('handover-failed'), /data-retry="23"/)
})
test('taken is an explicit capability, not a guess from starting or run state', () => {
  const f = fixtures['handover-waiting']
  assert.ok(!itemDetail(f.item, { ...f.context, taken: true, starting: false }).includes('value="back"'))
  assert.ok(itemDetail(f.item, { ...f.context, taken: false, starting: true }).includes('value="back"'))
  const app = readFileSync('src/app.js', 'utf8')
  assert.match(app.slice(app.indexOf('function itemDetail'), app.indexOf('function mountDetail')), /taken: taken\(i\)/)
})
test('unknown consequences leave no heading, filler or dangling description', () => {
  for (const name of ['approval-plain', 'approval-tall', 'approval-preview', 'approval-missing']) {
    const html = render(name)
    assert.ok(!html.includes('This item will be marked approved.'))
    assert.ok(!html.includes('id="detail-consequence"'), name)
    assert.ok(!html.includes('aria-describedby="detail-consequence"'), name)
  }
  assert.match(render('approval-short'), /id="detail-consequence"/)
  assert.match(render('approval-no-computer'), /id="detail-consequence"/)
})
test('hand-over request text stays escaped and settings is a standalone destination', () => {
  const f = fixtures['handover-waiting']
  const html = itemDetail({ ...f.item, comment: '<script>Keep all notes.</script>' }, f.context)
  assert.ok(!html.includes('<script>')); assert.match(html, /&#60;script&#62;Keep all notes/)
  assert.match(render('feature-unserved'), /<a class="destination" href="#settings">Settings<\/a>/)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { addMissingStyles } from '../src/styles.js'

const good = { cssRules: [1] }, empty = { cssRules: [] }
const page = links => {
  const added = []
  return { added, head: { append: l => added.push(l.href) }, createElement: () => ({}), querySelectorAll: () => links.map(([href, sheet]) => ({ getAttribute: () => href, sheet })) }
}

test('an old page gets the stylesheet it lacks, a failed one is tried again, and a good page is left alone', () => {
  const all = ['/app.css', '/detail.css']
  const pages = [page([['/app.css', good]]), page([['/app.css', good], ['/detail.css', null]]), page([['/app.css', good], ['/detail.css', empty]]), page([['/app.css', good], ['/detail.css', good]])]
  for (const p of pages) addMissingStyles(p, all)
  assert.deepEqual(pages.map(p => p.added), [['/detail.css'], ['/detail.css'], ['/detail.css'], []])
})

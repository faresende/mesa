import test from 'node:test'
import assert from 'node:assert/strict'
import { command, find } from '../src/search.js'

const all = {
  projects: [{ id: 'bakery', name: 'Bakery', stand: 'The café page is live' }, { id: 'garden', name: 'Garden', stand: '' }],
  items: [
    { id: 1, project_id: 'bakery', type: 'do', state: 'open', title: 'Send the opening hours' },
    { id: 2, project_id: 'garden', type: 'feature', state: 'queued', title: 'Opening hours on the map' },
    { id: 3, project_id: 'garden', type: 'do', state: 'done', title: 'Pay for the opening' },
    { id: 4, project_id: 'archived', type: 'do', state: 'open', title: 'Old opening' },
  ],
}
const ids = (query, scope) => find(all, query, scope).map(x => x.id)

test('search needs every word, looks in the project name and leaves archived projects out', () => {
  assert.deepEqual(ids('opening', 'open'), [1])
  assert.deepEqual(ids('bakery hours', 'open'), [1])
  assert.deepEqual(ids('garden hours', 'open'), [])
  assert.deepEqual(ids('opening', 'agents'), [2])
  assert.deepEqual(ids('opening', 'closed'), [3])
})
test('accents and capitals do not matter', () => assert.deepEqual(ids('CAFE', 'projects'), ['bakery']))
test('a key is a shortcut only outside a field and without another key held', () => {
  const press = (key, more) => command({ key, target: { closest: () => null }, ...more })
  assert.equal(press('/'), 'search')
  assert.equal(press('d', { metaKey: true }), null)
  assert.equal(press('j', { target: { closest: () => ({}) } }), null)
})

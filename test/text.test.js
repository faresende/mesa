import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseText, renderBlocks, inline, runIn, foldableEntries, webURL, prose } from '../src/text.js'
import { fixtures, longApproval } from '../design/fixtures.js'
const decode = text => text.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
// Abbreviated addresses expose the exact source in their title; only labels shorten.
const visible = html => decode(html.replace(/<a class="inline-link short-address"[^>]*title="([^"]*)"[^>]*>[^]*?<\/a>/g, '$1').replace(/<[^>]*>/g, ' '))
const content = blocks => blocks.map(b => b.type === 'command' ? b.text + (b.after || '') : b.source).join('')
const words = text => text.match(/[\p{L}\p{N}]+/gu) || []
const counts = text => words(text).reduce((map, word) => map.set(word, (map.get(word) || 0) + 1), new Map())

test('every source character survives parsing, including whitespace, fence labels and list markers', () => {
  const inputs = ['', '\n  \n', longApproval, '## A heading\n\n1) First: some words\n   continuation\n2) Next: more\n\n```sh\necho "hello"\n```\n', 'One paragraph.\nApproving releases this.\n\nA final note.', ...Object.values(fixtures).filter(f => f.item).flatMap(f => [f.item.detail, ...f.item.steps])]
  for (const text of inputs) assert.equal(parseText(text).map(b => b.source).join(''), text)
})
test('every content word remains accessible; exactly fence language syntax is excluded', () => {
  const cases = [longApproval, '## **Heading**\n\nWords <script> x & y.\n\nRecommendations:\n1. Short title: keep all of these words.\n2. Another title: include `value` and **strong words**.\n\n```shell\necho hello\n```', ...Object.values(fixtures).filter(f => f.item).flatMap(f => [f.item.detail, ...f.item.steps])]
  for (const text of cases) {
    const blocks = parseText(text), output = counts(visible(renderBlocks(blocks, { folds: foldableEntries(blocks) })))
    // Ordered markers are rendered as hanging, zero-padded numerals; all other words retain their counts.
    const source = counts(content(blocks).replace(/^\s*\d+[.)]\s/gm, ''))
    for (const [word, n] of source) assert.ok((output.get(word) || 0) >= n, `Missing ${word} in ${text.slice(0, 60)}`)
  }
})
test('recognises lead, headings, both lists, run-ins and consequences', () => {
  const blocks = parseText('A short lead.\n\n## Changes\n1. One title: an explanation\n2. Two title: another explanation\n\nDetails:\n- A bullet\n- A second bullet\n\nIf you approve, this ships.\n\nBackground text.')
  assert.deepEqual(blocks.filter(b => b.type !== 'space').map(b => b.type), ['lead', 'heading', 'list', 'heading', 'list', 'consequence', 'paragraph'])
  assert.equal(blocks.find(b => b.type === 'list').entries.length, 2)
  assert.deepEqual(runIn('Which seeds grow here: only the winter varieties.'), { title: 'Which seeds grow here:', body: ' only the winter varieties.' })
  assert.equal(runIn('These are far too many words to use as one run in title: body'), null)
  assert.equal(runIn('https://example.com'), null)
})
test('a first sentence over 160 characters stays body text, without a manufactured lead', () => {
  const text = fixtures['approval-plain'].item.detail, blocks = parseText(text)
  assert.equal(text.length, 900)
  assert.equal(blocks[0].type, 'paragraph'); assert.ok(!blocks.some(b => b.type === 'lead'))
  assert.equal(blocks.map(b => b.source).join(''), text)
})
test('unstructured two lines and unbroken words remain intact', () => {
  for (const text of ['One line\nSecond line', 'a'.repeat(900), '**bold** and `literal`']) assert.equal(parseText(text).map(b => b.source).join(''), text)
})
test('escapes content and attributes; only HTTP(S) addresses become links', () => {
  const html = inline('<img src=x onerror=alert(1)> **safe & sound** `a<b` https://example.com/a?x=1&y=2. javascript:alert(1) data:text/html,hi')
  assert.ok(!html.includes('<img')); assert.ok(!html.includes('href="javascript:')); assert.ok(!html.includes('href="data:'))
  assert.ok(html.includes('<strong>safe &#38; sound</strong>')); assert.ok(html.includes('<code>a&#60;b</code>'))
  assert.equal((html.match(/<a /g) || []).length, 1)
  assert.ok(html.includes('href="https://example.com/a?x=1&#38;y=2"'))
  assert.equal(webURL('javascript:alert(1)'), null); assert.equal(webURL('/relative'), null)
})
test('commands retain exact contents and their copy controls; inline code remains code', () => {
  const blocks = parseText('```sh\nprintf "<hello>"\n```\n\nUse `value` or `npm run check`.', { lead: false })
  const html = renderBlocks(blocks)
  assert.equal(blocks[0].text, 'printf "<hello>"\n')
  assert.equal((html.match(/data-copy/g) || []).length, 2)
  assert.equal(blocks[0].language, 'sh'); assert.ok(!html.includes('command-language')); assert.ok(!/>sh</.test(html))
})
test('folding has a length threshold and never conceals commands, questions or consequences', () => {
  const blocks = parseText(longApproval), folds = foldableEntries(blocks)
  assert.equal(folds.size, 6)
  assert.equal(foldableEntries(parseText('1. Title: short\n2. Two: short\n3. Three: short')).size, 0)
  const long = 'Long explanation '.repeat(30)
  const safe = parseText(`1. Question: ${long}?\n2. Command: ${long}\`npm run test\`\n3. Approving: ${long}`)
  assert.equal(foldableEntries(safe).size, 0)
  const html = renderBlocks(blocks, { folds }); assert.equal((html.match(/<details/g) || []).length, 6)
  assert.match(html, /<p class="text-consequence">Approving/)
})
test('source preservation holds for mixed punctuation and incomplete Markdown', () => {
  let seed = 7
  const atoms = ['plain ', '\n', '\n\n', '## title\n', '1. entry: words\n', '- point\n', '`unterminated', '**bold** ', '<&>', '```sh\ncommand\n```\n']
  for (let n = 0; n < 100; n++) {
    let input = ''
    for (let k = 0; k < 15; k++) { seed = (seed * 1664525 + 1013904223) >>> 0; input += atoms[seed % atoms.length] }
    assert.equal(parseText(input).map(b => b.source).join(''), input)
  }
})
test('single-line fences and closing-fence suffixes retain every word', () => {
  const text = '```echo hello``` keep this suffix\n\n```sh\necho world\n``` and this suffix\n'
  const blocks = parseText(text), html = renderBlocks(blocks), output = counts(visible(html))
  assert.equal(blocks.map(b => b.source).join(''), text)
  for (const [word, n] of counts(content(blocks))) assert.ok(output.get(word) >= n, word)
  assert.equal((html.match(/data-copy/g) || []).length, 2)
})
test('bold run-in labels are recognised without swallowing their explanation', () => {
  assert.deepEqual(runIn('**Keep the date first:** the date stays visible.'), { title: '**Keep the date first:**', body: ' the date stays visible.' })
})
test('consequences remain distinct for common approval wording', () => {
  for (const text of ['Approving ships this.', 'Saying yes accepts the plan.', 'If you approve, the page goes live.', 'Once merged, the preview is published.', 'On approval, the task resumes.', 'After approval, the task resumes.', 'If approved, it ships.']) {
    assert.equal(parseText(text)[0].type, 'consequence', text)
  }
})


test('short opening sentences are promoted intact and long remainder stays in body', () => {
  const text = 'Ready for review. ' + 'Keep the complete explanation. '.repeat(20)
  const blocks = parseText(text)
  assert.equal(blocks[0].text, 'Ready for review.')
  assert.equal(blocks[1].type, 'paragraph')
  assert.equal(blocks.map(b => b.source).join(''), text)
})
test('step run-ins flow inline; entry titles lose only the trailing colon', () => {
  const step = prose('Open the catalogue: visit https://example.com/garden/catalogue and choose the draft.', { flow: true })
  assert.match(step, /<strong class="run-in">Open the catalogue:<\/strong> visit <span class="address">/)
  assert.match(step, /example.com\/…\/catalogue/)
  assert.match(step, /title="https:\/\/example.com\/garden\/catalogue"/)
  assert.match(step, /data-copy-url="https:\/\/example.com\/garden\/catalogue"/)
  assert.match(step, /<\/span> and choose the draft\./)
  assert.ok(!step.includes('entry-title'))
  const entry = prose('1. **Keep the date first:** the date stays visible.')
  assert.match(entry, /class="entry-title"><strong>Keep the date first<\/strong><\/strong>/)
  assert.match(entry, /class="entry-explanation">the date stays visible/)
})
test('a standalone section label and a section run-in become real headings', () => {
  assert.match(prose('Background:\nThe previous edition.'), /^<h3 class="text-heading">Background<\/h3>/)
  assert.match(prose('Background: the previous edition.'), /^<h3 class="text-heading">Background<\/h3><p/)
})


test('only running addresses are marked as sentence references', () => {
  assert.match(inline('Read https://example.com/garden/catalogue and compare.'), /short-address" data-inline-reference/)
  assert.ok(!inline('https://example.com/garden/catalogue').includes('data-inline-reference'))
})
test('address punctuation stays next to the link and before the copy icon', () => {
  const html = inline('Read https://example.com/garden/catalogue.')
  assert.match(html, /<\/a><span class="address-punctuation">\.<\/span><button/)
  assert.match(html, /data-copy-url="https:\/\/example.com\/garden\/catalogue"/)
  assert.ok(!html.endsWith('</span>.'))
})


test('adjacent bare addresses remain standalone; bold links inherit sentence context', () => {
  assert.ok(!inline('https://example.com/one https://example.com/two').includes('data-inline-reference'))
  assert.match(inline('Read **https://example.com/one** first.'), /short-address" data-inline-reference/)
})

/* Offline browser checks. Uses an already installed playwright-core via NODE_PATH,
   like check.cjs; installs nothing. MESA_WEBKIT=1 also checks WebKit. */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { chromium, webkit } = require('playwright-core')
const root = path.resolve(__dirname, '..')
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const failures = [], captures = []
let browser
async function check(engine, base) {
  browser = await (engine === 'webkit' ? webkit : chromium).launch(engine === 'webkit' ? {} : { channel: 'chrome' })
  const profiles = [{ width: 320, height: 700 }, { width: 466, height: 678, duo: 'closed' }, { width: 951, height: 669, duo: 'open' }]
  for (const profile of profiles) {
    const context = await browser.newContext({ viewport: profile, reducedMotion: 'reduce' })
    await context.route('**/*', async route => {
      const address = new URL(route.request().url())
      if (address.origin !== base) { failures.push('External request: ' + address.href); return route.abort() }
      try {
        const file = path.resolve(root, '.' + address.pathname)
        if (!file.startsWith(root + path.sep)) throw new Error('Outside repository')
        await route.fulfill({ status: 200, contentType: mime[path.extname(file)] || 'application/octet-stream', body: await fs.readFile(file) })
      } catch { await route.fulfill({ status: 404, body: '' }) }
    })
    const page = await context.newPage(); page.setDefaultTimeout(5000)
    page.on('pageerror', error => failures.push(error.message))
    const goto = async (state, mode = 'light') => {
      await page.goto(`${base}/design/run.html?state=${state}&mode=${mode}${profile.duo ? '&duo=' + profile.duo : ''}`)
      await page.waitForFunction(() => window.galleryReady)
      if (state !== 'closed') await page.waitForFunction(() => document.querySelector('.run-status')?.textContent !== 'Checking Outpost…')
    }
    for (const mode of ['light', 'dark']) for (const state of ['closed', 'ready', 'locked', 'running', 'hidden', 'finished', 'failed']) {
      await goto(state, mode)
      if (state === 'ready') await page.waitForFunction(() => !document.querySelector('.run-main').disabled)
      if (['running', 'hidden', 'finished'].includes(state)) await page.waitForFunction(() => document.querySelector('.run-output')?.textContent)
      const geometry = await page.evaluate(() => {
        const form = document.querySelector('#item-form'), panel = form.querySelector('.run-panel')
        const targets = [...form.querySelectorAll('.command-block button, .run-panel select, .run-panel input, .run-panel a')].filter(el => el.checkVisibility()).map(el => ({ text: el.textContent, width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height }))
        return { width: innerWidth, doc: document.documentElement.scrollWidth, form: form.scrollWidth, client: form.clientWidth, panel: panel && { scroll: panel.scrollWidth, width: panel.clientWidth }, targets }
      })
      assert.ok(geometry.doc <= geometry.width + 1, JSON.stringify({ state, profile, geometry }))
      assert.ok(geometry.form <= geometry.client + 1, JSON.stringify({ state, profile, geometry }))
      assert.ok(!geometry.panel || geometry.panel.scroll <= geometry.panel.width + 1, JSON.stringify({ state, profile, geometry }))
      for (const target of geometry.targets) assert.ok(target.width >= 43.9 && target.height >= 43.9, JSON.stringify({ state, profile, target }))
      if (state !== 'closed') await page.locator('.run-panel').scrollIntoViewIfNeeded()
      const capture = `design/out/run/${engine}-${profile.width}-${mode}-${state}.png`
      await page.screenshot({ path: path.join(root, capture) }); captures.push(capture)
    }
    await goto('ready')
    assert.equal(await page.evaluate(() => runGallery.starts()), 0, 'Opening never starts')
    await page.locator('.run-main').click()
    await page.waitForFunction(() => document.querySelector('.run-output')?.textContent.includes('<img'))
    assert.equal(await page.evaluate(() => runGallery.starts()), 1)
    assert.equal(await page.locator('.run-output img').count(), 0)
    assert.equal(await page.locator('[data-step]').getAttribute('aria-checked'), 'false')
    await page.evaluate(() => runGallery.redraw())
    await page.waitForFunction(() => document.querySelector('.run-output')?.textContent.includes('<img'))
    assert.equal(await page.evaluate(() => runGallery.starts()), 1, 'Redraw never starts')
    await page.locator('[data-run]').click(); assert.equal(await page.locator('.run-panel').count(), 0)
    assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-run')), true)
    await page.locator('[data-run]').click()
    await page.waitForFunction(() => document.querySelector('.run-output')?.textContent.includes('<img'))
    await page.evaluate(() => runGallery.failNext(401))
    await page.waitForFunction(() => document.querySelector('.run-main')?.textContent === 'Unlock with your passkey' && !document.querySelector('.run-main').disabled)
    assert.ok((await page.locator('.run-output').textContent()).includes('<img'), '401 retains output')
    await page.locator('.run-main').click()
    await page.waitForFunction(() => document.querySelector('.run-main').hidden)
    assert.equal(await page.evaluate(() => runGallery.starts()), 1, 'Unlock never starts')
    await page.evaluate(() => { runGallery.item.steps = ['```sh on Studio\nls bakery\n```']; runGallery.redraw() })
    await page.waitForFunction(() => !document.querySelector('.run-panel'))
    await goto('hidden')
    await page.waitForFunction(() => document.querySelector('.run-reply input')?.type === 'password')
    await page.locator('.run-reply input').fill('garden reply'); await page.locator('.run-reply input').press('Enter')
    await page.waitForFunction(() => document.querySelector('.run-output')?.textContent.includes('(hidden)'))
    assert.equal(await page.locator('.run-reply input').inputValue(), '')
    assert.equal(await page.evaluate(() => window.gallerySubmits || 0), 0)
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('.run-clock')?.textContent.startsWith('Stopped'))
    await page.getByRole('button', { name: 'Run again', exact: true }).focus()
    for (let n = 0; n < 5; n++) await page.keyboard.down('Enter')
    await page.waitForFunction(() => !document.querySelector('.run-main').hidden)
    await page.locator('.run-main').focus(); for (let n = 0; n < 5; n++) await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    assert.equal(await page.evaluate(() => runGallery.starts()), 0, 'Holding Enter on Run again never starts')
    await page.locator('.run-main').click()
    await page.waitForFunction(() => runGallery.starts() === 1)
    await goto('locked')
    await page.waitForFunction(() => !document.querySelector('.run-main').disabled)
    await page.locator('.run-main').click()
    await page.waitForFunction(() => document.querySelector('.run-main')?.textContent === 'Run on Studio' && !document.querySelector('.run-main').disabled)
    assert.equal(await page.evaluate(() => runGallery.starts()), 0)
    await goto('ready')
    await page.evaluate(() => runGallery.loseNextStart())
    await page.locator('.run-main').dblclick()
    await page.waitForFunction(() => document.querySelector('.run-status')?.textContent.includes('may have started'))
    assert.equal(await page.evaluate(() => runGallery.starts()), 1, 'Double tap never duplicates a lost start')
    await page.locator('[data-run]').click(); await page.locator('[data-run]').click()
    await page.waitForFunction(() => document.querySelector('.run-status')?.textContent.includes('may have started'))
    assert.equal(await page.evaluate(() => runGallery.starts()), 1)
    await context.close()
    console.log(`Passed ${engine} ${profile.width}×${profile.height}, both modes and interactions`)
  }
  await browser.close(); browser = null
}
;(async () => {
  try {
    await fs.mkdir(path.join(root, 'design/out/run'), { recursive: true })
    const base = 'https://mesa.example.com'
    await check('chromium', base)
    if (process.env.MESA_WEBKIT === '1') await check('webkit', base)
    assert.deepEqual(failures, [])
  } catch (error) { failures.push(error.stack); process.exitCode = 1 }
  finally {
    await browser?.close()
    await fs.writeFile(path.join(root, 'design/out/run/report.json'), JSON.stringify({ failures, captures }, null, 2))
    console.log(failures.length ? failures.join('\n') : `Passed; ${captures.length} screenshots in design/out/run`)
  }
})()

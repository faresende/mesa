import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, cpSync, symlinkSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'

test('build opts in with an exact origin, stays unchanged when unset, and rejects non-origins', () => {
  const root = resolve(import.meta.dirname, '..'), temp = mkdtempSync(join(tmpdir(), 'mesa-run-build-'))
  try {
    cpSync(join(root, 'build.js'), join(temp, 'build.js')); cpSync(join(root, 'package.json'), join(temp, 'package.json'))
    cpSync(join(root, 'src'), join(temp, 'src'), { recursive: true }); mkdirSync(join(temp, 'public'))
    cpSync(join(root, 'public/index.html'), join(temp, 'public/index.html')); symlinkSync(join(root, 'node_modules'), join(temp, 'node_modules'), 'dir')
    const build = outpost => {
      const env = { ...process.env, SUPABASE_URL: 'https://example.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'x' }
      delete env.OUTPOST_URL
      if (outpost !== undefined) env.OUTPOST_URL = outpost
      return spawnSync(process.execPath, ['build.js'], { cwd: temp, env, encoding: 'utf8' })
    }
    let result = build(); assert.equal(result.status, 0, result.stderr)
    const original = readFileSync(join(temp, 'public/_headers'), 'utf8')
    assert.match(original, /connect-src https:\/\/example\.supabase\.co;/)
    assert.doesNotMatch(original, /outpost/)
    for (const origin of ['https://outpost.example.com', 'https://outpost.example.com:8443', 'http://localhost:3001', 'http://127.0.0.1:3001']) {
      result = build(origin); assert.equal(result.status, 0, result.stderr)
      assert.equal(readFileSync(join(temp, 'public/_headers'), 'utf8'), original.replace('connect-src https://example.supabase.co;', `connect-src https://example.supabase.co ${origin};`))
      assert.ok(readFileSync(join(temp, 'public/app.js'), 'utf8').includes(origin))
    }
    for (const value of ['https://outpost.example.com/', 'https://outpost.example.com/path', 'https://outpost.example.com?x=1', 'https://outpost.example.com#', 'https://u:p@outpost.example.com', 'https://*.example.com', 'https://outpost.example.com;', "https://outpost.example.com'", 'http://outpost.example.com', 'http://127.0.0.2', 'http://localhost.example.com', 'ws://localhost', '//outpost.example.com', 'not an address', ' https://outpost.example.com', 'https://outpost.example.com\n', 'https://outpost.example.com; https://other.example.com']) {
      result = build(value); assert.notEqual(result.status, 0, value); assert.match(result.stderr, /OUTPOST_URL must be a bare https origin/, value)
    }
    assert.ok(!JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts.dev.includes('OUTPOST_URL='), 'dev inherits the optional environment instead of overriding it')
  } finally { rmSync(temp, { recursive: true, force: true }) }
})

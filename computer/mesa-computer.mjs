#!/usr/bin/env node
// Lets this computer pick up work from Mesa. It only asks: nothing here can be reached from outside.
//   node computer/mesa-computer.mjs setup    asks for the token, checks it, and starts at every login (macOS)
//   node computer/mesa-computer.mjs          runs in this window
//   node computer/mesa-computer.mjs remove   stops it and forgets the token
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

const HOME = process.env.MESA_HOME ?? join(homedir(), '.config/mesa')
const TOKEN = join(HOME, 'token'), RUNS = join(HOME, 'runs')
const LABEL = 'mesa.computer', PLIST = join(homedir(), `Library/LaunchAgents/${LABEL}.plist`)
const KEEP_DAYS = 14
const DEPLOYS = ['*wrangler* deploy*', '*supabase* db push*', '*supabase* functions deploy*']
// The prompt goes last. Plugins and rules meant for your own sessions stay out, and the refusals hold whatever the agent decides.
// Only work you handed over with a note may deploy, because your note can ask for that.
const agent = handed => ['claude', '--permission-mode', 'auto', '--permission-prompts', 'none', '--setting-sources', 'project,local', '--settings', JSON.stringify({
  permissions: { deny: ['gh pr merge *', 'gh api *merge*', 'gh release *', 'git push *main*', 'git push *master*', 'git push *--force*', 'git push *-f *', 'git *--no-verify*', 'git *hooksPath*', '*npm publish*', ...handed ? [] : DEPLOYS].map(c => `Bash(${c})`) },
}), '-p']
const config = {
  // Asked before taking work, so a signed-out agent leaves the work to the cloud.
  check: ['claude', 'auth', 'status'],
  // What puts a repository live after an approved merge: a shell command per address, run in a fresh clone.
  deploy: {}, mergeMethod: 'squash',
  every: 15, atOnce: 2, hours: 3,
  ...JSON.parse(readFileSync(join(HOME, 'config.json'), 'utf8')),
}
const running = new Map()
const log = text => console.log(new Date().toISOString(), text)

async function ask(name, body, token) {
  const r = await fetch(`${config.url}/rest/v1/rpc/${name}`, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { apikey: config.key, 'content-type': 'application/json' }, body: JSON.stringify({ token, ...body }),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`Mesa answered ${r.status}: ${text.slice(0, 200)}`)
  return text && JSON.parse(text)
}

let checked = 0, able = false
function ready() {
  if (Date.now() - checked > 10 * 60e3) {
    checked = Date.now()
    const was = able
    try { execFileSync(config.check[0], config.check.slice(1), { stdio: 'ignore', timeout: 30000 }); able = true } catch { able = false }
    if (was !== able) log(able ? 'The agent is ready.' : 'The agent is signed out or missing, so work goes to the cloud.')
  }
  return able
}

// Merges what the owner approved and nothing else: only in this project's repositories, and only the commit they looked at.
function merge({ url, sha }, repos) {
  const [, repo, number] = url.match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/) ?? []
  const listed = repos.find(r => r.toLowerCase().replace(/\.git$/, '') === `https://github.com/${repo}`.toLowerCase())
  if (!listed) throw new Error(`Nothing was merged: ${repo ?? url} is not listed for this project on this computer.`)
  const gh = (...args) => {
    try { return JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] })) }
    catch (e) { throw new Error(`Pull request ${number} was not merged: ${String(e.stderr || e.message).trim().slice(0, 200)}`) }
  }
  const path = `repos/${repo}/pulls/${number}`, pr = gh(path)
  // A second try finds it merged, and goes on with what is left.
  if (pr.head.sha !== sha) throw new Error(`Pull request ${number} changed after you approved it, so it was not merged.`)
  if (!pr.merged) gh('-X', 'PUT', `${path}/merge`, '-f', `sha=${sha}`, '-f', `merge_method=${config.mergeMethod}`)
  return { number, listed }
}

async function report(start, error, token) {
  for (let i = 0; i < 20; i++) {
    try { return await ask('report_start', { start, error }, token) } catch (e) { log(e.message) }
    await new Promise(r => setTimeout(r, 30000))
  }
}

const tell = (start, note, token) => ask('note_start', { start, note: note.trim() }, token).catch(e => log(e.message))

// Each run gets its own fresh clone, so it never touches a folder you work in.
async function run({ start, project, items, merges = [], held_up = true, note: before, orders = [], stop }, token) {
  let error = null, note = before ? `${before} ` : ''
  try {
    const dir = join(RUNS, `${project}-${start}`)
    mkdirSync(dir, { recursive: true })
    const out = openSync(join(RUNS, `${project}-${start}.log`), 'a', 0o600)
    const finish = (command, args, cwd, ms, stoppable = true) => new Promise((resolve, reject) => {
      const p = spawn(command, args, { cwd, stdio: ['ignore', out, out], timeout: ms, ...stoppable && { signal: stop.signal } })
      p.on('error', reject)
      p.on('close', (code, signal) => code === 0 ? resolve() : reject(new Error(signal ? 'ran out of time' : `stopped with code ${code}`)))
    })
    const repos = config.projects[project]
    for (const m of merges) {
      const { number, listed } = merge(m, repos)
      note += `Merged pull request ${number}. `
      await tell(start, note, token)
      const live = config.deploy[listed]
      if (!live) continue
      // A pause does not cut a deploy in half.
      const place = join(dir, `deploy-${number}`)
      rmSync(place, { recursive: true, force: true })
      await finish('git', ['clone', '--quiet', '--', listed, place], dir, 15 * 60e3, false)
      try { await finish('sh', ['-c', live], place, 30 * 60e3, false) }
      catch (e) { throw new Error(`Pull request ${number} is merged, but putting it live failed: it ${e.message}. See ${join(RUNS, `${project}-${start}.log`)}`) }
      note += 'It is live. '
      await tell(start, note, token)
    }
    if (!held_up) throw null
    const work = join(dir, 'work')
    mkdirSync(work)
    for (const url of repos) await finish('git', ['clone', '--quiet', '--', url], work, 15 * 60e3)
    // Start on a new branch, and refuse any push to the branch that was cloned, however the command is written.
    for (const name of readdirSync(work)) {
      const git = (...args) => execFileSync('git', args, { cwd: join(work, name), encoding: 'utf8' }).trim()
      const base = git('branch', '--show-current')
      git('switch', '--quiet', '-c', `mesa/${project}-${start}`)
      writeFileSync(join(work, name, '.git/hooks/pre-push'), `#!/bin/sh\nwhile read -r _ _ ref _; do case "$ref" in ${[...new Set([base, 'main', 'master'])].map(b => `"refs/heads/${b}"`).join('|')}) echo "Mesa: open a pull request instead of pushing to this branch." >&2; exit 1;; esac; done\n`, { mode: 0o755 })
    }
    const text = `${readFileSync(new URL('prompt.md', import.meta.url), 'utf8')}\nMesa project: ${project}. The owner just answered or started these items: ${items.join(', ')}.${note && ` Already done by this computer: ${note.trim()}`}${orders.map(o => `\n\nThe owner handed over item ${o.item} with this note: ${o.note}`).join('')}`
    const cwd = repos.length === 1 ? join(work, readdirSync(work)[0]) : work
    const [program, ...args] = config.command ?? agent(orders.length > 0)
    await finish(program, [...args, text], cwd, config.hours * 3600e3)
  } catch (e) { if (e) error = /ull request|^Nothing/.test(e.message) ? e.message : `The agent ${/^(ran|stopped)/.test(e.message) ? e.message : 'could not run: ' + e.message}` }
  log(`${project} ${start}: ${note}${error ?? 'finished'}`)
  running.delete(start)
  await report(start, error, token)
}

async function loop() {
  mkdirSync(RUNS, { recursive: true })
  const token = readFileSync(TOKEN, 'utf8').trim()
  log(`Watching ${Object.keys(config.projects).join(', ')}.`)
  const own = fileURLToPath(import.meta.url), version = statSync(own).mtimeMs
  for (let last; ; await new Promise(r => setTimeout(r, config.every * 1000))) {
    // A deploy can update this program. It takes no new agents then, lets the running ones end, and whatever keeps it running starts the new one.
    const old = statSync(own).mtimeMs !== version
    if (!running.size && old) { log('Updated, so starting again.'); process.exit(0) }
    try {
      // What the owner paused is stopped here. Mesa keeps it waiting, and gives it out again when they resume.
      if (running.size) for (const id of await ask('paused_starts', { running: [...running.keys()] }, token)) { log(`${id}: paused by the owner`); running.get(id)?.stop.abort() }
      const can = ready() ? Object.keys(config.projects) : []
      const [work] = await ask('claim_start', { can, running: [...running.keys()], room: !old && running.size < config.atOnce }, token)
      if (work) { work.stop = new AbortController(); running.set(work.start, work); log(`${work.project} ${work.start}: started for items ${work.items}`); run(work, token) }
      for (const f of readdirSync(RUNS)) if (Date.now() - statSync(join(RUNS, f)).mtimeMs > KEEP_DAYS * 864e5) rmSync(join(RUNS, f), { recursive: true })
      last = null
    } catch (e) { if (last !== e.message) log(last = e.message) }
  }
}

const launchctl = (...args) => execFileSync('launchctl', args, { stdio: 'ignore' })
const stop = () => { try { launchctl('bootout', `gui/${process.getuid()}/${LABEL}`) } catch { /* it was not running */ } }

async function setup() {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const token = (await prompt.question('Paste the token Mesa showed you, then press Return: ')).trim()
  prompt.close()
  await ask('claim_start', { can: [], running: [], room: false }, token)
  writeFileSync(TOKEN, token, { mode: 0o600 })
  console.log('Mesa knows this computer.')
  if (process.platform !== 'darwin') return console.log(`Keep this running: node ${fileURLToPath(import.meta.url)}`)
  const x = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const list = a => `<array>${a.map(s => `<string>${x(s)}</string>`).join('')}</array>`
  mkdirSync(join(homedir(), 'Library/LaunchAgents'), { recursive: true })
  writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key>${list(['/usr/bin/env', 'node', fileURLToPath(import.meta.url)])}
<key>EnvironmentVariables</key><dict><key>PATH</key><string>${x(process.env.PATH)}</string></dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>
<key>StandardOutPath</key><string>${x(join(HOME, 'log.txt'))}</string>
<key>StandardErrorPath</key><string>${x(join(HOME, 'log.txt'))}</string>
</dict></plist>
`)
  stop()
  launchctl('bootstrap', `gui/${process.getuid()}`, PLIST)
  console.log('It is running, and starts again whenever you log in.')
}

const command = process.argv[2]
if (command === 'setup') await setup()
else if (command === 'remove') { stop(); for (const f of [PLIST, TOKEN]) if (existsSync(f)) rmSync(f); console.log('Stopped. Remove this computer in Mesa too.') }
else await loop()

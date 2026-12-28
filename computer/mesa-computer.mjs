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
const config = {
  // Asked before taking work, so a signed-out agent leaves the work to the cloud.
  check: ['claude', 'auth', 'status'],
  // The prompt goes last. Plugins and rules meant for your own sessions stay out, and the refusals hold whatever the agent decides.
  command: ['claude', '--permission-mode', 'auto', '--permission-prompts', 'none', '--setting-sources', 'project,local', '--settings', JSON.stringify({
    permissions: { deny: ['gh pr merge *', 'gh api *merge*', 'gh release *', 'git push *main*', 'git push *master*', 'git push *--force*', 'git push *-f *', 'git *--no-verify*', 'git *hooksPath*', '*wrangler* deploy*', '*supabase* db push*', '*supabase* functions deploy*', '*npm publish*'].map(c => `Bash(${c})`) },
  }), '-p'],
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

async function report(start, error, token) {
  for (let i = 0; i < 20; i++) {
    try { return await ask('report_start', { start, error }, token) } catch (e) { log(e.message) }
    await new Promise(r => setTimeout(r, 30000))
  }
}

// Each run gets its own fresh clone, so it never touches a folder you work in.
async function run({ start, project, items, stop }, token) {
  let error = null
  try {
    const dir = join(RUNS, `${project}-${start}`)
    mkdirSync(dir, { recursive: true })
    const out = openSync(join(RUNS, `${project}-${start}.log`), 'a', 0o600)
    const finish = (command, args, cwd, ms) => new Promise((resolve, reject) => {
      const p = spawn(command, args, { cwd, stdio: ['ignore', out, out], timeout: ms, signal: stop.signal })
      p.on('error', reject)
      p.on('close', (code, signal) => code === 0 ? resolve() : reject(new Error(signal ? 'ran out of time' : `stopped with code ${code}`)))
    })
    const repos = config.projects[project]
    for (const url of repos) await finish('git', ['clone', '--quiet', '--', url], dir, 15 * 60e3)
    // Start on a new branch, and refuse any push to the branch that was cloned, however the command is written.
    for (const name of readdirSync(dir)) {
      const git = (...args) => execFileSync('git', args, { cwd: join(dir, name), encoding: 'utf8' }).trim()
      const base = git('branch', '--show-current')
      git('switch', '--quiet', '-c', `mesa/${project}-${start}`)
      writeFileSync(join(dir, name, '.git/hooks/pre-push'), `#!/bin/sh\nwhile read -r _ _ ref _; do case "$ref" in ${[...new Set([base, 'main', 'master'])].map(b => `"refs/heads/${b}"`).join('|')}) echo "Mesa: open a pull request instead of pushing to this branch." >&2; exit 1;; esac; done\n`, { mode: 0o755 })
    }
    const text = `${readFileSync(new URL('prompt.md', import.meta.url), 'utf8')}\nMesa project: ${project}. The owner just answered or started these items: ${items.join(', ')}.`
    const cwd = repos.length === 1 ? join(dir, readdirSync(dir)[0]) : dir
    await finish(config.command[0], [...config.command.slice(1), text], cwd, config.hours * 3600e3)
  } catch (e) { error = `The agent ${/^(ran|stopped)/.test(e.message) ? e.message : 'could not run: ' + e.message}` }
  log(`${project} ${start}: ${error ?? 'finished'}`)
  running.delete(start)
  await report(start, error, token)
}

async function loop() {
  mkdirSync(RUNS, { recursive: true })
  const token = readFileSync(TOKEN, 'utf8').trim()
  log(`Watching ${Object.keys(config.projects).join(', ')}.`)
  for (let last; ; await new Promise(r => setTimeout(r, config.every * 1000))) {
    try {
      // What the owner paused is stopped here. Mesa keeps it waiting, and gives it out again when they resume.
      if (running.size) for (const id of await ask('paused_starts', { running: [...running.keys()] }, token)) { log(`${id}: paused by the owner`); running.get(id)?.stop.abort() }
      const can = ready() ? Object.keys(config.projects) : []
      const [work] = await ask('claim_start', { can, running: [...running.keys()], room: running.size < config.atOnce }, token)
      if (work) { work.stop = new AbortController(); running.set(work.start, work); log(`${work.project} ${work.start}: started for ${work.items}`); run(work, token) }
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

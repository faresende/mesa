// Writes public/app.js and public/_headers for one Supabase project.
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, OUTPOST_URL = '' } = process.env
if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.')
if (OUTPOST_URL) {
  let url
  try { url = new URL(OUTPOST_URL) } catch { /* Report the same configuration error below. */ }
  // URL accepts characters such as '*' in a hostname; CSP would read those as
  // a wildcard rather than one origin. Keep the host a literal DNS name or IP.
  const literalHost = url && (/^[a-z0-9._-]+$/i.test(url.hostname) || /^\[[0-9a-f:]+\]$/i.test(url.hostname))
  if (!url || url.origin !== OUTPOST_URL || url.username || url.password ||
      !literalHost ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('OUTPOST_URL must be a bare https origin (or http://localhost or http://127.0.0.1 for development), without a path or trailing slash.')
  }
}
const { origin } = new URL(SUPABASE_URL)
const styles = [...readFileSync('public/index.html', 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1])

await build({
  entryPoints: ['src/app.js'], outfile: 'public/app.js', bundle: true, minify: true, format: 'esm',
  define: { SUPABASE_URL: JSON.stringify(origin), SUPABASE_KEY: JSON.stringify(SUPABASE_PUBLISHABLE_KEY), OUTPOST_URL: JSON.stringify(OUTPOST_URL), STYLES: JSON.stringify(styles) },
})
writeFileSync('public/_headers', `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; manifest-src 'self'; img-src 'self' ${origin}; connect-src ${origin}${OUTPOST_URL ? ' ' + OUTPOST_URL : ''}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
`)

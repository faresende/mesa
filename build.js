// Writes public/app.js and public/_headers for one Supabase project.
import { readFileSync, writeFileSync } from 'node:fs'
import { build } from 'esbuild'

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } = process.env
if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.')
const { origin } = new URL(SUPABASE_URL)
const styles = [...readFileSync('public/index.html', 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1])

await build({
  entryPoints: ['src/app.js'], outfile: 'public/app.js', bundle: true, minify: true, format: 'esm',
  define: { SUPABASE_URL: JSON.stringify(origin), SUPABASE_KEY: JSON.stringify(SUPABASE_PUBLISHABLE_KEY), STYLES: JSON.stringify(styles) },
})
writeFileSync('public/_headers', `/*
  Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; manifest-src 'self'; img-src 'self' ${origin}; connect-src ${origin}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
`)

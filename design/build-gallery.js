import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
await mkdir('design/out', { recursive: true })
await build({ entryPoints: ['design/gallery.js'], outfile: 'design/out/gallery.js', bundle: true, format: 'esm', sourcemap: true })
const html = await readFile('design/gallery.html', 'utf8')
await writeFile('design/out/index.html', html.replaceAll('../public/', '../../public/').replace('./gallery.css', '../gallery.css').replace('./out/gallery.js', './gallery.js'))
console.log('Gallery built: design/gallery.html and design/out/index.html. Serve the repository root with a plain file server.')

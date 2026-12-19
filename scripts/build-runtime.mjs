import { build } from 'esbuild'
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

await mkdir('public', { recursive: true })
await rm('public/builtin-apps', { recursive: true, force: true })
await rm('public/craft-source', { recursive: true, force: true })
await copyFile('node_modules/esbuild-wasm/esbuild.wasm', 'public/esbuild.wasm')
await build({
  entryPoints: ['src/runtime/appRuntime.ts'],
  outfile: 'public/craft-runtime.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'eof',
})

// 1. Precompile every preinstalled App that declares itself in apps/<id>/app.json.
const runtimeModules = {
  react: 'React',
  'react/jsx-runtime': 'jsxRuntime',
  'react/jsx-dev-runtime': 'jsxRuntime',
  'react-dom/client': 'createRootModule',
  '@craft/sdk': 'sdk',
}
await rm('public/system-apps', { recursive: true, force: true })
await mkdir('public/system-apps', { recursive: true })
const systemApps = []
for (const entry of await readdir('apps', { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  let manifest
  try {
    manifest = JSON.parse(await readFile(path.join('apps', entry.name, 'app.json'), 'utf8'))
  } catch {
    continue
  }
  if (!manifest.system) continue
  const id = manifest.id || entry.name
  if (id !== entry.name) throw new Error(`app.json id ${id} must match directory ${entry.name}`)
  if (!Array.isArray(manifest.permissions)) throw new Error(`${id}: permissions must be an array`)
  const result = await build({
    entryPoints: [path.join('apps', id, manifest.entry || 'main.tsx')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    outdir: 'out',
    plugins: [{
      name: 'craft-runtime',
      setup(b) {
        b.onResolve({ filter: /^(react|react\/jsx-runtime|react\/jsx-dev-runtime|react-dom\/client|@craft\/sdk)$/ }, (args) => ({
          path: args.path,
          namespace: 'craft-runtime',
        }))
        b.onLoad({ filter: /.*/, namespace: 'craft-runtime' }, (args) => ({
          contents: `module.exports = window.CraftRuntime.${runtimeModules[args.path]};`,
          loader: 'js',
        }))
      },
    }],
  })
  const js = result.outputFiles.find((f) => f.path.endsWith('.js'))?.text ?? ''
  const css = result.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? ''
  await writeFile(path.join('public/system-apps', `${id}.json`), JSON.stringify({ js, css }))
  systemApps.push({ ...manifest, id })
}
await writeFile('public/system-apps/manifest.json', JSON.stringify({ apps: systemApps }))

// 2. Bundle only the mini-App guide and SDK; Craft's own source is not shipped for model inspection.
await rm('public/app-development', { recursive: true, force: true })
await mkdir('public/app-development', { recursive: true })
const [guide, sdk] = await Promise.all([
  readFile('apps/DEVELOPMENT.md', 'utf8'),
  readFile('apps/craft-sdk.d.ts', 'utf8'),
])
await writeFile('public/app-development/bundle.json', JSON.stringify({ guide, sdk }))

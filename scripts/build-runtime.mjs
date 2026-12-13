import { build } from 'esbuild'
import { execSync } from 'node:child_process'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

await mkdir('public', { recursive: true })
await copyFile('node_modules/esbuild-wasm/esbuild.wasm', 'public/esbuild.wasm')
await build({
  entryPoints: ['src/appRuntime.ts'],
  outfile: 'public/craft-runtime.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'eof',
})

async function collectFiles(rootDir, baseDir = rootDir, out = {}) {
  const entries = await readdir(rootDir, { withFileTypes: true })
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue
    const full = path.join(rootDir, entry.name)
    if (entry.isDirectory()) {
      await collectFiles(full, baseDir, out)
    } else if (entry.isFile()) {
      const info = await stat(full)
      if (info.size > 512 * 1024) continue
      const rel = path.relative(baseDir, full).replace(/\\/g, '/')
      out[rel] = await readFile(full, 'utf8')
    }
  }
  return out
}

// 1. Bundle builtin apps (catalog + sources) directly into the APK — no Git dependency for App Store.
const catalog = JSON.parse(await readFile('apps/catalog.json', 'utf8'))
const builtinWorks = {}
for (const work of catalog.works) {
  builtinWorks[work.id] = await collectFiles(path.join('apps', work.id))
}
await mkdir('public/builtin-apps', { recursive: true })
await writeFile('public/builtin-apps/bundle.json', JSON.stringify({ catalog, works: builtinWorks }))

// 2. Discover and precompile every system mini-app that declares itself in apps/<id>/app.json.
const runtimeModules = {
  react: 'React',
  'react/jsx-runtime': 'jsxRuntime',
  'react/jsx-dev-runtime': 'jsxRuntime',
  'react-dom/client': 'createRootModule',
  '@craft/sdk': 'sdk',
}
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

// 3. Bundle this exact version's Craft source code into the APK so Craft's own agent can reference it offline.
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
let commit = 'unknown'
try {
  commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
} catch {}
const craftFiles = {}
for (const dir of ['src', 'android/app/src/main/java/app/craft/android', 'apps']) {
  await collectFiles(dir, '.', craftFiles)
}
for (const file of ['package.json', 'apps/CONTRACT.md', 'apps/craft-sdk.d.ts', 'apps/catalog.json']) {
  craftFiles[file] = await readFile(file, 'utf8')
}
await mkdir('public/craft-source', { recursive: true })
await writeFile('public/craft-source/bundle.json', JSON.stringify({
  version: pkg.version,
  commit,
  files: craftFiles,
}))

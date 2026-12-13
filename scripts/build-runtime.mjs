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
const catalog = JSON.parse(await readFile('gifts/catalog.json', 'utf8'))
const builtinWorks = {}
for (const work of catalog.works) {
  builtinWorks[work.id] = await collectFiles(path.join('gifts', work.id))
}
await mkdir('public/builtin-apps', { recursive: true })
await writeFile('public/builtin-apps/bundle.json', JSON.stringify({ catalog, works: builtinWorks }))

// 2. Bundle this exact version's Craft source code into the APK so Craft's own agent can reference it offline.
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
let commit = 'unknown'
try {
  commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim()
} catch {}
const craftFiles = {}
for (const dir of ['src', 'android/app/src/main/java/app/craft/android']) {
  await collectFiles(dir, '.', craftFiles)
}
for (const file of ['package.json', 'gifts/CONTRACT.md', 'gifts/craft-sdk.d.ts', 'gifts/catalog.json']) {
  craftFiles[file] = await readFile(file, 'utf8')
}
await mkdir('public/craft-source', { recursive: true })
await writeFile('public/craft-source/bundle.json', JSON.stringify({
  version: pkg.version,
  commit,
  files: craftFiles,
}))

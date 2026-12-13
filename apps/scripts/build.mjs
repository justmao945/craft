import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { projectBuildOptions, projectPlugin, splitBuildOutput } from './projectCore.mjs'

/**
 * Builds every App (apps/<id>/, sources at the top level) into dist/<id>.json =
 * { files, js, css } verification bundles. The app compiles the same flat sources on device.
 * dist/ is local verification output only (gitignored). The APK bundles the catalog and
 * compiles works on device. A work that does not compile fails the build.
 */
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ENTRY = 'main.tsx'

async function readWorkspace(directory, prefix = '') {
  const files = {}
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) Object.assign(files, await readWorkspace(path, `${prefix}${entry.name}/`))
    else if (entry.isFile()) files[`${prefix}${entry.name}`] = await readFile(path, 'utf8')
  }
  return files
}

async function bundleWork(id) {
  const work = `${ROOT}${id}`
  try {
    if (!(await stat(`${work}/main.tsx`)).isFile()) return
  } catch {
    return
  }
  try {
    const manifest = JSON.parse(await readFile(`${work}/app.json`, 'utf8'))
    if (manifest.system) return // precompiled by scripts/build-runtime.mjs, not an App Store work
  } catch {
    // No app.json: an ordinary catalog work.
  }
  // Repo layout is flat; the bundle carries the installed App's workspace paths.
  const files = await readWorkspace(work)
  const output = await build({ ...projectBuildOptions, entryPoints: [ENTRY], plugins: [projectPlugin(files)] })
  const { js, css } = splitBuildOutput(output.outputFiles)
  await mkdir(`${ROOT}dist`, { recursive: true })
  await writeFile(`${ROOT}dist/${id}.json`, JSON.stringify({ files, js, css }))
  return id
}

const catalog = JSON.parse(await readFile(`${ROOT}catalog.json`, 'utf8'))
const entries = await readdir(ROOT, { withFileTypes: true })
const bundled = (await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => bundleWork(entry.name))))
  .filter((id) => id !== undefined).sort()
const listed = catalog.works.map((work) => work.id).sort()
if (JSON.stringify(bundled) !== JSON.stringify(listed)) {
  throw new Error(`catalog.json lists [${listed}] but apps/ builds [${bundled}]`)
}
await writeFile(`${ROOT}dist/catalog.json`, JSON.stringify(catalog, null, 2) + '\n')
console.log(`Works: ${bundled.join(', ') || 'none'}`)

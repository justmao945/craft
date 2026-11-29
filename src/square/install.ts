import { compileProject } from '../compiler/compiler'
import type { Translator } from '../i18n'
import { giftStore } from '../native/craft'
import type { SquareWork } from './catalog'
import type { Gift } from '../types'

/** Publishes a Square work that kept only its project: the workspace as it stands is built and released. */
async function republish(gift: Gift, message: string): Promise<Gift> {
  const workspace = await giftStore.getWorkspace(gift.id)
  const result = await compileProject(workspace.files)
  if (result.diagnostics.length || !result.js) throw new Error(result.diagnostics.join('\n'))
  const snapshot = await giftStore.createSnapshot(gift.id, message)
  await giftStore.saveBuild(gift.id, snapshot.id, result.js, result.css, false)
  return giftStore.publish(gift.id, snapshot.id)
}

let installTail: Promise<void> = Promise.resolve()

/** Installs a Square work as a Gift (sources, release build, first snapshot) unless it already is one.
 *  A Gift uninstalled from its run window but kept as a project is published again from that project.
 *  Installs are serialized: each reads a bundle and writes a Gift's files. */
export function installSquareWork(work: SquareWork, t: Translator): Promise<Gift> {
  const job = installTail.then(async () => {
    const existing = (await giftStore.listGifts()).find((candidate) => candidate.squareId === work.id)
    if (existing?.releaseSnapshotId) return existing
    if (existing) return republish(existing, t('square.republishMessage'))
    const bundle = await work.load()
    return giftStore.installSquareWork({
      squareId: work.id, name: t(`square.${work.id}.name`), files: bundle.files, js: bundle.js, css: bundle.css, message: t('square.snapshotMessage'),
    })
  })
  installTail = job.then(() => undefined, () => undefined)
  return job
}

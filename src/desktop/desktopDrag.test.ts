import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { dropDesktopEntry, insertDesktopEntry, moveDesktopToSlot, normalizeDesktop, reorderFolderApp } from './appDesktop.ts'
import type { DesktopEntry } from './appDesktop.ts'
import { resolveDesktopIntent } from './desktopGeometry.ts'
import type { DropCell } from './desktopGeometry.ts'

const desktopCells: DropCell[] = [
  { id: 'store', kind: 'app', slot: 0, left: 0, right: 80, top: 100, bottom: 190 },
  { id: 'a', kind: 'app', slot: 1, left: 80, right: 160, top: 100, bottom: 190 },
  { id: 'b', kind: 'app', slot: 2, left: 160, right: 240, top: 100, bottom: 190 },
  { slot: 3, left: 240, right: 320, top: 100, bottom: 190 },
  { id: 'f1', kind: 'folder', slot: 4, left: 0, right: 80, top: 190, bottom: 280 },
  { slot: 5, left: 80, right: 160, top: 190, bottom: 280 },
]

const folderRect = { left: 20, right: 300, top: 150, bottom: 450 }
const folderCells: DropCell[] = [
  { id: 'm1', kind: 'app', slot: 0, left: 40, right: 120, top: 170, bottom: 260 },
  { id: 'm2', kind: 'app', slot: 1, left: 120, right: 200, top: 170, bottom: 260 },
]

describe('resolveDesktopIntent', () => {
  it('targets empty slot when hovering an empty cell', () => {
    const res = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 280, y: 140,
    })
    assert.deepEqual(res, { exitedFolder: false, intent: { kind: 'desktop-slot', slot: 3 } })
  })

  it('merges when an app enters the centre 28% of another app or folder', () => {
    const overApp = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 200, y: 140,
    })
    assert.deepEqual(overApp.intent, { kind: 'desktop-merge', targetId: 'b' })

    const overFolder = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 40, y: 230,
    })
    assert.deepEqual(overFolder.intent, { kind: 'desktop-merge', targetId: 'f1' })
  })

  it('inserts before/after when entering the left or right edge of another app', () => {
    const leftEdge = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 168, y: 140,
    })
    assert.deepEqual(leftEdge.intent, { kind: 'desktop-insert', targetId: 'b', position: 'before' })

    const rightEdge = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 232, y: 140,
    })
    assert.deepEqual(rightEdge.intent, { kind: 'desktop-insert', targetId: 'b', position: 'after' })
  })

  it('never merges after an insert preview locked the gesture', () => {
    const enteredEdge = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 168, y: 140,
    })
    assert.equal(enteredEdge.intent.kind, 'desktop-insert')

    const overlappedCentre = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      prevIntent: enteredEdge.intent, mergeLocked: true,
      folderCells: [], desktopCells, desktopTop: 100, x: 200, y: 140,
    })
    assert.deepEqual(overlappedCentre.intent, { kind: 'desktop-insert', targetId: 'b', position: 'after' })

    // The latch is gesture-wide: another App's centre also inserts instead of folding.
    const anotherCentre = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      prevIntent: overlappedCentre.intent, mergeLocked: true,
      folderCells: [], desktopCells, desktopTop: 100, x: 20, y: 140,
    })
    assert.deepEqual(anotherCentre.intent, { kind: 'desktop-insert', targetId: 'store', position: 'before' })
  })

  it('holds merge with hysteresis band against small finger jitter', () => {
    const merged = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 200, y: 140,
    })
    assert.equal(merged.intent.kind, 'desktop-merge')

    // 16% off centre (x=213 in [160,240]) is outside enter threshold (14%) but inside hold band (19%)
    const jittered = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      prevIntent: merged.intent,
      folderCells: [], desktopCells, desktopTop: 100, x: 213, y: 140,
    })
    assert.equal(jittered.intent.kind, 'desktop-merge')

    // Beyond 19% (x=218) exits merge into insert
    const exitedMerge = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      prevIntent: merged.intent,
      folderCells: [], desktopCells, desktopTop: 100, x: 218, y: 140,
    })
    assert.deepEqual(exitedMerge.intent, { kind: 'desktop-insert', targetId: 'b', position: 'after' })
  })

  it('treats system Apps as ordinary Apps for merging, while folders still swap', () => {
    const overSystem = resolveDesktopIntent({
      sourceId: 'a', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 40, y: 140,
    })
    assert.deepEqual(overSystem.intent, { kind: 'desktop-merge', targetId: 'store' })

    const systemOverApp = resolveDesktopIntent({
      sourceId: 'store', sourceKind: 'app', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 200, y: 140,
    })
    assert.deepEqual(systemOverApp.intent, { kind: 'desktop-merge', targetId: 'b' })

    const folderOverApp = resolveDesktopIntent({
      sourceId: 'f1', sourceKind: 'folder', fromFolder: false, exitedFolder: false,
      folderCells: [], desktopCells, desktopTop: 100, x: 200, y: 140,
    })
    assert.deepEqual(folderOverApp.intent, { kind: 'desktop-swap', targetId: 'b' })
  })

  it('reorders inside a folder before/after sibling members', () => {
    const before = resolveDesktopIntent({
      sourceId: 'm1', sourceKind: 'app', fromFolder: true, exitedFolder: false,
      folderId: 'f1', folderRect, folderCells, desktopCells, desktopTop: 100, x: 140, y: 200,
    })
    assert.deepEqual(before, { exitedFolder: false, intent: { kind: 'folder-reorder', folderId: 'f1', targetId: 'm2', position: 'before' } })

    const after = resolveDesktopIntent({
      sourceId: 'm1', sourceKind: 'app', fromFolder: true, exitedFolder: false,
      folderId: 'f1', folderRect, folderCells, desktopCells, desktopTop: 100, x: 185, y: 200,
    })
    assert.deepEqual(after, { exitedFolder: false, intent: { kind: 'folder-reorder', folderId: 'f1', targetId: 'm2', position: 'after' } })
  })

  it('latches exitedFolder one-way so dragging back over the folder area stays on the desktop', () => {
    const exited = resolveDesktopIntent({
      sourceId: 'm1', sourceKind: 'app', fromFolder: true, exitedFolder: false,
      folderId: 'f1', folderRect, folderCells, desktopCells, desktopTop: 100, x: 120, y: 500,
    })
    assert.equal(exited.exitedFolder, true)
    assert.equal(exited.intent.kind, 'desktop-slot')

    const backOverFolder = resolveDesktopIntent({
      sourceId: 'm1', sourceKind: 'app', fromFolder: true, exitedFolder: exited.exitedFolder,
      folderId: 'f1', folderRect, folderCells, desktopCells, desktopTop: 100, x: 120, y: 220,
    })
    assert.equal(backOverFolder.exitedFolder, true)
    assert.deepEqual(backOverFolder.intent, { kind: 'desktop-slot', slot: 5 })
  })
})

describe('desktop layout mutations', () => {
  const base: DesktopEntry[] = [
    { id: 'store', kind: 'app', slot: 0 },
    { id: 'a', kind: 'app', slot: 1 },
    { id: 'b', kind: 'app', slot: 2 },
    { id: 'c', kind: 'app', slot: 5 },
    { id: 'settings', kind: 'app', slot: 11 },
  ]

  it('moves to an empty slot without disturbing any other icon', () => {
    const moved = moveDesktopToSlot(base, 'a', 7)
    assert.equal(moved.find((e) => e.id === 'a')?.slot, 7)
    assert.equal(moved.find((e) => e.id === 'b')?.slot, 2)
    assert.equal(moved.find((e) => e.id === 'c')?.slot, 5)
    assert.equal(moved.find((e) => e.id === 'store')?.slot, 0)
    assert.equal(moved.find((e) => e.id === 'settings')?.slot, 11)
  })

  it('inserts moving at most 1 icon, falling back to swap when >1 icon would move', () => {
    // Inserting 'a' (slot 1) after 'b' (slot 2): slot 3 is empty -> moves 0 other icons
    const insertedAfter = insertDesktopEntry(base, 'a', 'b', 'after')
    assert.equal(insertedAfter.find((e) => e.id === 'a')?.slot, 3)
    assert.equal(insertedAfter.find((e) => e.id === 'b')?.slot, 2)

    // Inserting 'c' (slot 5) between adjacent 'a' (slot 1) and 'b' (slot 2):
    // slot 3 is empty -> shifts only 1 icon ('b' -> 3), placing 'c' at 2 (A, C, B)
    const betweenBeforeB = insertDesktopEntry(base, 'c', 'b', 'before')
    assert.equal(betweenBeforeB.find((e) => e.id === 'a')?.slot, 1)
    assert.equal(betweenBeforeB.find((e) => e.id === 'c')?.slot, 2)
    assert.equal(betweenBeforeB.find((e) => e.id === 'b')?.slot, 3)

    const betweenAfterA = insertDesktopEntry(base, 'c', 'a', 'after')
    assert.equal(betweenAfterA.find((e) => e.id === 'a')?.slot, 1)
    assert.equal(betweenAfterA.find((e) => e.id === 'c')?.slot, 2)
    assert.equal(betweenAfterA.find((e) => e.id === 'b')?.slot, 3)

    // Left-side single-icon shift: slot 0 empty, 1='a', 2='b', 3='c' -> inserting 'd'(5) before 'b'(2)
    // right side (slot 3) is occupied, left side (slot 0) is empty -> shifts only 'a'(1->0), places 'd' at 1
    const leftRoom: DesktopEntry[] = [
      { id: 'a', kind: 'app', slot: 1 },
      { id: 'b', kind: 'app', slot: 2 },
      { id: 'c', kind: 'app', slot: 3 },
      { id: 'd', kind: 'app', slot: 5 },
    ]
    const shiftedLeft = insertDesktopEntry(leftRoom, 'd', 'b', 'before')
    assert.equal(shiftedLeft.find((e) => e.id === 'a')?.slot, 0)
    assert.equal(shiftedLeft.find((e) => e.id === 'd')?.slot, 1)
    assert.equal(shiftedLeft.find((e) => e.id === 'b')?.slot, 2)
    assert.equal(shiftedLeft.find((e) => e.id === 'c')?.slot, 3)

    // Crowded row: slots 0,1,2,3 all occupied -> inserting 'd'(5) before 'a'(1) would move >1 icon -> swaps 'd' and 'a' only
    const crowded: DesktopEntry[] = [
      { id: 'store', kind: 'app', slot: 0 },
      { id: 'a', kind: 'app', slot: 1 },
      { id: 'b', kind: 'app', slot: 2 },
      { id: 'c', kind: 'app', slot: 3 },
      { id: 'd', kind: 'app', slot: 5 },
    ]
    const swapped = insertDesktopEntry(crowded, 'd', 'a', 'before')
    assert.equal(swapped.find((e) => e.id === 'd')?.slot, 1)
    assert.equal(swapped.find((e) => e.id === 'a')?.slot, 5)
    assert.equal(swapped.find((e) => e.id === 'b')?.slot, 2)
    assert.equal(swapped.find((e) => e.id === 'c')?.slot, 3)
  })

  it('treats system Apps as ordinary Apps inside the folder model', () => {
    const merged = dropDesktopEntry(base, 'store', 'a', true)
    const folder = merged.find((e): e is DesktopEntry & { kind: 'folder' } => e.kind === 'folder')
    assert.ok(folder)
    assert.deepEqual(folder.appIds, ['a', 'store'])

    const normalized = normalizeDesktop(merged, [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'store' }, { id: 'settings' }])
    const normFolder = normalized.find((e): e is DesktopEntry & { kind: 'folder' } => e.kind === 'folder')
    assert.deepEqual(normFolder?.appIds, ['a', 'store'])

    const movedOut = moveDesktopToSlot(merged, 'store', 7)
    assert.equal(movedOut.find((e) => e.kind === 'folder'), undefined)
    const storeEntry = movedOut.find((e) => e.id === 'store')
    assert.equal(storeEntry?.kind, 'app')
    assert.equal(storeEntry?.slot, 7)
  })

  it('swaps exactly two icons without moving any third icon', () => {
    const swapped = dropDesktopEntry(base, 'a', 'b', false)
    assert.equal(swapped.find((e) => e.id === 'a')?.slot, 2)
    assert.equal(swapped.find((e) => e.id === 'b')?.slot, 1)
    assert.equal(swapped.find((e) => e.id === 'c')?.slot, 5)
    assert.equal(swapped.find((e) => e.id === 'store')?.slot, 0)
  })

  it('merges apps into a folder, reorders inside, and collapses when one member remains', () => {
    const merged = dropDesktopEntry(base, 'a', 'b', true)
    const folder = merged.find((e): e is DesktopEntry & { kind: 'folder' } => e.kind === 'folder')
    assert.ok(folder)
    assert.equal(folder.slot, 2)
    assert.deepEqual(folder.appIds, ['b', 'a'])

    const merged3 = dropDesktopEntry(merged, 'c', folder.id, true)
    const folder3 = merged3.find((e): e is DesktopEntry & { kind: 'folder' } => e.kind === 'folder')!
    assert.deepEqual(folder3.appIds, ['b', 'a', 'c'])

    const reordered = reorderFolderApp(merged3, folder3.id, 'c', 'b', 'before')
    const folderR = reordered.find((e): e is DesktopEntry & { kind: 'folder' } => e.kind === 'folder')!
    assert.deepEqual(folderR.appIds, ['c', 'b', 'a'])

    const out1 = moveDesktopToSlot(reordered, 'c', 6)
    assert.equal(out1.find((e) => e.id === 'c')?.slot, 6)
    const out2 = moveDesktopToSlot(out1, 'a', 7)
    assert.equal(out2.find((e) => e.kind === 'folder'), undefined)
    assert.equal(out2.find((e) => e.id === 'b')?.slot, 2)
    assert.equal(out2.find((e) => e.id === 'a')?.slot, 7)
  })

  it('preserves sparse slots across normalizeDesktop', () => {
    const moved = moveDesktopToSlot(base, 'a', 7)
    const normalized = normalizeDesktop(moved, [{ id: 'a' }, { id: 'b' }, { id: 'c' }])
    assert.equal(normalized.find((e) => e.id === 'a')?.slot, 7)
  })
})

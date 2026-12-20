import { appStore, generalStore, preview } from '../platform/native'
import { listMemory, readMemory, readMemoryKey, removeMemory, searchMemory, writeMemory, writeMemoryKey } from './memory'
import { applyFileEdit, sliceFileLines } from './context'
import { capText } from './toolOutput'
import { optionalNumber, optionalString, stringArgument } from './tools'
import type { ToolArguments } from './tools'

export interface FileToolTarget {
  appId?: string
  name: string
}

export async function runFileTool(args: ToolArguments, target: FileToolTarget, onChanged: () => void): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'list':
      return { files: target.appId ? await appStore.listFiles(target.appId) : await generalStore.listFiles() }
    case 'read': {
      const path = stringArgument(args, 'path')
      const content = target.appId ? await appStore.readFile(target.appId, path) : await generalStore.readFile(path)
      return { path, workspace: target.name, ...sliceFileLines(content, optionalNumber(args, 'offset'), optionalNumber(args, 'limit')) }
    }
    case 'write': {
      const path = stringArgument(args, 'path')
      const content = stringArgument(args, 'content', true)
      if (target.appId) await appStore.writeFile(target.appId, path, content)
      else await generalStore.writeFile(path, content)
      onChanged()
      return { ok: true, path, workspace: target.name }
    }
    case 'edit': {
      const path = stringArgument(args, 'path')
      const current = target.appId ? await appStore.readFile(target.appId, path) : await generalStore.readFile(path)
      const edit = applyFileEdit(current, stringArgument(args, 'old_string'), stringArgument(args, 'new_string', true), args.replace_all === true)
      if (target.appId) await appStore.writeFile(target.appId, path, edit.content)
      else await generalStore.writeFile(path, edit.content)
      onChanged()
      return { ok: true, path, workspace: target.name, replacements: edit.replacements }
    }
    default:
      throw new Error('Unknown file action')
  }
}

function previewWaitMs(args: ToolArguments, fallback: number): number {
  const value = args.waitMs
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error('Tool argument waitMs must be a non-negative number')
  }
  return Math.min(2000, Math.round(value))
}

async function runPreviewStep(step: ToolArguments, appId: string): Promise<void> {
  const action = stringArgument(step, 'action')
  if (action === 'click') {
    await preview.click(appId, { testId: optionalString(step, 'testId'), text: optionalString(step, 'text') })
    return
  }
  if (action === 'input') {
    await preview.input(appId, {
      testId: optionalString(step, 'testId'),
      label: optionalString(step, 'label'),
      value: stringArgument(step, 'value', true),
    })
    return
  }
  throw new Error('Preview sequence step action must be click or input')
}

/** Probes only the requesting App's off-screen preview, never another App's or the user's visible page. */
export async function runPreviewTool(args: ToolArguments, appId: string): Promise<unknown> {
  const action = stringArgument(args, 'action')
  if (action === 'sequence') {
    if (!Array.isArray(args.steps) || args.steps.length === 0) {
      throw new Error('Preview sequence requires at least one click/input step')
    }
    if (args.steps.length > 12) throw new Error('Preview sequence supports at most 12 steps')
    for (const [index, raw] of args.steps.entries()) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('Preview sequence steps must be objects')
      }
      await runPreviewStep(raw as ToolArguments, appId)
      if (index < args.steps.length - 1) await preview.settle(80)
    }
    const wait = previewWaitMs(args, 120)
    if (wait > 0) await preview.settle(wait)
    if (args.screenshot === false) return { ok: true, steps: args.steps.length }
    return { screenshot: await preview.screenshot(appId), steps: args.steps.length }
  }
  switch (action) {
    case 'inspect':
      return preview.inspect(appId)
    case 'screenshot':
      return preview.screenshot(appId)
    case 'click':
      await preview.click(appId, { testId: optionalString(args, 'testId'), text: optionalString(args, 'text') })
      if (args.screenshot === true) {
        const wait = previewWaitMs(args, 100)
        if (wait > 0) await preview.settle(wait)
        return { screenshot: await preview.screenshot(appId), steps: 1 }
      }
      return { ok: true }
    case 'input':
      await preview.input(appId, { testId: optionalString(args, 'testId'), label: optionalString(args, 'label'), value: stringArgument(args, 'value', true) })
      if (args.screenshot === true) {
        const wait = previewWaitMs(args, 100)
        if (wait > 0) await preview.settle(wait)
        return { screenshot: await preview.screenshot(appId), steps: 1 }
      }
      return { ok: true }
    case 'logs': {
      const logs = await preview.logs(appId)
      const omitted = Math.max(0, logs.length - 60)
      return {
        logs: logs.slice(-60).map((line) => capText(line, 500)),
        ...(omitted ? { omitted } : {}),
      }
    }
    default:
      throw new Error('Unknown preview action')
  }
}

export async function runMemoryTool(args: ToolArguments): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'search':
      return { results: await searchMemory(stringArgument(args, 'query')) }
    case 'read':
      return args.key === undefined
        ? readMemory(Math.floor(optionalNumber(args, 'seq') ?? 0), optionalNumber(args, 'limit') ?? 12)
        : readMemoryKey(stringArgument(args, 'key'))
    case 'write':
      return args.key === undefined
        ? writeMemory(stringArgument(args, 'text'), optionalString(args, 'id'))
        : writeMemoryKey(stringArgument(args, 'key'), args.value)
    case 'list':
      return listMemory()
    case 'remove':
      return removeMemory(stringArgument(args, 'id'))
    default:
      throw new Error('Unknown memory action')
  }
}

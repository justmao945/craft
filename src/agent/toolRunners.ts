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

/** Probes only the requesting App's off-screen preview, never another App's or the user's visible page. */
export async function runPreviewTool(args: ToolArguments, appId: string): Promise<unknown> {
  switch (stringArgument(args, 'action')) {
    case 'inspect':
      return preview.inspect(appId)
    case 'screenshot':
      return preview.screenshot(appId)
    case 'click':
      await preview.click(appId, { testId: optionalString(args, 'testId'), text: optionalString(args, 'text') })
      return { ok: true }
    case 'input':
      await preview.input(appId, { testId: optionalString(args, 'testId'), label: optionalString(args, 'label'), value: stringArgument(args, 'value', true) })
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

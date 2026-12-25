import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { agentDefinitionsSnapshot } from './agentDefinitions.ts'
import { appSystemPrompt, generalSubagentPrompt, generalSystemPrompt, subagentPrompt } from './prompts.ts'
import {
  generalSubagentTools,
  generalTools,
  projectTools,
  subagentTools,
  unboundTools,
} from './tools.ts'

const root = fileURLToPath(new URL('../..', import.meta.url))

function agentOf(purpose: string) {
  const agent = agentDefinitionsSnapshot().agents.find((candidate) => candidate.purpose === purpose)
  assert.ok(agent, `missing ${purpose} agent definition`)
  return agent
}

const runtimeToolNames = (tools: { function: { name: string } }[]) => tools.map((tool) => tool.function.name)

describe('agent prompt and tool definitions', () => {
  it('derives every variant prompt and tool set from the runtime catalogs', () => {
    const chat = agentOf('chat')
    assert.equal(chat.variants.length, 1)
    assert.equal(chat.variants[0].prompt, generalSystemPrompt)
    assert.deepEqual(chat.variants[0].tools.map((tool) => tool.name), runtimeToolNames([...generalTools]))
    assert.ok(chat.variants[0].notes.includes('persona'))

    const development = agentOf('development')
    assert.deepEqual(development.variants.map((variant) => variant.id), ['unbound', 'bound'])
    for (const variant of development.variants) {
      assert.equal(variant.prompt, appSystemPrompt)
      assert.ok(variant.notes.includes('developmentGuide'))
    }
    assert.deepEqual(development.variants[0].tools.map((tool) => tool.name), runtimeToolNames([...unboundTools]))
    assert.deepEqual(development.variants[1].tools.map((tool) => tool.name), runtimeToolNames([...projectTools]))
    assert.equal(development.variants[0].notes.includes('appBinding'), false)
    assert.ok(development.variants[1].notes.includes('appBinding'))

    const subagent = agentOf('subagent')
    assert.deepEqual(subagent.variants.map((variant) => variant.id), ['app', 'general'])
    assert.equal(subagent.variants[0].prompt, subagentPrompt)
    assert.deepEqual(subagent.variants[0].tools.map((tool) => tool.name), runtimeToolNames([...subagentTools]))
    assert.ok(subagent.variants[0].notes.includes('appBinding'))
    assert.equal(subagent.variants[1].prompt, generalSubagentPrompt)
    assert.deepEqual(subagent.variants[1].tools.map((tool) => tool.name), runtimeToolNames([...generalSubagentTools]))
    for (const variant of subagent.variants) {
      assert.equal(variant.tools.some((tool) => tool.name === 'delegate'), false)
      assert.equal(variant.tools.some((tool) => tool.name === 'work'), false)
    }
  })

  it('describes tools from their schemas and never carries credentials or stored config', () => {
    const snapshot = agentDefinitionsSnapshot()
    assert.deepEqual(snapshot.agents.map((agent) => agent.purpose), ['chat', 'development', 'subagent'])
    for (const agent of snapshot.agents) {
      for (const variant of agent.variants) {
        assert.deepEqual(Object.keys(variant).sort(), ['id', 'notes', 'prompt', 'tools'])
        assert.ok(variant.prompt.length > 100)
        for (const tool of variant.tools) {
          assert.deepEqual(Object.keys(tool).sort(), ['description', 'name'])
          assert.ok(tool.description.length > 0)
          assert.ok(tool.description.length < 400)
        }
      }
    }
    const serialized = JSON.stringify(snapshot)
    assert.equal(/apiKey|authorization|baseUrl|https?:\/\//i.test(serialized), false)
  })
})

describe('system App capability permissions', () => {
  it('grants the agent definitions settings capability only to Settings', async () => {
    const dir = path.join(root, 'apps')
    const entries = await readdir(dir, { withFileTypes: true })
    const manifests = await Promise.all(entries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => {
        try {
          const raw = await readFile(path.join(dir, entry.name, 'app.json'), 'utf8')
          return JSON.parse(raw) as { id?: string; system?: boolean; permissions?: string[] }
        } catch {
          return null
        }
      }))
    const apps = manifests.filter((manifest): manifest is { id?: string; system?: boolean; permissions?: string[] } => manifest !== null)
    const settings = apps.find((app) => app.id === 'settings')
    assert.deepEqual(settings?.permissions, ['settings'])
    assert.equal(apps.filter((app) => app.permissions?.includes('settings')).length, 1)
  })
})

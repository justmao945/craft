import { z } from 'zod'
import { CONNECT_TIMEOUT_MS } from '../../network.ts'
import { postText, responseErrorMessage, SEARCH_READ_TIMEOUT_MS } from './transport.ts'

/** Keyless Parallel/Exa MCP transport: JSON-RPC tools/call over streamable HTTP (JSON or SSE). */

const MCP_ACCEPT = 'application/json, text/event-stream'

const McpMessageSchema = z.object({
  id: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
})
const McpContentItemSchema = z.object({
  type: z.string().optional(),
  text: z.string().optional(),
})
const McpToolResultSchema = z.object({
  content: z.array(z.unknown()).optional(),
  structuredContent: z.unknown().optional(),
  isError: z.boolean().optional(),
})
const JsonRpcErrorSchema = z.object({ message: z.string() })

export interface McpToolOutput {
  structuredContent?: unknown
  texts: string[]
}

function jsonCandidates(raw: unknown): unknown[] {
  if (typeof raw !== 'string') return [raw]
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) return []
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      return [JSON.parse(text)]
    } catch {
      return []
    }
  }
  // MCP streamable HTTP answers with SSE: data: {...}\n\n (event: message lines are ignored).
  const messages: unknown[] = []
  let data: string[] = []
  const flush = () => {
    if (!data.length) return
    const payload = data.join('\n').trim()
    data = []
    if (!payload || payload === '[DONE]') return
    try {
      messages.push(JSON.parse(payload))
    } catch {
      // Ignore non-JSON SSE events (keepalives and status comments).
    }
  }
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '') {
      flush()
      continue
    }
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
  }
  flush()
  return messages
}

function mcpMessages(raw: unknown): z.infer<typeof McpMessageSchema>[] {
  const out: z.infer<typeof McpMessageSchema>[] = []
  const add = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(add)
      return
    }
    const parsed = McpMessageSchema.safeParse(value)
    if (parsed.success) out.push(parsed.data)
  }
  for (const candidate of jsonCandidates(raw)) add(candidate)
  return out
}

function mcpErrorDetail(error: unknown): string {
  const parsed = JsonRpcErrorSchema.safeParse(error)
  if (parsed.success) return parsed.data.message
  return typeof error === 'string' ? error : JSON.stringify(error)
}

function textItems(content: unknown[] | undefined): string[] {
  const texts: string[] = []
  for (const item of content ?? []) {
    const parsed = McpContentItemSchema.safeParse(item)
    if (!parsed.success || parsed.data.type !== 'text' || !parsed.data.text) continue
    const text = parsed.data.text.replace(/\r\n?/g, '\n').trim()
    if (text) texts.push(text)
  }
  return texts
}

/** Extracts MCP content and structuredContent from the JSON-RPC response (JSON or SSE). */
export function decodeMcpToolOutput(raw: unknown, requestId: string, label: string): McpToolOutput {
  const messages = mcpMessages(raw)
  const message = messages.find((item) => item.id === requestId && (item.result !== undefined || item.error !== undefined))
    ?? messages.find((item) => item.result !== undefined || item.error !== undefined)
  if (!message) throw new Error(`${label} response did not include a result or error`)
  if (message.error !== undefined) throw new Error(`${label} error: ${mcpErrorDetail(message.error)}`)
  const result = McpToolResultSchema.safeParse(message.result)
  if (!result.success) throw new Error(`${label} returned an invalid MCP result`)
  const texts = textItems(result.data.content)
  if (result.data.isError === true) {
    throw new Error(`${label} returned an error${texts[0] ? `: ${texts[0]}` : ''}`)
  }
  return { structuredContent: result.data.structuredContent, texts }
}

/** Calls one MCP tool over HTTPS without a credential. */
export async function callMcpTool(
  label: string,
  url: string,
  tool: string,
  args: Record<string, unknown>,
  headers: Record<string, string>,
): Promise<McpToolOutput> {
  const requestId = Math.random().toString(36).slice(2, 12)
  const response = await postText({
    url,
    headers: {
      Accept: MCP_ACCEPT,
      'Content-Type': 'application/json',
      ...headers,
    },
    data: {
      jsonrpc: '2.0',
      id: requestId,
      method: 'tools/call',
      params: { name: tool, arguments: args },
    },
    connectTimeout: CONNECT_TIMEOUT_MS,
    readTimeout: SEARCH_READ_TIMEOUT_MS,
  })
  if (response.status < 200 || response.status >= 300) {
    throw new Error(responseErrorMessage(response.data, `${label} request failed (${response.status})`))
  }
  return decodeMcpToolOutput(response.data, requestId, label)
}

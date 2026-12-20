import { z } from 'zod'
import type { CompiledAppIcon, CompiledIconPath } from './types'

/** A small, shared SVG subset compiled for both the web launcher and Android's native renderer. */

interface SvgNode {
  tag: string
  attrs: Record<string, string>
  children: SvgNode[]
}

interface Style {
  fill: string
  stroke: string
  strokeWidth: number
  lineCap: CompiledIconPath['lineCap']
  lineJoin: CompiledIconPath['lineJoin']
  fillRule: CompiledIconPath['fillRule']
  opacity: number
  fillOpacity: number
  strokeOpacity: number
}

const presentation = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'opacity', 'fill-opacity', 'stroke-opacity']
const geometry: Record<string, string[]> = {
  svg: ['xmlns', 'viewBox', 'width', 'height'],
  g: [],
  path: ['d'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'ry'],
  circle: ['cx', 'cy', 'r'],
  ellipse: ['cx', 'cy', 'rx', 'ry'],
  line: ['x1', 'y1', 'x2', 'y2'],
  polyline: ['points'],
  polygon: ['points'],
}
const containers: Record<string, true> = { svg: true, g: true }
const manifestSchema = z.object({
  icon: z.object({ source: z.string(), background: z.string().optional() }).optional(),
})
const defaultStyle: Style = {
  fill: '#000000', stroke: 'none', strokeWidth: 1, lineCap: 'butt', lineJoin: 'miter', fillRule: 'nonzero',
  opacity: 1, fillOpacity: 1, strokeOpacity: 1,
}

const number = (value: string, name: string): number => {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value)) throw new Error(`${name} must be a finite number`)
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || Math.abs(parsed) > 10000) throw new Error(`${name} is out of range`)
  return parsed
}
const color = (value: string, allowNone = true): string => {
  if (allowNone && value === 'none') return value
  const short = /^#([0-9a-fA-F]{3})$/.exec(value)
  if (short) return `#${[...short[1]].map((part) => part + part).join('').toUpperCase()}`
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value.toUpperCase()
  throw new Error(`Invalid colour ${value}; use #RGB, #RRGGBB${allowNone ? ' or none' : ''}`)
}
const opacity = (value: string, name: string): number => {
  const parsed = number(value, name)
  if (parsed < 0 || parsed > 1) throw new Error(`${name} must be between 0 and 1`)
  return parsed
}

/** Compiles an optional app.json icon declaration. Missing app.json/icon keeps the legacy fallback. */
export function compileAppIcon(files: Record<string, string>): { icon?: CompiledAppIcon; diagnostics: string[] } {
  const manifestText = files['app.json']
  if (manifestText === undefined) return { diagnostics: [] }
  let manifest: z.infer<typeof manifestSchema>
  try {
    manifest = manifestSchema.parse(JSON.parse(manifestText))
  } catch {
    return { diagnostics: ['app.json: invalid manifest or icon declaration'] }
  }
  const declaration = manifest.icon
  if (!declaration) return { diagnostics: [] }
  try {
    const source = declaration.source
    if (!source || source.startsWith('/') || source.includes('\\') || source.split('/').some((part) => !part || part === '.' || part === '..')) {
      throw new Error('icon.source must be a normalized workspace-relative path')
    }
    if (!source.toLowerCase().endsWith('.svg')) throw new Error('icon.source must end in .svg')
    const svg = files[source]
    if (typeof svg !== 'string') throw new Error(`Icon file not found: ${source}`)
    if (svg.length > 64 * 1024) throw new Error('Icon SVG must be at most 64 KiB')
    const background = color(declaration.background ?? '#7165E3', false)
    return { icon: compileSvg(svg, background), diagnostics: [] }
  } catch (error) {
    return { diagnostics: [`${declaration.source || 'app.json'}: ${error instanceof Error ? error.message : String(error)}`] }
  }
}

function compileSvg(source: string, background: string): CompiledAppIcon {
  const root = parseXml(source)
  if (root.tag !== 'svg') throw new Error('The root element must be svg')
  if (root.attrs.xmlns !== undefined && root.attrs.xmlns !== 'http://www.w3.org/2000/svg') throw new Error('Invalid SVG namespace')
  if (!root.attrs.viewBox) throw new Error('svg viewBox is required')
  const parts = root.attrs.viewBox.trim().split(/[\s,]+/)
  if (parts.length !== 4) throw new Error('viewBox must contain four numbers')
  const viewBox = parts.map((part) => number(part, 'viewBox')) as CompiledAppIcon['viewBox']
  if (viewBox[2] <= 0 || viewBox[3] <= 0) throw new Error('viewBox width and height must be positive')
  for (const name of ['width', 'height']) {
    if (root.attrs[name] !== undefined && number(root.attrs[name], name) <= 0) throw new Error(`${name} must be positive`)
  }
  const paths: CompiledIconPath[] = []
  flatten(root, defaultStyle, paths)
  if (!paths.length) throw new Error('The icon must contain at least one visible shape or path')
  if (paths.length > 256) throw new Error('The icon contains too many paths')
  const svgPaths = paths.map((path) => {
    const attrs = [`d="${path.data}"`, `fill="${path.fill}"`, `stroke="${path.stroke}"`]
    if (path.stroke !== 'none') attrs.push(`stroke-width="${path.strokeWidth}"`, `stroke-linecap="${path.lineCap}"`, `stroke-linejoin="${path.lineJoin}"`)
    if (path.fillRule !== 'nonzero') attrs.push(`fill-rule="${path.fillRule}"`)
    if (path.opacity !== 1) attrs.push(`opacity="${path.opacity}"`)
    if (path.fillOpacity !== 1) attrs.push(`fill-opacity="${path.fillOpacity}"`)
    if (path.strokeOpacity !== 1) attrs.push(`stroke-opacity="${path.strokeOpacity}"`)
    return `<path ${attrs.join(' ')}/>`
  }).join('')
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.join(' ')}">${svgPaths}</svg>`, background, viewBox, paths }
}

function parseXml(source: string): SvgNode {
  let root: SvgNode | undefined
  const stack: SvgNode[] = []
  let position = 0
  let elements = 0
  while (position < source.length) {
    if (source[position] !== '<') {
      const next = source.indexOf('<', position)
      const end = next < 0 ? source.length : next
      if (source.slice(position, end).trim()) throw new Error('Text and entity content are not supported')
      position = end
      continue
    }
    if (source.startsWith('<!--', position)) {
      const end = source.indexOf('-->', position + 4)
      if (end < 0) throw new Error('Unclosed SVG comment')
      position = end + 3
      continue
    }
    if (source.startsWith('<!', position) || source.startsWith('<?', position)) throw new Error('Declarations, doctypes and processing instructions are not supported')
    const end = tagEnd(source, position + 1)
    let content = source.slice(position + 1, end).trim()
    position = end + 1
    const closing = /^\/([a-z][a-z0-9-]*)$/.exec(content)
    if (closing) {
      const open = stack.pop()
      if (!open || open.tag !== closing[1]) throw new Error(`Unexpected closing element ${closing[1]}`)
      continue
    }
    const selfClosing = /\/$/.test(content)
    if (selfClosing) content = content.slice(0, -1).trim()
    const name = /^[a-z][a-z0-9-]*/.exec(content)?.[0]
    if (!name || !geometry[name]) throw new Error(`Unsupported SVG element: ${name || content}`)
    if (stack.length && !containers[stack[stack.length - 1].tag]) throw new Error(`${stack[stack.length - 1].tag} cannot contain other elements`)
    if (name === 'svg' && (root || stack.length)) throw new Error('Only one root svg element is allowed')
    const attrs = parseAttributes(content.slice(name.length), name)
    const node: SvgNode = { tag: name, attrs, children: [] }
    if (stack.length) stack[stack.length - 1].children.push(node)
    else root = node
    if (!selfClosing) stack.push(node)
    if (++elements > 300) throw new Error('The icon contains too many elements')
  }
  if (stack.length) throw new Error(`Unclosed SVG element ${stack[stack.length - 1].tag}`)
  if (!root) throw new Error('Empty SVG')
  return root
}

function tagEnd(source: string, start: number): number {
  let quote = ''
  for (let index = start; index < source.length; index++) {
    const char = source[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return index
  }
  throw new Error('Unclosed SVG element')
}

function parseAttributes(source: string, tag: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const allowed = [...presentation, ...geometry[tag]]
  const pattern = /\s+([a-z][a-zA-Z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gy
  let position = 0
  while (position < source.length) {
    pattern.lastIndex = position
    const match = pattern.exec(source)
    if (!match) throw new Error(`Invalid or unquoted attribute on ${tag}`)
    const name = match[1]
    if (!allowed.includes(name)) throw new Error(`Attribute ${name} is not allowed on ${tag}`)
    if (Object.hasOwn(attrs, name)) throw new Error(`Duplicate attribute ${name}`)
    const value = match[2] ?? match[3]
    if (/[<>&]/.test(value)) throw new Error(`Attribute ${name} contains unsupported markup`)
    attrs[name] = value
    position = pattern.lastIndex
  }
  return attrs
}

function styleOf(node: SvgNode, parent: Style): Style {
  const attrs = node.attrs
  const style = { ...parent }
  if (attrs.fill !== undefined) style.fill = color(attrs.fill)
  if (attrs.stroke !== undefined) style.stroke = color(attrs.stroke)
  if (attrs['stroke-width'] !== undefined) {
    style.strokeWidth = number(attrs['stroke-width'], 'stroke-width')
    if (style.strokeWidth < 0) throw new Error('stroke-width cannot be negative')
  }
  if (attrs['stroke-linecap'] !== undefined) {
    if (!['butt', 'round', 'square'].includes(attrs['stroke-linecap'])) throw new Error('Invalid stroke-linecap')
    style.lineCap = attrs['stroke-linecap'] as Style['lineCap']
  }
  if (attrs['stroke-linejoin'] !== undefined) {
    if (!['miter', 'round', 'bevel'].includes(attrs['stroke-linejoin'])) throw new Error('Invalid stroke-linejoin')
    style.lineJoin = attrs['stroke-linejoin'] as Style['lineJoin']
  }
  if (attrs['fill-rule'] !== undefined) {
    if (!['nonzero', 'evenodd'].includes(attrs['fill-rule'])) throw new Error('Invalid fill-rule')
    style.fillRule = attrs['fill-rule'] as Style['fillRule']
  }
  if (attrs.opacity !== undefined) style.opacity = parent.opacity * opacity(attrs.opacity, 'opacity')
  if (attrs['fill-opacity'] !== undefined) style.fillOpacity = opacity(attrs['fill-opacity'], 'fill-opacity')
  if (attrs['stroke-opacity'] !== undefined) style.strokeOpacity = opacity(attrs['stroke-opacity'], 'stroke-opacity')
  return style
}

function flatten(node: SvgNode, parent: Style, out: CompiledIconPath[]): void {
  const style = styleOf(node, parent)
  const data = shapePath(node)
  if (data) out.push({ data, ...style, ...(node.tag === 'line' ? { fill: 'none' } : {}) })
  for (const child of node.children) flatten(child, style, out)
}

function shapePath(node: SvgNode): string | undefined {
  const attrs = node.attrs
  const value = (name: string, fallback = 0): number => attrs[name] === undefined ? fallback : number(attrs[name], name)
  switch (node.tag) {
    case 'path':
      if (!attrs.d) throw new Error('path d is required')
      validatePath(attrs.d)
      return attrs.d
    case 'rect': {
      const x = value('x'), y = value('y'), width = value('width'), height = value('height')
      if (width <= 0 || height <= 0) throw new Error('rect width and height must be positive')
      let rx = value('rx'), ry = value('ry')
      if (attrs.rx === undefined) rx = ry
      if (attrs.ry === undefined) ry = rx
      rx = Math.min(Math.max(0, rx), width / 2)
      ry = Math.min(Math.max(0, ry), height / 2)
      if (!rx || !ry) return `M${x} ${y}H${x + width}V${y + height}H${x}Z`
      return `M${x + rx} ${y}H${x + width - rx}A${rx} ${ry} 0 0 1 ${x + width} ${y + ry}V${y + height - ry}A${rx} ${ry} 0 0 1 ${x + width - rx} ${y + height}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + height - ry}V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`
    }
    case 'circle': {
      const cx = value('cx'), cy = value('cy'), r = value('r')
      if (r <= 0) throw new Error('circle r must be positive')
      return `M${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}Z`
    }
    case 'ellipse': {
      const cx = value('cx'), cy = value('cy'), rx = value('rx'), ry = value('ry')
      if (rx <= 0 || ry <= 0) throw new Error('ellipse radii must be positive')
      return `M${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}Z`
    }
    case 'line':
      return `M${value('x1')} ${value('y1')}L${value('x2')} ${value('y2')}`
    case 'polyline':
    case 'polygon': {
      if (!attrs.points) throw new Error(`${node.tag} points are required`)
      const points = attrs.points.trim().split(/[\s,]+/).map((part) => number(part, 'points'))
      if (points.length < 4 || points.length % 2) throw new Error(`${node.tag} needs at least two coordinate pairs`)
      return `M${points[0]} ${points[1]}${points.slice(2).map((part) => `L${part}`).join(' ')}${node.tag === 'polygon' ? 'Z' : ''}`
    }
    default:
      return undefined
  }
}

/** Checks command arity as well as characters, so native path parsing never receives malformed data. */
function validatePath(data: string): void {
  const tokens: string[] = []
  const pattern = /[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g
  let last = 0
  for (const match of data.matchAll(pattern)) {
    if (!/^[\s,]*$/.test(data.slice(last, match.index))) throw new Error('Invalid path data')
    tokens.push(match[0])
    last = match.index + match[0].length
  }
  if (!/^[\s,]*$/.test(data.slice(last))) throw new Error('Invalid path data')
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 }
  let command = ''
  let index = 0
  let expecting = false
  let started = false
  while (index < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[index])) {
      if (expecting) throw new Error(`Path command ${command} is missing coordinates`)
      command = tokens[index++]
      const upper = command.toUpperCase()
      if (!arity[upper] && upper !== 'Z') throw new Error(`Unsupported path command ${command}`)
      if (!started && upper !== 'M') throw new Error('A path must start with M')
      if (upper === 'Z') {
        started = true
        continue
      }
      expecting = true
      continue
    }
    const upper = command.toUpperCase()
    if (!arity[upper]) throw new Error('Path coordinates need a drawing command')
    const count = arity[upper]
    if (index + count > tokens.length) throw new Error(`Path command ${command} is missing coordinates`)
    const values = tokens.slice(index, index + count).map(Number)
    if (values.some((value) => !Number.isFinite(value))) throw new Error('Invalid path number')
    if (upper === 'A' && (values[0] < 0 || values[1] < 0 || ![0, 1].includes(values[3]) || ![0, 1].includes(values[4]))) {
      throw new Error('Arc radii and flags are invalid')
    }
    index += count
    expecting = false
    started = true
    if (upper === 'M') command = command === 'M' ? 'L' : 'l'
  }
  if (!started || expecting) throw new Error('Incomplete path data')
}

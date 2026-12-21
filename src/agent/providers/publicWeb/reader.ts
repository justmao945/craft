/** A small readability pass for the public web reader: no DOM dependency, so it runs in the chat
 *  WebView and in Node tests alike. It strips page chrome and turns the main article into Markdown-ish
 *  text. Mirrors omp's local Reader pipeline instead of delegating to a third-party fetch service. */

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  middot: '·',
  laquo: '«',
  raquo: '»',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
}

/** Decodes named and numeric HTML/XML entities. Unknown entities stay untouched. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x'
      const code = hex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return match
      try {
        return String.fromCodePoint(code)
      } catch {
        return match
      }
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match
  })
}

const BLOCK_TAGS = 'p|div|section|article|main|header|footer|nav|aside|blockquote|figure|figcaption|ul|ol|dl|dt|dd|table|thead|tbody|tfoot|tr|form|fieldset|details|summary|address'

function stripTags(html: string): string {
  return html.replace(/<\/?[^>]*>/g, ' ')
}

function collapseInline(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function visibleLength(html: string): number {
  return decodeEntities(stripTags(html)).replace(/\s+/g, '').length
}

/** Picks the longest article/main section when it has meaningful content, else the body. */
function pickMainHtml(html: string): string {
  for (const tag of ['article', 'main']) {
    let best = ''
    const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'gi')
    for (const match of html.matchAll(pattern)) {
      if (visibleLength(match[1]) > visibleLength(best)) best = match[1]
    }
    if (visibleLength(best) >= 200) return best
  }
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(html)
  return body ? body[1] : html
}

function removeElements(html: string, tags: readonly string[]): string {
  let out = html
  for (const tag of tags) {
    const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi')
    out = out.replace(paired, ' ')
  }
  return out
}

function resolveHref(raw: string, baseUrl: string): string | undefined {
  const href = decodeEntities(raw).trim()
  if (!href || href.startsWith('#')) return undefined
  try {
    const url = new URL(href, baseUrl)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    return url.toString()
  } catch {
    return undefined
  }
}

function renderLinks(html: string, baseUrl: string): string {
  return html.replace(
    /<a\b([^>]*?)\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>([\s\S]*?)<\/a>/gi,
    (_match, _before: string, doubleQuoted: string | undefined, singleQuoted: string | undefined, bare: string | undefined, _after: string, label: string) => {
      const text = collapseInline(stripTags(label))
      if (!text) return ''
      const resolved = resolveHref(doubleQuoted ?? singleQuoted ?? bare ?? '', baseUrl)
      return resolved ? `[${text}](${resolved})` : text
    },
  )
}

function renderBlocks(html: string): string {
  let out = html
  for (let level = 1; level <= 6; level++) {
    const pattern = new RegExp(`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`, 'gi')
    out = out.replace(pattern, (_match, inner: string) => `\n\n${'#'.repeat(level)} ${collapseInline(stripTags(inner))}\n\n`)
  }
  out = out.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_match, inner: string) => {
    const code = decodeEntities(stripTags(inner)).replace(/\r\n?/g, '\n').trim()
    return `\n\n\`\`\`\n${code}\n\`\`\`\n\n`
  })
  out = out
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(new RegExp(`<\\/(?:${BLOCK_TAGS})>`, 'gi'), '\n\n')
    .replace(new RegExp(`<(?:${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n\n')
    // Definition lists and nested markup are not worth preserving; remaining tags become spaces.
    .replace(/<\/?[^>]+>/g, ' ')
  return out
}

function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\f\v\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Extracts the page title and readable Markdown-ish text, capped to a size the reader tool can use. */
export function extractReadableHtml(html: string, baseUrl: string): { title: string; content: string } {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  let title = titleMatch ? collapseInline(decodeEntities(stripTags(titleMatch[1]))) : ''
  const main = pickMainHtml(html.slice(0, 2_000_000))
  let body = main
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ')
  body = removeElements(body, ['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed', 'select', 'option', 'textarea', 'button', 'nav', 'footer', 'aside', 'form'])
  body = renderLinks(body, baseUrl)
    .replace(/<img\b[^>]*>/gi, ' ')
  body = renderBlocks(body)
  const content = normalizeText(decodeEntities(body))
  if (!title) {
    const heading = /(?:^|\n)#{1,3}\s+(.+)/.exec(content)
    title = heading ? heading[1].trim() : ''
  }
  const LIMIT = 20_000
  return {
    title: title.slice(0, 300),
    content: content.length > LIMIT ? `${content.slice(0, LIMIT)}…[truncated ${content.length - LIMIT} chars]` : content,
  }
}

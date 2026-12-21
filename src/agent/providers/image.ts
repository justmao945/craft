const IMAGE_DATA_URL = /^data:(image\/(?:jpeg|png|gif|webp));base64,([A-Za-z0-9+/=\r\n]+)$/

/** Vision input limits matching omp's image resize defaults: 1568px longest edge, 500 KiB target,
 *  and a 200px smallest long edge so tiny images still decode reliably at the provider. */
const MAX_IMAGE_EDGE = 1568
const MAX_IMAGE_BYTES = 500 * 1024
const MIN_IMAGE_EDGE = 200

export interface ParsedImageDataUrl {
  mime: string
  base64: string
  extension: string
}

export function parseImageDataUrl(dataUrl: string): ParsedImageDataUrl {
  const match = IMAGE_DATA_URL.exec(dataUrl)
  if (!match) throw new Error('Image must be a JPEG, PNG, GIF or WebP data URL')
  const mime = match[1]
  return { mime, base64: match[2], extension: mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length) }
}

export function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function dataUrlPayloadBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',')
  const body = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
  const clean = body.replace(/\s/g, '')
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor(clean.length * 3 / 4) - padding)
}

let webpSupport: boolean | undefined

function canEncodeWebp(): boolean {
  if (webpSupport !== undefined) return webpSupport
  try {
    webpSupport = typeof document !== 'undefined'
      && document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp')
  } catch {
    webpSupport = false
  }
  return webpSupport
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  const { promise, resolve, reject } = Promise.withResolvers<HTMLImageElement>()
  const image = new Image()
  image.onload = () => resolve(image)
  image.onerror = () => reject(new Error('Could not decode image'))
  image.src = dataUrl
  return promise
}

function renderScaled(image: HTMLImageElement, width: number, height: number, mime: string, quality: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Image canvas is unavailable')
  if (mime === 'image/jpeg') {
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
  }
  context.drawImage(image, 0, 0, width, height)
  return canvas.toDataURL(mime, quality)
}

/**
 * Normalizes an attached image before it reaches any provider: large photos are scaled to fit
 * 1568px and compressed toward 500 KiB (WebP where supported, else JPEG), tiny images are scaled
 * up to a 200px long edge, and already-small images pass through untouched. Mirrors omp's image
 * resize defaults so DeepSeek Files uploads and OpenCode inline data URLs share one bounded path.
 * Without a DOM (Node tests), after validating the data URL, the original string is returned.
 */
export async function normalizeImageDataUrl(dataUrl: string): Promise<string> {
  parseImageDataUrl(dataUrl)
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl
  let image: HTMLImageElement
  try {
    image = await loadImage(dataUrl)
  } catch {
    throw new Error('Could not decode image')
  }
  const width = image.naturalWidth
  const height = image.naturalHeight
  if (!width || !height) throw new Error('Could not decode image')
  const longest = Math.max(width, height)
  if (dataUrlPayloadBytes(dataUrl) <= MAX_IMAGE_BYTES && longest <= MAX_IMAGE_EDGE && longest >= MIN_IMAGE_EDGE) {
    return dataUrl
  }
  let scale = 1
  if (longest > MAX_IMAGE_EDGE) scale = MAX_IMAGE_EDGE / longest
  else if (longest < MIN_IMAGE_EDGE) scale = MIN_IMAGE_EDGE / longest
  let targetWidth = Math.max(1, Math.round(width * scale))
  let targetHeight = Math.max(1, Math.round(height * scale))
  const mime = canEncodeWebp() ? 'image/webp' : 'image/jpeg'
  let quality = 0.82
  let encoded = dataUrl
  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      encoded = renderScaled(image, targetWidth, targetHeight, mime, quality)
      if (dataUrlPayloadBytes(encoded) <= MAX_IMAGE_BYTES) break
      quality = Math.max(0.45, quality - 0.1)
      if (attempt >= 2) {
        targetWidth = Math.max(1, Math.round(targetWidth * 0.8))
        targetHeight = Math.max(1, Math.round(targetHeight * 0.8))
      }
    }
  } catch {
    return dataUrl
  }
  return encoded
}

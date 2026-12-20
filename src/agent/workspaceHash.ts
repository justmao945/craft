/** Stable content digest over an App workspace's visible files; used to tie a build to its sources. */
export async function workspaceHash(files: Record<string, string>): Promise<string> {
  const entries = Object.keys(files).sort().map((path) => [path, files[path]] as const)
  const payload = new TextEncoder().encode(entries.map(([path, content]) => `${path}\u0000${content}`).join('\u0000'))
  const digest = await crypto.subtle.digest('SHA-256', payload)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

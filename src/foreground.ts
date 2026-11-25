// Whether Craft is the app on screen. The preview window counts: it hides this document
// without the app leaving the front.

let coveredByPreview = false
const listeners = new Set<() => void>()

export function appActive(): boolean {
  return !document.hidden || coveredByPreview
}

/** Called once a preview opened; the document then reports hidden while Craft stays in front. */
export function previewOpened(): void {
  coveredByPreview = true
}

export function onAppActiveChange(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

document.addEventListener('visibilitychange', () => {
  // Back on screen the preview is gone, or the user returned from another app.
  if (!document.hidden) coveredByPreview = false
  listeners.forEach((listener) => listener())
})

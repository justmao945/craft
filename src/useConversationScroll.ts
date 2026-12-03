import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Conversation } from './conversations'

/** Keeps a reader at the latest message: new content, the keyboard and the growing composer scroll
 *  the history only while the reader is at its bottom; scrolling up detaches. */
export function useConversationScroll({ active, input, composerRef, settingsOpen }: {
  active?: Conversation
  input: string
  composerRef: RefObject<HTMLTextAreaElement | null>
  settingsOpen: boolean
}) {
  const [atBottom, setAtBottom] = useState(true)
  const conversationRef = useRef<HTMLDivElement>(null)
  const pinnedToBottom = useRef(true)

  // The composer grows with its text, up to its own height cap.
  useEffect(() => {
    const composer = composerRef.current
    if (!composer) return
    composer.style.height = 'auto'
    // Matches the textarea max-height in styles.css: three lines, then the text scrolls inside.
    composer.style.height = `${Math.min(composer.scrollHeight, 90)}px`
    // Only a scrolling composer cuts a line at its top edge; fade that edge so it reads as
    // content continuing under the cap instead of a broken line.
    composer.dataset.scrollable = composer.scrollHeight > composer.clientHeight + 1 ? 'true' : 'false'
  }, [input, active, composerRef])

  const onConversationScroll = () => {
    const element = conversationRef.current
    if (!element) return
    pinnedToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48
    setAtBottom(pinnedToBottom.current)
  }
  const pinToBottom = useCallback(() => {
    pinnedToBottom.current = true
    setAtBottom(true)
  }, [])
  const scrollToLatest = () => {
    if (conversationRef.current) conversationRef.current.scrollTop = conversationRef.current.scrollHeight
    pinToBottom()
  }
  // Settings unmounts the conversation screen; a reader at its bottom is taken back there when it
  // returns.
  useLayoutEffect(() => {
    if (!active || !pinnedToBottom.current) return
    const element = conversationRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [active, active?.messages, active?.liveText, active?.status, settingsOpen])
  // The keyboard and the growing composer shrink the history: a reader at its bottom stays there.
  useEffect(() => {
    const element = conversationRef.current
    if (!element) return
    const observer = new ResizeObserver(() => {
      if (pinnedToBottom.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [active, settingsOpen])

  return { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest }
}

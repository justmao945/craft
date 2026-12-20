import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { Conversation } from './conversations'

/** Keeps a reader at the latest message: new content, the keyboard and the growing composer scroll
 *  the history only while the reader is at its bottom; scrolling up detaches. */
export function useConversationScroll({ active, input, composerRef }: {
  active?: Conversation
  input: string
  composerRef: RefObject<HTMLTextAreaElement | null>
}) {
  const [atBottom, setAtBottom] = useState(true)
  const conversationRef = useRef<HTMLDivElement>(null)
  const pinnedToBottom = useRef(true)
  const contentObserver = useRef<ResizeObserver>(null)
  const observedContent = useRef<{ element: HTMLDivElement; content: Element | null }>(null)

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
  useLayoutEffect(() => {
    if (!active || !pinnedToBottom.current) return
    const element = conversationRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [active, active?.messages, active?.liveText, active?.status])
  // The keyboard and composer resize the viewport; cards, images and streamed Markdown resize its
  // contents. Watching only the scroll element misses the latter, including a card whose App data
  // arrives after the message commit. In either case only a reader already at the bottom follows.
  useLayoutEffect(() => {
    const element = conversationRef.current
    if (!element) return
    const content = element.firstElementChild
    const previous = observedContent.current
    if (previous?.element === element && previous.content === content) return
    contentObserver.current?.disconnect()
    const observer = new ResizeObserver(() => {
      if (pinnedToBottom.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    if (content) observer.observe(content)
    contentObserver.current = observer
    observedContent.current = { element, content }
  })
  useLayoutEffect(() => () => {
    contentObserver.current?.disconnect()
    contentObserver.current = undefined
  }, [])

  return { atBottom, conversationRef, onConversationScroll, pinToBottom, scrollToLatest }
}

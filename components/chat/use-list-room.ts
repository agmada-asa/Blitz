"use client"

/**
 * Decides whether the Chat page's list of chats stays beside a conversation that
 * has a source open. It does while all three fit. The source gives up width
 * first, and the list only goes when that isn't enough, or when the learner has
 * dragged the source wider than what is left.
 */

import { useCallback, useEffect, useRef, useState } from "react"

/** Room the chat keeps beside a source, in pixels, matching the `30rem` in `SOURCE_WIDTH`. */
export const CHAT_MIN_WIDTH = 480

/** The narrowest a source is made to keep the list, in pixels. It can be dragged narrower. */
const SOURCE_BESIDE_LIST = 480

/**
 * Whether the list has to go.
 * @param spare What the page has beside the list and the narrowest chat, in pixels.
 * @param dragged The width the learner gave the source, or null when it takes what suits the window.
 */
export function crowdsList(spare: number, dragged: number | null): boolean {
  return dragged === null ? spare < SOURCE_BESIDE_LIST : dragged > spare
}

/**
 * Follows the room there is as the window and the source change size.
 * @returns Refs for the page and for the part of the list that always has its full width, whether a
 *   source would leave the list without room, and what to call with the source's dragged width.
 */
export function useListRoom() {
  const pageRef = useRef<HTMLElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const draggedRef = useRef<number | null>(null)
  const [crowded, setCrowded] = useState(false)

  const measure = useCallback((): void => {
    const page = pageRef.current
    const list = listRef.current
    if (page && list) setCrowded(crowdsList(page.clientWidth - list.offsetWidth - CHAT_MIN_WIDTH, draggedRef.current))
  }, [])

  useEffect(() => {
    const observer = new ResizeObserver(measure)
    for (const element of [pageRef.current, listRef.current]) if (element) observer.observe(element)
    return () => observer.disconnect()
  }, [measure])

  const onSourceWidth = useCallback(
    (dragged: number | null): void => {
      draggedRef.current = dragged
      measure()
    },
    [measure]
  )

  return { pageRef, listRef, crowded, onSourceWidth }
}

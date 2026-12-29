"use client"

/** Holds the notes a learner has put on a chat's replies but not sent yet. */

import { useCallback, useState } from "react"

import type { FloatingAnnotation } from "@/components/chat/floating-annotation-chip"

/** Unsent annotations and the ways to change them. */
export type DraftAnnotations = ReturnType<typeof useDraftAnnotations>

/** Numbers annotations from 1, in order. */
function numbered(annotations: FloatingAnnotation[]): FloatingAnnotation[] {
  return annotations.map((item, index) => ({ ...item, number: index + 1 }))
}

/** Keeps the unsent annotations of the chat on screen, and which one is open. */
export function useDraftAnnotations() {
  const [items, setItems] = useState<FloatingAnnotation[]>([])
  const [expandedId, setExpandedId] = useState<string>()

  /**
   * Creates a new draft annotation anchored to the selected text on an assistant reply, and opens it.
   *
   * @param typed - What the learner typed to start it, if they did.
   */
  const add = useCallback((messageId: string, selectedText: string, typed?: string): void => {
    const id = crypto.randomUUID()
    const now = Date.now()
    setItems((current) =>
      numbered([
        ...current.filter((item) => item.note.trim().length > 0),
        {
          id,
          number: 0,
          messageId,
          selectedText,
          note: "",
          ...(typed ? { typed } : {}),
          createdAt: now,
          isDraft: true,
        },
      ])
    )
    setExpandedId(id)
  }, [])

  /** Deletes one draft annotation and renumbers remaining draft annotations. */
  const remove = (id: string): void => {
    setItems((current) => numbered(current.filter((item) => item.id !== id)))
    setExpandedId((current) => (current === id ? undefined : current))
  }

  return {
    items,
    expandedId,
    /** The ones with something written on them, which a message carries. */
    written: items.filter((item) => item.note.trim().length > 0),
    /** Puts back annotations whose message couldn't be sent. */
    restore: setItems,
    expand: (id: string): void => setExpandedId(id),
    /** Opens one floating annotation chip, or closes it. */
    toggle: (id: string): void =>
      setExpandedId((current) => (current === id ? undefined : id)),
    add,
    remove,
    /** Saves an edited note for one draft annotation, or deletes it if the note is empty. */
    save: (id: string, note: string): void => {
      const trimmed = note.trim()
      if (!trimmed) return remove(id)
      setItems((current) =>
        current.map((item) => (item.id === id ? { ...item, note: trimmed } : item))
      )
      setExpandedId(undefined)
    },
    /** Removes the ones on replies that are leaving the chat. */
    removeFrom: (messageIds: ReadonlySet<string>): void =>
      setItems((current) => numbered(current.filter((item) => !messageIds.has(item.messageId)))),
    /** Removes them all, once sent or left behind. */
    clear: (): void => {
      setItems([])
      setExpandedId(undefined)
    },
  }
}

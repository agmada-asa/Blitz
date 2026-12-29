"use client"

/**
 * Whether project icons show, set in Settings: once for the Library and
 * project pages, and once for chats, each on its own. Like the theme and the
 * message box, the choice is kept in this browser, follows changes made in
 * other tabs, and still applies in this tab when the browser won't save it.
 */

import { useSyncExternalStore } from "react"

/** Where icons can be turned off: the Library and project pages, or the chat list and chat header. */
export type IconPlace = "projects" | "chats"

/** Local-storage key for each place. Icons show unless the key holds "off". */
const STORAGE_KEYS: Record<IconPlace, string> = {
  projects: "blitz-project-icons",
  chats: "blitz-chat-icons",
}

/** Told when a choice changes in this tab, which the browser's own storage event doesn't cover. */
const listeners = new Set<() => void>()

/**
 * Choices that couldn't be saved, which still apply in this tab until the page is closed. Saved
 * ones aren't kept here, or this tab could miss a later change made in another.
 */
const unsaved: Partial<Record<IconPlace, boolean>> = {}

/** Reads whether icons show in a place, showing them when the choice is missing or unreadable. */
function readShown(place: IconPlace): boolean {
  const pending = unsaved[place]
  if (pending !== undefined) return pending
  try {
    return window.localStorage.getItem(STORAGE_KEYS[place]) !== "off"
  } catch {
    return true
  }
}

/**
 * Follows both choices in this tab and in others.
 * @returns A function that stops following them.
 */
function subscribe(listener: () => void): () => void {
  /** Takes a choice made in another tab over one made here. A null key means storage was cleared. */
  function onStorage(event: StorageEvent) {
    const place = (Object.keys(STORAGE_KEYS) as IconPlace[]).find(
      (key) => STORAGE_KEYS[key] === event.key
    )
    if (!place && event.key !== null) return
    if (place) delete unsaved[place]
    else
      for (const key of Object.keys(unsaved) as IconPlace[]) delete unsaved[key]
    listener()
  }
  listeners.add(listener)
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

/** Saves whether icons show in a place, and redraws everything in this tab that shows them. */
export function setIconsShown(place: IconPlace, shown: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS[place], shown ? "on" : "off")
    delete unsaved[place]
  } catch {
    unsaved[place] = shown
  }
  listeners.forEach((listener) => listener())
}

/**
 * Returns whether icons show in a place, and redraws the caller when that changes. The server, and
 * the first render in the browser, show them, since that is the default.
 */
export function useIconsShown(place: IconPlace): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readShown(place),
    () => true
  )
}

/**
 * Keeps a choice between two looks, such as the navigation or the panels: saved
 * in this browser, marked on the root element for the stylesheet, and followed
 * across tabs. `components/navigation-style.ts` and `components/panel-style.ts`
 * each hold one.
 */

import { useSyncExternalStore } from "react"

/** One choice, for the module that owns it to export under its own names. */
export type StyleChoice<Style extends string> = {
  /** Saves the choice and changes the page at once. */
  set: (style: Style) => void
  /** A hook that returns the current choice, and redraws the caller when it changes. */
  useStyle: () => Style
}

/**
 * Creates the choice. Call it once, at the top of a module.
 * @param key The local-storage key it is saved under.
 * @param mark The `data-` attribute of the root element that holds it, as `dataset` names it.
 * @param standard Used until the learner chooses, for an unknown or unreadable value, and while the server renders.
 * @param other The style that can be chosen instead.
 */
export function styleChoice<Style extends string>({
  key,
  mark,
  standard,
  other,
}: {
  key: string
  mark: string
  standard: Style
  other: Style
}): StyleChoice<Style> {
  /** Told when the choice changes in this tab, which the browser's own storage event doesn't cover. */
  const listeners = new Set<() => void>()

  /**
   * A choice that couldn't be saved, which still applies in this tab until the page is closed. A saved
   * one isn't kept here, or this tab could miss a later change made in another.
   */
  let unsaved: Style | undefined

  /** Reads the choice, falling back to the default when it is missing, unknown or unreadable. */
  function readStyle(): Style {
    if (unsaved) return unsaved
    try {
      return window.localStorage.getItem(key) === other ? other : standard
    } catch {
      return standard
    }
  }

  /** Supplies the default for server rendering. */
  function readServerStyle(): Style {
    return standard
  }

  /** Marks the choice on the page, for the stylesheet. */
  function applyStyle(): void {
    document.documentElement.dataset[mark] = readStyle()
  }

  /**
   * Follows the choice in this tab and in others.
   * @returns A function that stops following it.
   */
  function subscribe(listener: () => void): () => void {
    /** Takes a choice made in another tab over the one made here. A null key means storage was cleared. */
    function onStorage(event: StorageEvent) {
      if (event.key !== key && event.key !== null) return
      unsaved = undefined
      applyStyle()
      listener()
    }
    listeners.add(listener)
    window.addEventListener("storage", onStorage)
    return () => {
      listeners.delete(listener)
      window.removeEventListener("storage", onStorage)
    }
  }

  return {
    set(style) {
      try {
        window.localStorage.setItem(key, style)
        unsaved = undefined
      } catch {
        unsaved = style
      }
      applyStyle()
      listeners.forEach((listener) => listener())
    },
    useStyle: () => useSyncExternalStore(subscribe, readStyle, readServerStyle),
  }
}

/**
 * Browser storage that never throws, for choices and state Blitz can work without.
 *
 * A browser can refuse storage altogether (site data blocked) or refuse new
 * values (storage full). What it refuses is kept in memory instead, so it lasts
 * until the page closes.
 */

/** The storage methods Blitz uses, safe to call whatever the browser allows. */
export type BrowserStorage = {
  /** Returns the value kept for this visit, else the saved one, else null. */
  getItem(key: string): string | null
  /** Saves a value, or keeps it for this visit. Returns whether it was saved. */
  setItem(key: string, value: string): boolean
  /** Forgets a value, saved or not. */
  removeItem(key: string): void
  /**
   * Lets go of a value kept for this visit, because another tab has since saved
   * a newer one. A null key means the other tab cleared everything.
   */
  changedElsewhere(key: string | null): void
}

/**
 * Wraps one storage area.
 * @param area Returns the area. Called on every use, because reading
 *   `window.localStorage` itself throws when site data is blocked.
 */
export function browserStorage(area: () => Storage): BrowserStorage {
  /** Values the browser refused, which are newer than any it still has saved. */
  const unsaved = new Map<string, string>()
  return {
    getItem(key) {
      const kept = unsaved.get(key)
      if (kept !== undefined) return kept
      try {
        return area().getItem(key)
      } catch {
        return null
      }
    },
    setItem(key, value) {
      try {
        area().setItem(key, value)
        unsaved.delete(key)
        return true
      } catch {
        unsaved.set(key, value)
        return false
      }
    },
    removeItem(key) {
      unsaved.delete(key)
      try {
        area().removeItem(key)
      } catch {
        // Blocked storage has nothing saved to remove.
      }
    },
    changedElsewhere(key) {
      if (key === null) unsaved.clear()
      else unsaved.delete(key)
    },
  }
}

/** This browser's `localStorage`. Write to it only in the browser, never while rendering on the server. */
export const localStore = browserStorage(() => window.localStorage)

// Added as the module loads, so it runs before the listeners components add to read the new value.
if (typeof window !== "undefined")
  window.addEventListener("storage", (event) => localStore.changedElsewhere(event.key))

/** This tab's `sessionStorage`. Write to it only in the browser, never while rendering on the server. */
export const sessionStore = browserStorage(() => window.sessionStorage)

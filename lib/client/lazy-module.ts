/**
 * Code that is downloaded after the page, and keeps being asked for until it
 * arrives. `React.lazy` and `next/dynamic` remember a failed download for good,
 * so a dropped connection would leave a feature broken until a reload.
 */

/** A module fetched on demand. */
export type LazyModule<Module> = {
  /** Fetches the module once; after a failure the next call fetches again. */
  load: () => Promise<Module>
  /** The module, once it has arrived. */
  loaded: () => Module | undefined
  /** Whether a download has failed and none has succeeded since. */
  failed: () => boolean
  /** Calls `listener` when either of those changes. Returns how to stop. */
  subscribe: (listener: () => void) => () => void
}

/**
 * Wraps a dynamic import. Nothing is fetched until `load` is called.
 * @param importModule Returns `import("…")` with a literal path, so the bundler splits it off.
 */
export function lazyModule<Module>(importModule: () => Promise<Module>): LazyModule<Module> {
  let arrived: Module | undefined
  let pending: Promise<Module> | undefined
  let failing = false
  const listeners = new Set<() => void>()
  /** Tells whoever is watching that something changed. */
  const announce = () => listeners.forEach((listener) => listener())
  return {
    load: () =>
      (pending ??= importModule().then(
        (value) => {
          arrived = value
          failing = false
          announce()
          return value
        },
        (failure: unknown) => {
          pending = undefined
          failing = true
          announce()
          throw failure
        }
      )),
    loaded: () => arrived,
    failed: () => failing,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

/** The longest wait between tries, in milliseconds. */
const LONGEST_WAIT = 10_000

/**
 * Downloads a module now and tries again until it arrives: after a growing wait,
 * and as soon as the browser says it is back online. The wait covers what the
 * browser can't see, such as Blitz itself restarting.
 * @param lazy The module to fetch.
 * @param page Where the `online` event is heard, normally `window`.
 * @returns Stops trying.
 */
export function keepLoading<Module>(lazy: LazyModule<Module>, page: EventTarget): () => void {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let wait = 1_000
  /** Tries once, and books the next try if it fails. */
  const attempt = () => {
    clearTimeout(timer)
    lazy.load().catch(() => {
      if (stopped) return
      clearTimeout(timer)
      timer = setTimeout(attempt, wait)
      wait = Math.min(wait * 2, LONGEST_WAIT)
    })
  }
  attempt()
  page.addEventListener("online", attempt)
  return () => {
    stopped = true
    clearTimeout(timer)
    page.removeEventListener("online", attempt)
  }
}

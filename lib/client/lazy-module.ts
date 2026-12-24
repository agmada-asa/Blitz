/**
 * Code that is downloaded only when it is wanted, in a way that can be tried
 * again. `React.lazy` and `next/dynamic` remember a failed download for good,
 * so a dropped connection would leave a feature broken until a reload.
 */

/** A module fetched on demand. */
export type LazyModule<Module> = {
  /** Fetches the module once; after a failure the next call fetches again. */
  load: () => Promise<Module>
  /** The module, once it has arrived. */
  loaded: () => Module | undefined
}

/**
 * Wraps a dynamic import. Nothing is fetched until `load` is called.
 * @param importModule Returns `import("…")` with a literal path, so the bundler splits it off.
 */
export function lazyModule<Module>(importModule: () => Promise<Module>): LazyModule<Module> {
  let arrived: Module | undefined
  let pending: Promise<Module> | undefined
  return {
    load: () =>
      (pending ??= importModule().then(
        (value) => (arrived = value),
        (failure: unknown) => {
          pending = undefined
          throw failure
        }
      )),
    loaded: () => arrived,
  }
}

/** How one opening's download is going. */
export type LazyStatus = "idle" | "loading" | "failed" | "arrived"

/**
 * Follows the download for something on screen. A failure stays until it is
 * retried or stopped, so it is shown rather than tried again straight away.
 * @param lazy The module to fetch.
 */
export function lazyAttempt<Module>(lazy: LazyModule<Module>) {
  let status: LazyStatus = "idle"
  /** Counts tries, so one that has been stopped can't report its outcome. */
  let tries = 0
  const listeners = new Set<() => void>()

  /** Records an outcome and tells whoever is watching. */
  function become(next: LazyStatus): void {
    status = next
    for (const listener of listeners) listener()
  }

  /** Fetches the module. */
  function fetchModule(): void {
    const mine = ++tries
    become("loading")
    lazy.load().then(
      () => mine === tries && become("arrived"),
      () => mine === tries && become("failed")
    )
  }

  return {
    status: (): LazyStatus => status,
    /** Calls `listener` after every change. Returns how to stop. */
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    /** Fetches, unless this opening already is or has an outcome. */
    start: (): void => {
      if (status === "idle") fetchModule()
    },
    /** Tries again after a failure. */
    retry: (): void => {
      if (status === "failed") fetchModule()
    },
    /** Forgets this opening, so the next `start` fetches again. */
    stop: (): void => {
      tries++
      become("idle")
    },
  }
}

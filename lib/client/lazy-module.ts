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

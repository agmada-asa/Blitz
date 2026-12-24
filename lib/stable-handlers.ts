/**
 * Event handlers that keep their identity while the code behind them is replaced,
 * so a memoised child given them is never redrawn for their sake and never calls
 * an old one. `hooks/use-stable-handlers.ts` ties this to a component's renders.
 */

/** Event handlers by name. */
export type Handlers<T> = { [Name in keyof T]: (...args: never[]) => unknown }

/**
 * Wraps a set of handlers in functions that never change.
 *
 * @param initial - The first handlers; later sets must have the same names.
 * @returns `stable`, whose members call whatever `update` was last given, and `update`.
 */
export function createStableHandlers<T extends Handlers<T>>(
  initial: T
): { stable: T; update: (next: T) => void } {
  let latest = initial
  return {
    stable: Object.fromEntries(
      Object.keys(initial).map((name) => [
        name,
        (...args: never[]) => latest[name as keyof T](...args),
      ])
    ) as T,
    update: (next) => {
      latest = next
    },
  }
}

"use client"

/**
 * Gives memoised children event handlers that keep their identity across renders
 * while still running the newest code, so passing one down never forces a render.
 */

import { useLayoutEffect, useRef, useState } from "react"

/** Event handlers by name. */
type Handlers<T> = { [Name in keyof T]: (...args: never[]) => unknown }

/**
 * Wraps a set of handlers in functions that never change.
 *
 * @param handlers - This render's handlers, under the same names every render.
 * @returns One object for the component's lifetime; calling a member runs the
 *   handler of that name from the last committed render. Call them from events
 *   and effects only, never while rendering.
 */
export function useStableHandlers<T extends Handlers<T>>(handlers: T): T {
  const latest = useRef(handlers)
  useLayoutEffect(() => {
    latest.current = handlers
  })
  const [stable] = useState(
    () =>
      Object.fromEntries(
        Object.keys(handlers).map((name) => [
          name,
          (...args: never[]) => latest.current[name as keyof T](...args),
        ])
      ) as T
  )
  return stable
}

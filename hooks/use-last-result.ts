"use client"

/**
 * Keeps a query's last result on screen while it loads again. A query that
 * takes the current minute (see `use-minute-clock.ts`) starts over each time
 * the minute changes, and showing its loading state then would drop the
 * learner's tab, scroll position and the button they opened a chat from.
 */

import { useState } from "react"

/**
 * Returns the newest result, or the one before it while the next is loading.
 * @param result What the query returned; undefined while it loads.
 * @param subject What the query is about, such as a project ID. Results for an earlier subject are never returned.
 */
export function useLastResult<Result>(result: Result | undefined, subject: string): Result | undefined {
  const [last, setLast] = useState({ result, subject })
  if (last.subject !== subject || (result !== undefined && last.result !== result))
    setLast({ result, subject })
  if (result !== undefined) return result
  return last.subject === subject ? last.result : undefined
}

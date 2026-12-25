"use client"

/**
 * Keeps one identity for data that is worked out afresh but hasn't changed, so what
 * is memoised on it stays as it is. Interactive pages use it, since they are worked
 * out again for every write of a reply.
 */

import { useState } from "react"

import { sameValue } from "@/lib/same-value"

/**
 * Holds on to a value for as long as later ones hold the same data.
 *
 * @param value - This render's value. Memoise it where it is made, so it is one
 *   object until what it is made from changes.
 * @returns The earlier value while the two hold the same data, else this one.
 */
export function useKeptWhileSame<T>(value: T): T {
  const [kept, setKept] = useState(value)
  if (sameValue(kept, value)) return kept
  // React draws again straight away with the new value kept.
  setKept(() => value)
  return value
}

"use client"

/**
 * Reads where on a page a link goes, such as the message or page a search
 * result is about. The place is taken out of the address once read, so a reload
 * stays where the learner is, and following the same link again goes there
 * again.
 */

import { useSearchParams } from "next/navigation"
import { useEffect, useState } from "react"

/** Takes parts out of the page's address, without going anywhere. */
export function dropFromAddress(names: readonly string[]): void {
  const address = new URL(window.location.href)
  for (const name of names) address.searchParams.delete(name)
  window.history.replaceState(null, "", address)
}

/** Where the latest link went. */
export type Arrival<Name extends string> = {
  /** How many links have gone to a place on this page. 0 when it was opened without one. */
  count: number
  /** What the latest of them said. */
  place: Partial<Record<Name, string>>
}

/**
 * Follows the links that go to a place on this page.
 *
 * @param names - The parts of the address that say where. The same list each time.
 */
export function useArrival<Name extends string>(names: readonly Name[]): Arrival<Name> {
  const params = useSearchParams()
  const address = names.map((name) => params.get(name) ?? "").join("\n")
  const place = Object.fromEntries(
    names.flatMap((name) => {
      const value = params.get(name)
      return value ? [[name, value]] : []
    })
  ) as Partial<Record<Name, string>>
  const says = Object.keys(place).length > 0
  const [latest, setLatest] = useState({ address, count: says ? 1 : 0, place })
  // Taking the place out of the address changes it too, which isn't another link.
  if (latest.address !== address)
    setLatest(says ? { address, count: latest.count + 1, place } : { ...latest, address })

  useEffect(() => {
    if (says) dropFromAddress(names)
    // `address` stands for the names' values.
  }, [address, names, says])

  return latest
}

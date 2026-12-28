/**
 * Keeps a page up while the database is briefly too slow to answer. Convex stops
 * a query that runs for more than a second, which a busy computer can cause for
 * one that normally takes milliseconds. `useQuery` throws that failure, so a
 * single late answer replaced the whole page, and an unsent message with it.
 *
 * Here such a query keeps its last answer, or stays loading, and is asked again.
 * `components/convex-client-provider.tsx` applies it to the one browser client,
 * under `keepRecentQueries`.
 */

import type { ConvexReactClient } from "convex/react"
import { getFunctionName } from "convex/server"
import { convexToJson, type Value } from "convex/values"

import { isDatabaseBusyError } from "../convex-errors.ts"

/** How long to wait before each new try, in milliseconds. After the last one fails, the page is told. */
export const RETRY_DELAYS_MS: readonly number[] = [250, 500, 1_000, 2_000, 4_000, 8_000]

/** The one part of the browser client this changes. */
type Client = Pick<ConvexReactClient, "watchQuery">
/** A watch on one query, as the client hands it out. */
type Watch = ReturnType<ConvexReactClient["watchQuery"]>

/** One subscribed query, shared by everything on screen that uses it. */
type Asked = {
  /** Told of each new answer, and of a failure that lasts. */
  listeners: Set<() => void>
  /** The last good answer, shown while the query is asked again. */
  last: unknown
  /** Tries made since the last good answer. */
  tries: number
  /** Whether every try failed, so the failure is shown. */
  gaveUp: boolean
  timer?: ReturnType<typeof setTimeout>
  /** Ends the current subscription. */
  stop: () => void
}

/**
 * Changes a client so that a query the database was too busy to answer is asked
 * again instead of failing the page. Any other failure passes straight through.
 *
 * @param client - The browser client; its `watchQuery` is replaced.
 * @param delays - Waits between tries, shortened by tests.
 */
export function retryBusyQueries(
  client: Client,
  delays: readonly number[] = RETRY_DELAYS_MS
): void {
  const watchQuery = client.watchQuery.bind(client)
  const asked = new Map<string, Asked>()

  /** Subscribes a query, and handles each thing it answers until it is stopped. */
  const ask = (entry: Asked, watch: Watch): void => {
    entry.stop = watch.onUpdate(() => {
      // Convex may have answered again by itself, so an older wait has nothing left to do.
      clearTimeout(entry.timer)
      try {
        entry.last = watch.localQueryResult()
        entry.tries = 0
        entry.gaveUp = false
      } catch (error) {
        if (isDatabaseBusyError(error) && entry.tries < delays.length) {
          entry.timer = setTimeout(() => {
            // Convex runs a query again only for a new subscription.
            entry.stop()
            ask(entry, watch)
          }, delays[entry.tries])
          entry.tries += 1
          return
        }
        entry.gaveUp = true
      }
      for (const listener of [...entry.listeners]) listener()
    })
  }

  client.watchQuery = ((query, ...rest) => {
    const watch = watchQuery(query, ...rest)
    const args = (rest[0] ?? {}) as Record<string, Value>
    const key = getFunctionName(query) + JSON.stringify(convexToJson(args))
    /** What this watch subscribed to. `client.query` reads its answer just after it unsubscribes. */
    let subscribedTo: Asked | undefined

    return {
      ...watch,
      localQueryResult: () => {
        const entry = asked.get(key) ?? subscribedTo
        try {
          const answer = watch.localQueryResult()
          // Between two tries the client has no answer of its own.
          return answer === undefined ? entry?.last : answer
        } catch (error) {
          if (entry?.gaveUp || !isDatabaseBusyError(error)) throw error
          // Without an entry this is a failure left from an earlier visit, and
          // reads as loading: the page is about to subscribe, which asks again.
          return entry?.last
        }
      },
      onUpdate: (callback: () => void) => {
        let entry = asked.get(key)
        if (!entry) {
          entry = {
            listeners: new Set(),
            last: undefined,
            tries: 0,
            gaveUp: false,
            stop: () => {},
          }
          asked.set(key, entry)
          ask(entry, watch)
        }
        const subscribed = entry
        subscribedTo = entry
        // Its own function each time, so one callback can be registered twice.
        const listener = () => callback()
        subscribed.listeners.add(listener)
        return () => {
          if (!subscribed.listeners.delete(listener) || subscribed.listeners.size) return
          clearTimeout(subscribed.timer)
          subscribed.stop()
          asked.delete(key)
        }
      },
    }
  }) as Client["watchQuery"]
}

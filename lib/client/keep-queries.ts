/**
 * Keeps the queries behind the main pages subscribed for a few minutes after a
 * learner leaves them, so going back shows the page at once instead of loading
 * it again. Convex drops a query with its last user; this holds one more
 * subscription of its own, so what is shown is always live data and never a
 * saved copy. `components/convex-client-provider.tsx` applies it to the one
 * browser client.
 */

import type { ConvexReactClient } from "convex/react"
import { getFunctionName } from "convex/server"
import { convexToJson, type Value } from "convex/values"

/**
 * The only queries kept, all read by a page to show something. Anything that
 * fills a form or editor from its first answer, shows settings or an account,
 * or is costly to run again stays off this list and behaves as Convex does.
 */
export const KEPT_QUERIES: ReadonlySet<string> = new Set([
  // Library and module
  "projects:listProjects",
  "projects:getProject",
  "units:listForProject",
  // The Library's Today panel
  "progress:todayHistory",
  "progress:todayLive",
  // Lesson
  "units:get",
  "teach:answeredQuizzes",
  // Sources
  "sources:listForManager",
  "projectAgents:listArtifacts",
  // Practice
  "practice:overview",
  "progress:readiness",
  "exam:listPapers",
  // Chat
  "workspaceChats:list",
  "workspaceChats:transcript",
  "workspaceChats:liveReply",
])

/** How long a query stays subscribed after its last user leaves. */
export const KEEP_MS = 3 * 60_000
/** Most unused queries kept at once; the one left longest ago goes first. */
export const KEEP_LIMIT = 30
/** Most unused chat transcripts among them, since one can run to megabytes. */
export const KEEP_TRANSCRIPTS = 6

/** The one part of the browser client this changes. */
type Client = Pick<ConvexReactClient, "watchQuery">
/** A watch on one query, as the client hands it out. */
type Watch = ReturnType<ConvexReactClient["watchQuery"]>

/** One listed query that is subscribed, whether or not anything on screen uses it. */
type Held = {
  name: string
  /** The query and its arguments without `now`, shared by each minute's version. */
  family: string
  /** The chat the query reads, for those that read one. */
  chatId?: string
  watch: Watch
  /** Subscriptions from the app itself; at 0 only this module holds the query. */
  users: number
  /** Ends this module's own subscription. */
  release: () => void
  expiry?: ReturnType<typeof setTimeout>
}

/** A page's visibility, as much of `document` as this needs. */
type Visibility = Pick<
  Document,
  "visibilityState" | "addEventListener" | "removeEventListener"
>

/** Limits, shortened by tests. */
type Options = {
  keepMs?: number
  limit?: number
  transcripts?: number
  page?: Visibility
}

/** Reads a watch's answer, treating a failed query as having none. */
function answerOf(watch: Watch): unknown {
  try {
    return watch.localQueryResult()
  } catch {
    return undefined
  }
}

/** Whether a watch's query has failed, as one for a deleted record can. */
function hasFailed(watch: Watch): boolean {
  try {
    watch.localQueryResult()
    return false
  } catch {
    return true
  }
}

/**
 * Changes a client so that queries in {@link KEPT_QUERIES} outlive their users.
 *
 * A kept query is dropped after {@link KEEP_MS} unused, when more than
 * {@link KEEP_LIMIT} are unused, when the tab is hidden, and when it fails.
 * A chat left while its reply is being written, or that starts one once left,
 * is not kept: each write would run its queries again for nobody.
 * A query that takes `now` answers with the previous minute's result until its
 * own arrives, after which the previous one is dropped.
 *
 * @param client - The browser client; its `watchQuery` is replaced.
 * @param options - Shorter limits and a stand-in page, for tests.
 * @returns A function that drops everything unused and restores the client.
 */
export function keepRecentQueries(
  client: Client,
  {
    keepMs = KEEP_MS,
    limit = KEEP_LIMIT,
    transcripts = KEEP_TRANSCRIPTS,
    page = typeof document === "undefined" ? undefined : document,
  }: Options = {}
): () => void {
  const original = client.watchQuery
  const watchQuery = original.bind(client)
  // Insertion order is the order queries were last left, oldest first.
  const held = new Map<string, Held>()

  /** Ends one kept subscription and forgets it. */
  const drop = (key: string) => {
    const entry = held.get(key)
    if (!entry) return
    held.delete(key)
    clearTimeout(entry.expiry)
    entry.release()
  }

  /** Drops every query nothing on screen uses. */
  const dropUnused = () => {
    for (const [key, entry] of held) if (!entry.users) drop(key)
  }

  /** Drops the oldest unused queries above the two limits. */
  const trim = () => {
    let unused = 0
    let chats = 0
    // Newest first, so what is over a limit is what was left longest ago.
    for (const [key, entry] of [...held].reverse()) {
      if (entry.users) continue
      const chat = entry.name === "workspaceChats:transcript"
      if (unused >= limit || (chat && chats >= transcripts)) drop(key)
      else {
        unused += 1
        if (chat) chats += 1
      }
    }
  }

  // Chats last seen with a reply being written, until one is opened again.
  const replying = new Set<string>()

  /** Drops an unused chat's queries if a reply is being written in it. */
  const dropReplying = (chatId: string | undefined) => {
    if (!chatId) return
    for (const entry of held.values())
      if (entry.chatId === chatId && entry.name === "workspaceChats:liveReply") {
        const writing = answerOf(entry.watch)
        if (!entry.users && Array.isArray(writing) && writing.length)
          replying.add(chatId)
      }
    if (!replying.has(chatId)) return
    for (const [key, entry] of held)
      if (entry.chatId === chatId && !entry.users) drop(key)
  }

  /** Reacts to a kept query's new answer: drops it if failed, or the minutes before it. */
  const settle = (key: string) => {
    const entry = held.get(key)
    if (!entry) return
    if (hasFailed(entry.watch)) {
      if (!entry.users) drop(key)
      return
    }
    if (entry.watch.localQueryResult() === undefined) return
    for (const [other, sibling] of held)
      if (other !== key && sibling.family === entry.family && !sibling.users)
        drop(other)
    dropReplying(entry.chatId)
  }

  client.watchQuery = ((query, ...rest) => {
    const watch = watchQuery(query, ...rest)
    const name = getFunctionName(query)
    if (!KEPT_QUERIES.has(name)) return watch

    const args = (rest[0] ?? {}) as Record<string, Value>
    const { now, ...others } = args
    const family = name + JSON.stringify(convexToJson(others))
    const key = now === undefined ? family : `${family}@${String(now)}`

    return {
      ...watch,
      localQueryResult: () => {
        const answer = watch.localQueryResult()
        if (answer !== undefined || now === undefined) return answer
        // Until this minute's answer arrives, show the newest earlier one.
        let previous: unknown
        for (const [other, entry] of held)
          if (other !== key && entry.family === family)
            previous = answerOf(entry.watch) ?? previous
        return previous
      },
      onUpdate: (callback: () => void) => {
        const stop = watch.onUpdate(callback)
        let entry = held.get(key)
        if (!entry) {
          entry = {
            name,
            family,
            chatId: typeof args.chatId === "string" ? args.chatId : undefined,
            watch,
            users: 0,
            release: watch.onUpdate(() => settle(key)),
          }
          held.set(key, entry)
        }
        const subscribed = entry
        subscribed.users += 1
        clearTimeout(subscribed.expiry)
        // Back on this chat: whether it is still replying is judged afresh.
        if (name === "workspaceChats:liveReply" && subscribed.chatId)
          replying.delete(subscribed.chatId)
        // Already answered, so no update will come to drop earlier minutes.
        settle(key)

        let stopped = false
        return () => {
          if (stopped) return
          stopped = true
          stop()
          subscribed.users -= 1
          if (subscribed.users || held.get(key) !== subscribed) return
          if (page?.visibilityState === "hidden" || hasFailed(watch)) {
            drop(key)
            return
          }
          held.delete(key)
          held.set(key, subscribed)
          subscribed.expiry = setTimeout(() => drop(key), keepMs)
          trim()
          dropReplying(subscribed.chatId)
        }
      },
    }
  }) as Client["watchQuery"]

  /** A hidden tab keeps nothing, so a phone coming back reloads only what it shows. */
  const onVisibilityChange = () => {
    if (page?.visibilityState === "hidden") dropUnused()
  }
  page?.addEventListener("visibilitychange", onVisibilityChange)

  return () => {
    dropUnused()
    page?.removeEventListener("visibilitychange", onVisibilityChange)
    client.watchQuery = original
  }
}

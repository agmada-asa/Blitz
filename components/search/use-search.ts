"use client"

/**
 * Loads what search looks through, and finds what matches.
 *
 * Names are listed once for everything in Blitz and kept between openings, so
 * typing finds them at once. Projects are read a few at a time and each on its
 * own, so the list fills in as they arrive and one that can't be read doesn't
 * lose the rest. Words inside things are asked of the server as the learner
 * types: each kind arrives by itself, and one that fails says so without
 * hiding the others.
 */

import { useConvex } from "convex/react"
import { useCallback, useDeferredValue, useEffect, useMemo, useState, useSyncExternalStore } from "react"

import type { SearchApp } from "@/app/api/search/app/route"
import { api } from "@/convex/_generated/api"
import type { Doc, Id } from "@/convex/_generated/dataModel"
import { desktopAppAnswersLinks, isMacBrowser } from "@/lib/client/desktop-links"
import { isWide } from "@/lib/client/wide-window"
import type { ProjectAudioItem } from "@/lib/project-audio-types"
import {
  chatEntries,
  guideEntries,
  NO_HITS,
  projectEntries,
  withHits,
  type ProjectContents,
  type SearchHits,
} from "@/lib/search-entries"
import {
  readSearch,
  searchEntries,
  type SearchEntry,
  type SearchFilters,
  type SearchFound,
} from "@/lib/search"
import { settingEntries } from "@/lib/settings-list"

/** How long the list is used before opening search again reads it afresh. */
const FRESH_FOR_MS = 15_000

/** Projects read at once. */
const PROJECTS_AT_ONCE = 4

/** How long typing has to pause before the server is asked, in milliseconds. */
const PAUSE_MS = 140

/** A project with everything in it, as far as it could be read. */
export type SearchProject = ProjectContents & { project: Doc<"projects"> }

/** Everything there is to find by name, and how far loading it has got. */
export type Catalogue = {
  entries: readonly SearchEntry[]
  projects: ReadonlyMap<string, SearchProject>
  /** The guide and what this copy of Blitz has. */
  app: SearchApp | null
  loading: boolean
  /** Whether some of it couldn't be read. */
  incomplete: boolean
  loadedAt: number
}

/** The list every opening shares. Replaced whole, never changed in place. */
let catalogue: Catalogue = {
  entries: [],
  projects: new Map(),
  app: null,
  loading: false,
  incomplete: false,
  loadedAt: 0,
}
const listeners = new Set<() => void>()

/** Replaces the list and tells whoever is showing it. */
function publish(next: Partial<Catalogue>): void {
  catalogue = { ...catalogue, ...next }
  listeners.forEach((listener) => listener())
}

/** Calls back whenever the list changes; returns how to stop. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Reads the list as it is now. */
const current = (): Catalogue => catalogue

/** Fetches JSON from one of Blitz's own routes. */
async function fetchJson<Value>(url: string, init?: RequestInit): Promise<Value> {
  const response = await fetch(url, init)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return (await response.json()) as Value
}

/** Returns a promise's value, or nothing when it fails, which is logged. */
async function orNothing<Value>(promise: Promise<Value>): Promise<Value | undefined> {
  try {
    return await promise
  } catch (error) {
    console.warn("Something to search could not be loaded", error)
    return undefined
  }
}

/** Reads everything one project holds. */
async function readProject(
  convex: ReturnType<typeof useConvex>,
  project: Doc<"projects">
): Promise<{ contents: SearchProject; complete: boolean }> {
  const projectId = project._id
  const [course, lessons, papers, labs, audio] = await Promise.all([
    orNothing(convex.query(api.units.listForProject, { projectId })),
    orNothing(convex.query(api.search.lessonsAndCards, { projectId })),
    orNothing(convex.query(api.exam.listPapers, { projectId })),
    orNothing(convex.query(api.labs.list, { projectId })),
    orNothing(
      fetchJson<{ items: ProjectAudioItem[] }>(`/api/projects/${encodeURIComponent(projectId)}/audio`)
    ),
  ])
  return {
    contents: { project, course, lessons, papers, labs, recordings: audio?.items },
    complete: Boolean(course && lessons !== undefined && papers && labs && audio),
  }
}

/** Whether this browser offers to open links in the Mac app, as Settings decides it. */
async function opensLinks(): Promise<boolean> {
  if (window.blitzDesktop || !isMacBrowser(navigator.userAgent, navigator.maxTouchPoints)) return false
  return desktopAppAnswersLinks()
}

/** Reads everything again, unless that is already happening. The old list stays up until there is a new one. */
async function load(convex: ReturnType<typeof useConvex>): Promise<void> {
  if (catalogue.loading) return
  const first = !catalogue.loadedAt
  publish({ loading: true, incomplete: false })
  let app: SearchApp | undefined
  let about: SearchEntry[] = []
  // On its own, so the learner's material never waits for the guide and settings.
  const readingApp = Promise.all([orNothing(fetchJson<SearchApp>("/api/search/app")), orNothing(opensLinks())]).then(
    ([read, links]) => {
      app = read
      about = [
        ...settingEntries({
          speech: read?.speech.speaks ?? false,
          "desktop-links": links ?? false,
          updates: Boolean(read?.updates),
          beta: read?.beta !== undefined,
          "wide-window": isWide(),
        }),
        ...guideEntries(read?.guide ?? []),
      ]
    }
  )
  const [listed, chats] = await Promise.all([
    orNothing(convex.query(api.projects.listProjects, {})),
    orNothing(convex.query(api.workspaceChats.list, { archived: false })),
  ])
  const open = (listed ?? []).filter(({ archivedAt }) => !archivedAt)
  // Archiving a project leaves its chats as they were, so they are left out with it.
  const away = new Set<string>((listed ?? []).flatMap(({ _id, archivedAt }) => (archivedAt ? [_id] : [])))
  const chatting = chatEntries((chats ?? []).filter(({ projectId }) => !projectId || !away.has(projectId)))
  const projects = new Map<string, SearchProject>()
  const found = new Map<string, SearchEntry[]>()
  let complete = Boolean(listed && chats)
  /** Lists projects in their own order, however their answers came in. */
  const ordered = (): Pick<Catalogue, "entries" | "projects"> => ({
    entries: [...chatting, ...about, ...open.flatMap(({ _id }) => found.get(_id) ?? [])],
    projects: new Map(open.flatMap(({ _id }) => (projects.has(_id) ? [[_id, projects.get(_id)!]] : []))),
  })
  const waiting = [...open]
  /** Reads projects one after another until none are left. */
  const work = async (): Promise<void> => {
    for (let project = waiting.shift(); project; project = waiting.shift()) {
      const read = await readProject(convex, project)
      projects.set(project._id, read.contents)
      found.set(project._id, projectEntries(read.contents))
      complete &&= read.complete
      if (first) publish({ ...ordered(), app: app ?? null })
    }
  }
  await Promise.all([readingApp, ...Array.from({ length: PROJECTS_AT_ONCE }, work)])
  complete &&= app !== undefined
  publish({
    // With the server out of reach, the list there was is better than an empty one.
    ...(listed || first ? ordered() : {}),
    app: app ?? catalogue.app,
    loading: false,
    incomplete: !complete,
    // What couldn't be read is tried again the next time search opens.
    loadedAt: complete ? Date.now() : first ? 1 : catalogue.loadedAt,
  })
}

/** Gives everything there is to find by name, reading it while search is open. */
export function useCatalogue(open: boolean): Catalogue & { reload: () => void } {
  const convex = useConvex()
  const state = useSyncExternalStore(subscribe, current, current)
  const reload = useCallback(() => void load(convex), [convex])
  useEffect(() => {
    if (open && Date.now() - catalogue.loadedAt > FRESH_FOR_MS) reload()
  }, [open, reload])
  return { ...state, reload }
}

/** The kinds the server looks inside. Lessons and chats come together. */
const LOOKUPS = ["files", "conversations", "questions", "recordings"] as const
type Lookup = (typeof LOOKUPS)[number]

/** What the server has found for the newest search, and what is still to come. */
type Lookups = {
  /** The search `hits` belongs to. */
  text: string
  projectId: string | null
  hits: SearchHits
  waiting: readonly Lookup[]
  failed: readonly Lookup[]
}

/** Asks the server for one kind of match. */
async function ask(
  convex: ReturnType<typeof useConvex>,
  lookup: Lookup,
  text: string,
  projectId: Id<"projects"> | undefined
): Promise<Partial<SearchHits>> {
  const args = projectId ? { text, projectId } : { text }
  switch (lookup) {
    case "files":
      return { files: await convex.query(api.search.files, args) }
    case "conversations":
      return convex.query(api.search.conversations, args)
    case "questions":
      return { questions: await convex.query(api.search.questions, args) }
    case "recordings":
      return fetchJson<Pick<SearchHits, "recordings">>("/api/search/recordings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(args),
      })
  }
}

/**
 * Looks inside files, lessons, chats, questions and recordings for what was
 * typed, once typing pauses. What the last search found stays until the new
 * answers arrive, so the list doesn't empty between letters.
 */
function useLookups(text: string, projectId: string | null, open: boolean): Lookups & { retry: () => void } {
  const convex = useConvex()
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Lookups>({ text: "", projectId: null, hits: NO_HITS, waiting: [], failed: [] })

  useEffect(() => {
    let live = open
    if (!open || !readSearch(text).terms.length) {
      const clear = window.setTimeout(() => {
        setState({ text, projectId, hits: NO_HITS, waiting: [], failed: [] })
      })
      return () => window.clearTimeout(clear)
    }
    const timer = window.setTimeout(() => {
      setState((now) => ({ ...now, text, projectId, waiting: LOOKUPS, failed: [] }))
      for (const lookup of LOOKUPS)
        ask(convex, lookup, text, (projectId as Id<"projects"> | null) ?? undefined).then(
          (found) => {
            if (!live) return
            setState((now) => ({
              ...now,
              hits: { ...now.hits, ...found },
              waiting: now.waiting.filter((item) => item !== lookup),
            }))
          },
          (error: unknown) => {
            if (!live) return
            console.warn("Search could not look inside everything", error)
            setState((now) => ({
              ...now,
              waiting: now.waiting.filter((item) => item !== lookup),
              failed: [...now.failed, lookup],
            }))
          }
        )
    }, PAUSE_MS)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [convex, text, projectId, open, attempt])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return { ...state, retry }
}

/** What search shows. */
export type Search = {
  found: SearchFound
  catalogue: Catalogue
  /** Whether more may still arrive, so nothing found yet doesn't mean there is nothing. */
  searching: boolean
  /** Whether part of it couldn't be searched. */
  failed: boolean
  retry: () => void
}

/**
 * Finds what matches while search is open.
 *
 * @param text - What is in the search box.
 * @param filters - What the results are narrowed to.
 */
export function useSearch(text: string, filters: SearchFilters, open: boolean): Search {
  const { reload, ...catalogue } = useCatalogue(open)
  // Typing stays quick in a large Library: the list may catch up a moment later.
  const typed = useDeferredValue(text)
  const query = useMemo(() => readSearch(typed), [typed])
  // Within a project the server is asked only for that one, which can find more in it.
  const { hits, waiting, failed, retry: retryLookups, ...asked } = useLookups(query.text, filters.projectId, open)
  const entries = useMemo(
    () => (query.text ? withHits(catalogue.entries, hits) : catalogue.entries),
    [catalogue.entries, hits, query.text]
  )
  const { kind, projectId } = filters
  const found = useMemo(() => searchEntries(entries, query, { kind, projectId }), [entries, query, kind, projectId])
  const behind = asked.text !== query.text || asked.projectId !== projectId
  const retry = useCallback(() => {
    reload()
    retryLookups()
  }, [reload, retryLookups])
  return {
    found,
    catalogue,
    searching:
      typed !== text || catalogue.loading || (query.terms.length > 0 && (behind || waiting.length > 0)),
    failed: !catalogue.loading && (catalogue.incomplete || failed.length > 0),
    retry,
  }
}

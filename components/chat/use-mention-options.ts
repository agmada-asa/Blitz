"use client"

/**
 * Loads everything an @ mention can name: each project's lessons, files, labs
 * and recordings, the projects themselves, and recent chats.
 *
 * It loads when the list first opens rather than with the chat, and is kept
 * between openings and chats, since reading a large Library takes a moment.
 * Projects are read a few at a time and on their own, so the list fills in as
 * they arrive and one that can't be read doesn't lose the rest.
 */

import { useConvex } from "convex/react"
import { useCallback, useEffect, useSyncExternalStore } from "react"

import { api } from "@/convex/_generated/api"
import type { Doc } from "@/convex/_generated/dataModel"
import type { MentionOption } from "@/lib/chat-mentions"
import type { ProjectAudioItem } from "@/lib/project-audio-types"

/** How long a loaded list is used before opening it again reads it afresh. */
const FRESH_FOR_MS = 30_000

/** Projects read at once. */
const PROJECTS_AT_ONCE = 4

/** What there is to mention, and how far loading it has got. */
type Loaded = {
  options: readonly MentionOption[]
  loading: boolean
  /** Whether nothing at all could be read. */
  failed: boolean
  loadedAt: number
}

/** The list every composer shares. Replaced whole, never changed in place. */
let loaded: Loaded = { options: [], loading: false, failed: false, loadedAt: 0 }
const listeners = new Set<() => void>()

/** Replaces the list and tells every composer. */
function publish(next: Partial<Loaded>): void {
  loaded = { ...loaded, ...next }
  listeners.forEach((listener) => listener())
}

/** Calls back whenever the list changes; returns how to stop. */
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Reads the list as it is now. */
const current = (): Loaded => loaded

/** Reads a project's recordings, which are kept in its folder rather than the database. */
async function recordingsOf(projectId: string): Promise<ProjectAudioItem[]> {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/audio`)
  if (!response.ok) throw new Error("Recordings could not be read")
  return ((await response.json()) as { items: ProjectAudioItem[] }).items
}

/** Returns a promise's value, or nothing when it fails, which is logged. */
async function orNothing<Value>(promise: Promise<Value>): Promise<Value | undefined> {
  try {
    return await promise
  } catch (error) {
    console.warn("Some things to mention could not be loaded", error)
    return undefined
  }
}

/** Lists what one project holds, with the project itself. */
async function projectOptions(
  convex: ReturnType<typeof useConvex>,
  project: Doc<"projects">
): Promise<{ options: MentionOption[]; complete: boolean }> {
  const projectId = project._id
  const [course, made, recordings] = await Promise.all([
    orNothing(convex.query(api.units.listForProject, { projectId })),
    orNothing(convex.query(api.labs.list, { projectId })),
    orNothing(recordingsOf(projectId)),
  ])
  const here = { projectId, where: project.title }
  const options: MentionOption[] = []
  for (const unit of course?.units ?? [])
    options.push({
      ...here,
      type: "lesson",
      id: unit.id,
      label: unit.title,
      unitId: unit.id,
      at: unit.teach?.updatedAt ?? unit.createdAt,
    })

  const listed = new Set<string>()
  /** Lists a file once, under the first unit it is in, unless it has no text to read. */
  const addFile = (
    source: NonNullable<typeof course>["unsortedSources"][number],
    unit?: { id: string; title: string }
  ): void => {
    if (source.status !== "ready" || !source.hasText || source.unsupported || listed.has(source.id)) return
    listed.add(source.id)
    options.push({
      ...here,
      ...(unit ? { where: unit.title, unitId: unit.id } : {}),
      type: "file",
      id: source.id,
      label: source.filename,
      at: source.createdAt,
    })
  }
  for (const unit of course?.units ?? []) for (const source of unit.sources) addFile(source, unit)
  for (const source of [...(course?.unsortedSources ?? []), ...(course?.referenceSources ?? [])])
    addFile(source)

  for (const lab of made?.labs ?? [])
    if (lab.title)
      options.push({
        ...here,
        type: "lab",
        id: lab.id,
        label: lab.title,
        unitId: course?.units.find(({ title }) => title === lab.unitTitle)?.id,
        at: lab.createdAt,
      })
  for (const item of recordings ?? [])
    if (item.status === "completed")
      options.push({
        ...here,
        type: "recording",
        id: item.id,
        label: item.title,
        unitId: item.unitId,
        at: item.createdAt,
      })
  options.push({
    type: "project",
    id: projectId,
    label: project.title,
    projectId,
    where: "",
    // A project was used when anything in it was.
    at: Math.max(project.createdAt, ...options.map(({ at }) => at)),
  })
  return { options, complete: Boolean(course && made && recordings) }
}

/** Reads everything again, unless that is already happening. The old list stays up until there is a new one. */
async function load(convex: ReturnType<typeof useConvex>): Promise<void> {
  if (loaded.loading) return
  const first = !loaded.options.length
  publish({ loading: true, failed: false })
  const [projects, chats] = await Promise.all([
    orNothing(convex.query(api.projects.listProjects, {})),
    orNothing(convex.query(api.workspaceChats.list, { archived: false })),
  ])
  const options: MentionOption[] = (chats ?? []).map((chat) => ({
    type: "chat",
    id: chat.id,
    label: chat.title,
    where: chat.projectTitle ?? "",
    ...(chat.projectId ? { projectId: chat.projectId } : {}),
    at: chat.updatedAt,
  }))
  let complete = Boolean(projects && chats)
  const waiting = (projects ?? []).filter(({ archivedAt }) => !archivedAt)
  /** Reads projects one after another until none are left. */
  const work = async (): Promise<void> => {
    for (let project = waiting.shift(); project; project = waiting.shift()) {
      const found = await projectOptions(convex, project)
      options.push(...found.options)
      complete &&= found.complete
      if (first) publish({ options: [...options] })
    }
  }
  await Promise.all(Array.from({ length: PROJECTS_AT_ONCE }, work))
  publish({
    // With the server out of reach, the list there was is better than an empty one.
    options: options.length ? options : loaded.options,
    loading: false,
    failed: !projects && !chats,
    // What couldn't be read is tried again the next time the list opens.
    loadedAt: complete ? Date.now() : 0,
  })
}

/**
 * Gives the list of things to mention, loading it when it is wanted.
 *
 * @param wanted - Whether the list is open.
 * @returns What there is so far, and `retry` for when it failed.
 */
export function useMentionOptions(wanted: boolean): Loaded & { retry: () => void } {
  const convex = useConvex()
  const state = useSyncExternalStore(subscribe, current, current)
  const retry = useCallback(() => void load(convex), [convex])
  useEffect(() => {
    if (wanted && Date.now() - loaded.loadedAt > FRESH_FOR_MS) retry()
  }, [wanted, retry])
  return { ...state, retry }
}

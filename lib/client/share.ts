/** Browser side of sharing: opening the dialogs from anywhere, and requests to the share routes. */
import type { ShareChoice, ShareContents, ShareTarget } from "@/lib/share/contents"
import type { ShareFileProblem, ShareManifest } from "@/lib/share/format"

import { SHARE_EXTENSION } from "../share/format.ts"

/** Browser event that opens the share dialog. */
export const SHARE_EVENT = "blitz:share"
/** Browser event that opens a file. */
export const IMPORT_EVENT = "blitz:import"

/** What a menu asks to share, with the name to show while it is looked up. */
export type ShareRequest = ShareTarget & { title: string }

/** Opens the share dialog. */
export function openShare(request: ShareRequest): void {
  window.dispatchEvent(new CustomEvent(SHARE_EVENT, { detail: request }))
}

/** Asks for a `.blitz` file and shows what is in it. */
export function openImport(): void {
  window.dispatchEvent(new Event(IMPORT_EVENT))
}

/**
 * The files the import picker offers, as an input's `accept`. A computer goes
 * by a file's ending, so it offers only `.blitz` files. Phones and tablets go
 * by the type an app gives the file, which for a `.blitz` file can be anything,
 * so a filter there could grey out a real one. They offer every file, and
 * Blitz says so when the one picked isn't its own.
 * @param userAgent `navigator.userAgent`.
 * @param maxTouchPoints `navigator.maxTouchPoints`. iPads, and Android tablets
 *   that ask for desktop sites, call themselves computers but have a touch
 *   screen. A Linux laptop with one looks the same, so it isn't filtered either.
 * @returns `.blitz`, or an empty string for any file.
 */
export function importAccept(userAgent: string, maxTouchPoints: number): string {
  if (/Android|iPhone|iPad|iPod/.test(userAgent)) return ""
  return /Windows/.test(userAgent) || maxTouchPoints <= 1 ? SHARE_EXTENSION : ""
}

/** Result of a request: its data, or an error in words for the learner. */
export type ShareResult<Data> = { data: Data; error?: undefined } | { data?: undefined; error: string }

/** Sends a request and reads its answer. */
async function ask<Data>(path: string, init: RequestInit, fallback: string): Promise<ShareResult<Data>> {
  try {
    const response = await fetch(path, init)
    const data = (await response.json().catch(() => null)) as (Data & { error?: string }) | null
    return response.ok && data ? { data } : { error: data?.error ?? fallback }
  } catch (error) {
    if (init.signal?.aborted) throw error
    return { error: "Check that Blitz is still running, then try again." }
  }
}

/** Shapes a JSON request. */
const json = (body: object, signal?: AbortSignal): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
  signal,
})

/** Lists what a thing has to share. */
export function loadShareContents({ kind, projectId, id }: ShareTarget, signal: AbortSignal) {
  return ask<ShareContents>(
    "/api/share/contents",
    json({ kind, projectId, id }, signal),
    "Blitz couldn't read what there is to share. Try again."
  )
}

/** Makes the file. */
export function makeShareFile({ kind, projectId, id }: ShareTarget, choice: ShareChoice, signal: AbortSignal) {
  return ask<{ token: string; filename: string; size: number }>(
    "/api/share/export",
    json({ kind, projectId, id, ...choice }, signal),
    "Blitz couldn't make the file. Try again."
  )
}

/** Has the browser download a file that was made. */
export function downloadShareFile(token: string): void {
  const link = document.createElement("a")
  link.href = `/api/share/export/${token}`
  link.download = ""
  document.body.append(link)
  link.click()
  link.remove()
}

/** A file that was opened, waiting to be added. */
export type OpenedShare = { token: string; size?: number; manifest: ShareManifest }

/**
 * Sends a file to Blitz to be read.
 * @returns What is in it, why it can't be added, or an error when it couldn't be sent.
 */
export async function openShareFile(
  file: File,
  signal: AbortSignal
): Promise<OpenedShare | { problem: ShareFileProblem } | { error: string }> {
  try {
    const response = await fetch("/api/share/import", { method: "POST", body: file, signal })
    const answer = (await response.json().catch(() => null)) as
      | (OpenedShare & { problem?: ShareFileProblem; error?: string })
      | null
    if (answer?.problem) return { problem: answer.problem }
    if (response.ok && answer?.token) return answer
    return { error: answer?.error ?? "Blitz couldn't read this file. Try again." }
  } catch (error) {
    if (signal.aborted) throw error
    return { error: "Check that Blitz is still running, then try again." }
  }
}

/** Reads a file that the Mac app opened. */
export function loadOpenedShare(token: string) {
  return ask<OpenedShare>(`/api/share/import/${encodeURIComponent(token)}`, {}, "This file isn't here any more. Open it again.")
}

/** Where a file's things went. */
export type AddedShare = { projectId: string; unitId?: string; paperId?: string; labId?: string }

/** Adds an opened file to a project, or to a new one. */
export function addOpenedShare(token: string, projectId: string | null) {
  return ask<AddedShare>(
    `/api/share/import/${encodeURIComponent(token)}`,
    json({ projectId }),
    "Blitz couldn't add this. Nothing was changed. Try again."
  )
}

/** Lets go of an opened file. It is deleted within a day anyway, so a failure doesn't matter. */
export function dropOpenedShare(token: string): void {
  void fetch(`/api/share/import/${encodeURIComponent(token)}`, { method: "DELETE" }).catch(() => undefined)
}

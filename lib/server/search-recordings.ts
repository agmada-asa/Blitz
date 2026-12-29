/**
 * Finds where words are said in audiobooks and podcasts. Their transcripts are
 * files in each project's folder rather than rows in the database, so search
 * asks the server for these. A transcript is kept in memory after it is first
 * read and read again only once its file changes.
 */

import { promises as fs } from "node:fs"

import type { ProjectAudioItem } from "@/lib/project-audio-types"
import { passageAround, readSearch, termTest, termsNeeded, withoutKind } from "@/lib/search"
import { listProjectAudio, projectTranscript } from "@/lib/server/project-audio"
import { resolveProjectFile } from "@/lib/server/project-files"

/** Lines read together, so words said across two or three of them still match. */
const LINES_TOGETHER = 3

/** Most transcripts kept in memory; the ones read longest ago go first. */
const MAX_KEPT = 200

/** A line of a transcript: when it starts, and its words. */
export type SpokenLine = { startSeconds: number; text: string }

/** A recording with the words in it, and where they are first said together. */
export type RecordingHit = {
  projectId: string
  audioId: string
  seconds: number
  passage: string
  /** The terms said there. */
  found: string[]
}

/** Transcripts read so far, by file, each with what it was read from. */
const kept = new Map<string, { version: string; lines: SpokenLine[] }>()

/** Reads a recording's lines, or none while it can't be played. */
async function linesOf(projectId: string, item: ProjectAudioItem): Promise<SpokenLine[]> {
  if (!item.audioUrl) return []
  const path = await resolveProjectFile(projectId, `Audio/${item.id}/transcript.json`)
  const file = await fs.stat(path).catch(() => null)
  if (!file) return []
  // An unfinished podcast is only searched as far as it can be played.
  const version = `${file.mtimeMs}:${file.size}:${item.madeSeconds ?? "all"}`
  const known = kept.get(path)
  kept.delete(path)
  if (known?.version === version) {
    kept.set(path, known)
    return known.lines
  }
  const recording = await projectTranscript(projectId, item.id)
  const lines = (recording?.transcript.segments ?? []).map(({ startSeconds, text }) => ({ startSeconds, text }))
  kept.set(path, { version, lines })
  for (const oldest of kept.keys()) {
    if (kept.size <= MAX_KEPT) break
    kept.delete(oldest)
  }
  return lines
}

/**
 * Finds the place in a transcript with the most of the words, the first of
 * them when several have as many.
 * @param text - What was typed.
 * @param title - The recording's title, which can have some of the words, but not all.
 * @returns Null when too few of the words are said near each other.
 */
export function whereSaid(
  lines: readonly SpokenLine[],
  text: string,
  title = ""
): Pick<RecordingHit, "seconds" | "passage" | "found"> | null {
  const query = readSearch(text)
  const every = [...new Set([...query.terms, ...withoutKind(query).terms])]
  const tests = every.map((term) => ({ term, test: termTest(term), counts: query.terms.includes(term) }))
  const said = lines.map((line) => tests.map(({ test }) => test.test(line.text)))
  const titled = tests.map(({ test }) => test.test(title))
  let best: { at: number; count: number } | null = null
  for (let at = 0; at < lines.length; at += 1) {
    if (!said[at].some((has, term) => has && tests[term].counts)) continue
    const near = said.slice(at, at + LINES_TOGETHER)
    const count = tests.filter(({ counts }, term) => counts && near.some((line) => line[term])).length
    const enough = tests.filter(
      ({ counts }, term) => counts && (titled[term] || near.some((line) => line[term]))
    ).length
    if (enough >= termsNeeded(query) && count > (best?.count ?? 0)) best = { at, count }
  }
  if (!best) return null
  const together = lines.slice(best.at, best.at + LINES_TOGETHER)
  return {
    seconds: lines[best.at].startSeconds,
    passage: passageAround(together.map((line) => line.text).join(" "), query.terms),
    found: tests
      .filter((_, term) => said.slice(best.at, best.at + LINES_TOGETHER).some((line) => line[term]))
      .map(({ term }) => term),
  }
}

/**
 * Finds the recordings of some projects that say the words. One that can't be
 * read is left out rather than losing the others.
 * @param projectIds - Projects that exist, since reading one makes its folder.
 */
export async function searchRecordings(text: string, projectIds: readonly string[]): Promise<RecordingHit[]> {
  const found = await Promise.all(
    projectIds.map(async (projectId) => {
      const items = await listProjectAudio(projectId).catch(() => [])
      const hits = await Promise.all(
        items.map(async (item) => {
          const lines = await linesOf(projectId, item).catch(() => [])
          const said = whereSaid(lines, text, item.title)
          return said ? [{ projectId, audioId: item.id, ...said }] : []
        })
      )
      return hits.flat()
    })
  )
  return found.flat()
}

/**
 * Runs and persists local audiobook and podcast jobs inside each project directory.
 *
 * An audiobook is prepared, spoken and joined before it can be played. A podcast
 * can be played while it is made: each section is spoken while the next is being
 * written, and its audio goes straight onto the end of the recording's own file
 * (`growing-wav.ts`), so what plays early is the start of what is kept.
 *
 * A recording that came in a `.blitz` file has only its script. Its audio is made
 * here the way a podcast's is, with the learner's own voices and no agent.
 */

import { randomUUID } from "node:crypto"
import { spawn } from "node:child_process"
import { promises as fs } from "node:fs"
import { join } from "node:path"
import type { ConvexHttpClient } from "convex/browser"
import { serverConvexClient } from "./convex"
import { z } from "zod"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { resolveAiTaskSelection } from "@/lib/ai-model-settings"
import type {
  ProjectAudioItem,
  ProjectAudioKind,
  ProjectAudioSegment,
  ProjectAudioTranscript,
} from "@/lib/project-audio-types"
import type { ShareRecording } from "@/lib/share/format"
import { shareRecordingSchema } from "@/lib/share/format"
import type { AudioVoices, VoiceId } from "@/lib/voices"
import { spokenAudioText } from "@/lib/spoken-audio"
import { loadSavedAiModelSettings } from "./ai-model-settings"
import { createAudiobookScript } from "./audiobook-script"
import { synthesizeToFile, voiceForRecording } from "./speech"
import { pythonExecutable } from "./speech-python"
import { GrowingWav, WAV_HEADER_BYTES, wavHeaderThrough } from "./growing-wav"
import { handOff } from "./hand-off"
import {
  createPodcastScript,
  type PodcastSection,
  type PodcastSource,
} from "./podcast-script"
import { resolveProjectFile, storeProjectFile } from "./project-files"
import { extractStoredSource } from "./source-ingestion/extract"

/** One passage awaiting synthesis, with its stable speaker identity. */
type AudioPassage = {
  text: string
  spokenText: string
  voiceId: VoiceId
  speaker: ProjectAudioSegment["speaker"]
  pauseBeforeSeconds?: number
}

/** One measured WAV chunk and an optional section pause before it. */
type AudioPart = { path: string; pauseBeforeSeconds: number }

/**
 * How much of a podcast is ready before it can be played. Speech is made faster
 * than it plays, so this much is enough for the rest to stay ahead.
 */
const PLAYABLE_FROM_SECONDS = 30

/** A podcast's audio while it is being made, inside its `Audio/<id>/` folder. */
const UNFINISHED_AUDIO = "episode.unfinished.wav"

/** The script a recording came with in a `.blitz` file, inside its `Audio/<id>/` folder. */
const SHARED_SCRIPT = "shared.json"

/** Longest run of one speaker's words shared as a single turn. */
const MAX_SHARED_TURN = 50_000

/** Validates on-disk transcript content before it reaches a client or model. */
const transcriptSchema = z.object({
  title: z.string().min(1),
  kind: z.enum(["audiobook", "podcast"]),
  durationSeconds: z.number().positive(),
  segments: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        startSeconds: z.number().nonnegative(),
        endSeconds: z.number().positive(),
        text: z.string().min(1),
        spokenText: z.string().min(1).optional(),
        speaker: z.enum(["narrator", "host1", "host2"]),
      })
    )
    .min(1),
})

/** Private job snapshot kept beside the generated files. */
type AudioManifest = ProjectAudioItem & {
  projectId: string
  updatedAt: number
  workerPid: number
  voiceIds: VoiceId[]
  requestedMinutes?: 15 | 30 | 60 | 90
  focus?: string
  /** It came in a `.blitz` file, so it is spoken from `shared.json` and nothing is written. */
  shared?: boolean
}

/** Requests accepted by the project audio route after input validation. */
export type CreateProjectAudioInput = {
  kind: ProjectAudioKind
  sourceId?: string
  /** Limits a podcast to one unit's sources. */
  unitId?: string
  durationMinutes?: 15 | 30 | 60 | 90
  focus?: string
}

/** Process-local job state survives Next development module reloads. */
const audioProcessState = globalThis as typeof globalThis & {
  __blitzAudioJobs?: Map<string, Promise<void>>
  __blitzAudioStarts?: Set<string>
}
/** Active work in this local Next process; the speech queue makes one chunk at a time. */
const activeJobs = (audioProcessState.__blitzAudioJobs ??= new Map())
/** Projects with a start, retry or delete in progress, so near-simultaneous requests cannot collide. */
const startingProjects = (audioProcessState.__blitzAudioStarts ??= new Set())
/** Audio key names are random UUIDs, never client-provided paths. */
const AUDIO_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Builds a Convex client for the currently running local Blitz deployment. */
export function localConvexClient(): ConvexHttpClient {
  return serverConvexClient(
    () => new Error("The local project service is unavailable")
  )
}

/** Returns an item's response shape without leaking its private job details. */
function publicItem(manifest: AudioManifest): ProjectAudioItem {
  return {
    id: manifest.id,
    kind: manifest.kind,
    title: manifest.title,
    status: manifest.status,
    createdAt: manifest.createdAt,
    ...(manifest.durationMinutes === undefined
      ? {}
      : { durationMinutes: manifest.durationMinutes }),
    ...(manifest.error ? { error: manifest.error } : {}),
    ...(manifest.audioUrl ? { audioUrl: manifest.audioUrl } : {}),
    ...(manifest.madeSeconds === undefined
      ? {}
      : { madeSeconds: manifest.madeSeconds }),
    ...(manifest.retries ? { retries: manifest.retries } : {}),
    ...(manifest.sourceId ? { sourceId: manifest.sourceId } : {}),
    ...(manifest.unitId ? { unitId: manifest.unitId } : {}),
    ...(manifest.stage ? { stage: manifest.stage } : {}),
    ...(manifest.completedChunks === undefined
      ? {}
      : { completedChunks: manifest.completedChunks }),
    ...(manifest.totalChunks === undefined
      ? {}
      : { totalChunks: manifest.totalChunks }),
  }
}

/** Resolves a manifest path only after validating its opaque audio ID. */
async function manifestPath(
  projectId: string,
  audioId: string
): Promise<string> {
  if (!AUDIO_ID_PATTERN.test(audioId)) throw new Error("Audio item is invalid")
  return resolveProjectFile(projectId, `Audio/${audioId}/job.json`)
}

/** Saves a job snapshot through the project's atomic file writer. */
async function writeManifest(manifest: AudioManifest): Promise<void> {
  manifest.updatedAt = Date.now()
  await storeProjectFile(
    manifest.projectId,
    `Audio/${manifest.id}/job.json`,
    JSON.stringify(manifest, null, 2)
  )
}

/** Reads a single manifest, rejecting mismatched or malformed project data. */
async function readManifest(
  projectId: string,
  audioId: string
): Promise<AudioManifest | null> {
  try {
    const raw = JSON.parse(
      await fs.readFile(await manifestPath(projectId, audioId), "utf8")
    ) as AudioManifest
    if (
      raw.id !== audioId ||
      raw.projectId !== projectId ||
      !["audiobook", "podcast"].includes(raw.kind)
    )
      return null
    return raw
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

/** Reports whether the process that started an unfinished job still exists. */
function workerIsAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Error shown for a job whose worker process went away before it finished. */
const INTERRUPTED_ERROR =
  "Generation stopped when Blitz closed. Try again to record it."

/**
 * Returns the job as failed when its owning process has exited or it has run
 * for over a day, without saving anything. Listing uses this view so a poll
 * never writes: a write landing after a delete would recreate the folder.
 */
function interruptedView(manifest: AudioManifest): AudioManifest {
  if (
    (manifest.status === "queued" || manifest.status === "generating") &&
    !activeJobs.has(manifest.id) &&
    (!workerIsAlive(manifest.workerPid) ||
      Date.now() - manifest.updatedAt > 24 * 60 * 60 * 1000)
  )
    return { ...manifest, status: "failed", error: INTERRUPTED_ERROR }
  return manifest
}

/**
 * Saves the failed state of interrupted work. Call it only while holding the
 * project lock, so the write cannot race a retry or delete of the same job.
 */
async function recoverInterrupted(
  manifest: AudioManifest
): Promise<AudioManifest> {
  const view = interruptedView(manifest)
  if (view !== manifest) await writeManifest(view)
  return view
}

/**
 * Lists local recordings newest first without returning source text. It only
 * reads: interrupted jobs are reported as failed but saved as failed only by
 * a later retry or delete, which hold the project lock.
 */
export async function listProjectAudio(
  projectId: string
): Promise<ProjectAudioItem[]> {
  const directory = await resolveProjectFile(projectId, "Audio")
  let entries: string[]
  try {
    entries = await fs.readdir(directory)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }
  const items: ProjectAudioItem[] = []
  for (const audioId of entries.filter((entry) =>
    AUDIO_ID_PATTERN.test(entry)
  )) {
    const manifest = await readManifest(projectId, audioId)
    if (manifest) items.push(publicItem(interruptedView(manifest)))
  }
  return items.sort((a, b) => b.createdAt - a.createdAt)
}

/** Returns one completed recording's checked local WAV path and public details. */
export async function completedProjectAudio(
  projectId: string,
  audioId: string
): Promise<{ path: string; item: ProjectAudioItem } | null> {
  const manifest = await readManifest(projectId, audioId)
  if (!manifest || manifest.status !== "completed") return null
  const path = await resolveProjectFile(
    projectId,
    `Audio/${audioId}/episode.wav`
  )
  await fs.access(path)
  return { path, item: publicItem(manifest) }
}

/**
 * Opens a podcast as it was after its first `audioBytes` of audio, whether it is
 * still being made, stopped part-way or has been finished since, so a page that
 * began playing an earlier copy can go on using it.
 *
 * @param retry Which attempt the copy is from. Trying a failed podcast again
 *   makes a different episode, which must not play in place of the first.
 * @returns The open file, which the caller must close, with a header that makes
 *   its first `size` bytes a complete WAV; null when the recording has no audio
 *   or has been made again since.
 * @throws When that much audio isn't ready.
 */
export async function openProjectAudioThrough(
  projectId: string,
  audioId: string,
  audioBytes: number,
  retry: number
): Promise<{ file: fs.FileHandle; header: Buffer; size: number } | null> {
  const manifest = await readManifest(projectId, audioId)
  if (!manifest?.audioUrl || (manifest.retries ?? 0) !== retry) return null
  // The unfinished file becomes the finished one in a single rename, so one of them is there.
  for (const name of [UNFINISHED_AUDIO, "episode.wav"]) {
    let file: fs.FileHandle
    try {
      file = await fs.open(
        await resolveProjectFile(projectId, `Audio/${audioId}/${name}`),
        "r"
      )
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue
      throw error
    }
    try {
      const header = await wavHeaderThrough(file, audioBytes)
      return { file, header, size: WAV_HEADER_BYTES + audioBytes }
    } catch (error) {
      await file.close()
      throw error
    }
  }
  return null
}

/**
 * Loads the measured transcript of a recording that can be played. For one that
 * is unfinished it stops where the audio in the item's `audioUrl` does.
 */
export async function projectTranscript(
  projectId: string,
  audioId: string
): Promise<{
  item: ProjectAudioItem
  transcript: ProjectAudioTranscript
} | null> {
  // Read before the transcript, which is saved first, so the transcript is never the shorter one.
  const saved = await readManifest(projectId, audioId)
  if (!saved?.audioUrl) return null
  const recording = { item: publicItem(interruptedView(saved)) }
  const { madeSeconds } = recording.item
  const path = await resolveProjectFile(
    projectId,
    `Audio/${audioId}/transcript.json`
  )
  try {
    const raw = JSON.parse(await fs.readFile(path, "utf8")) as unknown
    const transcript = transcriptSchema.parse(raw)
    if (transcript.kind !== recording.item.kind)
      throw new Error("The recording transcript does not match its audio")
    if (madeSeconds !== undefined) {
      transcript.durationSeconds = madeSeconds
      // Times are sums of fractions, so allow for rounding.
      transcript.segments = transcript.segments.filter(
        (segment) => segment.endSeconds <= madeSeconds + 0.01
      )
    }
    return { item: recording.item, transcript }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }
}

/** Reads the script a recording came with, or null when it has none. */
async function sharedScript(projectId: string, audioId: string): Promise<ShareRecording | null> {
  const path = await resolveProjectFile(projectId, `Audio/${audioId}/${SHARED_SCRIPT}`)
  const text = await fs.readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null
    throw error
  })
  return text === null ? null : shareRecordingSchema.parse(JSON.parse(text))
}

/**
 * Returns what is said in a recording, for sharing it without its audio.
 * @returns Null when the recording is unfinished, or its words were never saved.
 */
export async function projectAudioScript(projectId: string, audioId: string): Promise<ShareRecording | null> {
  const manifest = await readManifest(projectId, audioId)
  if (!manifest) return null
  if (manifest.shared) return sharedScript(projectId, audioId)
  if (manifest.status !== "completed") return null
  const recording = await projectTranscript(projectId, audioId)
  if (!recording) return null
  const turns: ShareRecording["turns"] = []
  // Passages were cut short to be spoken and followed, so a speaker's go back together.
  for (const { speaker, text } of recording.transcript.segments) {
    const last = turns.at(-1)
    if (last?.speaker === speaker && last.text.length < MAX_SHARED_TURN) last.text += ` ${text}`
    else turns.push({ speaker, text })
  }
  return {
    kind: manifest.kind,
    title: manifest.title,
    durationMinutes: recording.transcript.durationSeconds / 60,
    turns,
  }
}

/** Adds a recording that came in a `.blitz` file. Its audio is made when the learner asks for it. */
export async function addSharedAudio(
  projectId: string,
  recording: ShareRecording,
  unitId?: string
): Promise<string> {
  const id = randomUUID()
  const now = Date.now()
  await storeProjectFile(projectId, `Audio/${id}/${SHARED_SCRIPT}`, JSON.stringify(recording, null, 2))
  await writeManifest({
    id,
    projectId,
    kind: recording.kind,
    title: recording.title,
    status: "script",
    createdAt: now,
    updatedAt: now,
    workerPid: process.pid,
    voiceIds: [],
    shared: true,
    ...(unitId ? { unitId } : {}),
    ...(recording.durationMinutes ? { durationMinutes: recording.durationMinutes } : {}),
  })
  return id
}

/**
 * Lists the extracted text of every ready source the podcast should cover, so
 * coverage is not silently truncated. A unit podcast reads that unit's
 * sources; a module podcast reads every unit's sources plus unsorted ones.
 * Past papers, their solutions, and reference books are never taught, so they
 * are left out, matching `units.listForProject`.
 */
async function readyPodcastSources(
  client: ConvexHttpClient,
  projectId: Id<"projects">,
  unitId?: string
): Promise<PodcastSource[]> {
  let candidates: Array<{ id: Id<"sources">; status: string; hasText: boolean }>
  if (unitId) {
    const unit = await client.query(api.units.get, { unitId: unitId as Id<"units"> })
    candidates = unit?.sources ?? []
  } else {
    const learningPath = await client.query(api.units.listForProject, { projectId })
    candidates = [
      ...learningPath.units.flatMap((unit) => unit.sources),
      ...learningPath.unsortedSources,
    ]
  }
  const sources: PodcastSource[] = []
  // A file shared across units is listed under each, but read once.
  const seen = new Set<string>()
  for (const metadata of candidates) {
    if (metadata.status !== "ready" || !metadata.hasText || seen.has(metadata.id)) continue
    seen.add(metadata.id)
    const source = await client.query(api.sources.getSource, {
      projectId,
      sourceId: metadata.id,
    })
    if (source?.extractedText.trim())
      sources.push({ filename: source.filename, text: source.extractedText })
  }
  return sources
}

/** Splits ordinary speech text near sentence and word boundaries. */
function speechChunks(text: string, maxLength = 360): string[] {
  const normalized = text.replace(/\s+/g, " ").trim()
  const sentences = normalized.match(/[^.!?]+[.!?]+["']?|[^.!?]+$/g) ?? [
    normalized,
  ]
  const chunks: string[] = []
  let current = ""
  for (const sentence of sentences) {
    const trimmed = sentence.trim()
    if (current && current.length + trimmed.length + 1 > maxLength) {
      chunks.push(current)
      current = ""
    }
    const words = trimmed.split(/\s+/)
    for (const word of words) {
      if (word.length > maxLength) {
        if (current) chunks.push(current)
        current = ""
        for (const symbol of word) {
          if (current.length + symbol.length > maxLength) {
            chunks.push(current)
            current = ""
          }
          current += symbol
        }
        if (current) chunks.push(current)
        current = ""
        continue
      }
      if (current && current.length + word.length + 1 > maxLength) {
        chunks.push(current)
        current = ""
      }
      current += `${current ? " " : ""}${word}`
    }
  }
  if (current) chunks.push(current)
  return chunks
}

/** Divides a measured WAV part into shorter follow-along passages without rerunning TTS. */
function timedPassages(
  passage: AudioPassage,
  startSeconds: number,
  durationSeconds: number,
  firstIndex: number
): ProjectAudioSegment[] {
  let lines = speechChunks(passage.text, 140)
  let spokenLines = lines.map((line) => spokenAudioText(line))
  // Keep the saved speech transcript exact if normalization changes across a display split.
  if (spokenLines.join(" ") !== passage.spokenText) {
    lines = [passage.text]
    spokenLines = [passage.spokenText]
  }
  const weights = spokenLines.map((line) =>
    Math.max(1, line.replace(/\s/g, "").length)
  )
  const totalWeight = weights.reduce((total, weight) => total + weight, 0)
  let elapsedWeight = 0
  return lines.map((line, offset) => {
    const lineStart =
      startSeconds + (elapsedWeight / totalWeight) * durationSeconds
    elapsedWeight += weights[offset]
    return {
      index: firstIndex + offset,
      startSeconds: lineStart,
      endSeconds:
        offset === lines.length - 1
          ? startSeconds + durationSeconds
          : startSeconds + (elapsedWeight / totalWeight) * durationSeconds,
      text: line,
      spokenText: spokenLines[offset],
      speaker: passage.speaker,
    }
  })
}

/** Joins PCM parts with the Python standard library and an atomic rename. */
async function joinParts(
  outputPath: string,
  parts: AudioPart[]
): Promise<void> {
  const script = join(process.cwd(), "scripts", "join-wav.py")
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      // The voice's own Python: the computer may have no other.
      /* turbopackIgnore: true */ pythonExecutable,
      [script, outputPath],
      {
        stdio: ["pipe", "ignore", "pipe"],
      }
    )
    let stderr = ""
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2_000)
    })
    child.once("error", reject)
    child.once("exit", (code) => {
      if (code === 0) resolve()
      else
        reject(new Error(stderr.trim() || "Could not join the audio sections"))
    })
    child.stdin.end(JSON.stringify(parts))
  })
}

/** Reads the fixed PCM WAV header to report an actual duration after synthesis. */
async function wavMinutes(path: string): Promise<number> {
  const file = await fs.open(path, "r")
  try {
    const header = Buffer.alloc(44)
    await file.read(header, 0, header.length, 0)
    const bytesPerSecond = header.readUInt32LE(28)
    const dataBytes = header.readUInt32LE(40)
    if (!bytesPerSecond || !dataBytes)
      throw new Error("Generated audio is empty")
    return dataBytes / bytesPerSecond / 60
  } finally {
    await file.close()
  }
}

/** Re-reads a stored PDF so a newly improved page order helps older imports too. */
async function audiobookSourceText(
  projectId: string,
  source: {
    kind: string
    relativeKey?: string
    filename: string
    mimeType?: string
    sizeBytes?: number
    extractedText: string
  }
): Promise<string> {
  if (source.kind !== "pdf" || !source.relativeKey || !source.sizeBytes)
    return source.extractedText
  try {
    const original = await extractStoredSource({
      path: await resolveProjectFile(projectId, source.relativeKey),
      filename: source.filename,
      contentType: source.mimeType ?? null,
      sizeBytes: source.sizeBytes,
    })
    return original.extractedText
  } catch {
    // An older upload may no longer be readable, while its saved text is still usable.
    return source.extractedText
  }
}

/** Saves a spoken script grounded in the source before mapping it to one voice. */
async function audiobookPass(
  manifest: AudioManifest,
  client: ConvexHttpClient,
  projectId: Id<"projects">
): Promise<AudioPassage[]> {
  if (!manifest.sourceId) throw new Error("Choose a source for this audiobook")
  const source = await client.query(api.sources.getSource, {
    projectId,
    sourceId: manifest.sourceId as Id<"sources">,
  })
  if (!source || source.status !== "ready" || !source.extractedText.trim())
    throw new Error("The selected source is not ready for narration")
  const settings = await loadSavedAiModelSettings(client)
  const selection = resolveAiTaskSelection(settings, "research", {
    providerEnvironmentFallback: process.env.BLITZ_RESEARCH_PROVIDER,
    modelEnvironmentFallback: process.env.BLITZ_CODEX_MODEL,
    effortEnvironmentFallback: process.env.BLITZ_CODEX_EFFORT,
  })
  const sections = await createAudiobookScript({
    sourceText: await audiobookSourceText(manifest.projectId, source),
    filename: source.filename,
    selection,
  })
  await storeProjectFile(
    manifest.projectId,
    `Audio/${manifest.id}/script.json`,
    JSON.stringify({ sourceId: manifest.sourceId, sections }, null, 2)
  )
  return sections.flatMap((section, sectionIndex) =>
    speechChunks(section.text).map((text, chunkIndex) => ({
      text,
      spokenText: spokenAudioText(text),
      voiceId: manifest.voiceIds[0],
      speaker: "narrator",
      pauseBeforeSeconds:
        sectionIndex > 0 && section.startsNewSection && chunkIndex === 0
          ? 0.8
          : 0,
    }))
  )
}

/** Splits a section's turns into speakable passages in each host's voice. */
function podcastPassages(
  turns: ReadonlyArray<{ speaker: ProjectAudioSegment["speaker"]; text: string }>,
  voiceIds: VoiceId[]
): AudioPassage[] {
  return turns.flatMap((turn) =>
    speechChunks(turn.text).map((text) => ({
      text,
      spokenText: spokenAudioText(text),
      voiceId:
        turn.speaker === "host2" && voiceIds[1] ? voiceIds[1] : voiceIds[0],
      speaker: turn.speaker,
    }))
  )
}

/** Writes a podcast's script, handing over each section as soon as it is ready to speak. */
async function writePodcast(
  manifest: AudioManifest,
  client: ConvexHttpClient,
  projectId: Id<"projects">,
  projectTitle: string,
  onSection: (section: PodcastSection) => void,
  signal: AbortSignal
): Promise<void> {
  const sources = await readyPodcastSources(client, projectId, manifest.unitId)
  const settings = await loadSavedAiModelSettings(client)
  const selection = resolveAiTaskSelection(settings, "research", {
    providerEnvironmentFallback: process.env.BLITZ_RESEARCH_PROVIDER,
    modelEnvironmentFallback: process.env.BLITZ_CODEX_MODEL,
    effortEnvironmentFallback: process.env.BLITZ_CODEX_EFFORT,
  })
  await createPodcastScript({
    sources,
    projectTitle,
    requestedMinutes: manifest.requestedMinutes ?? 15,
    focus: manifest.focus ?? "",
    hostCount: manifest.voiceIds.length as 1 | 2,
    selection,
    onSection,
    signal,
  })
}

/** What is spoken next: a section's turns, and the script they are from when it was written here. */
type SpokenSection = { title: string; script?: PodcastSection["script"]; turns: ShareRecording["turns"] }

/** Hands over the script a recording came with. */
async function* savedSections(manifest: AudioManifest): AsyncGenerator<SpokenSection> {
  const script = await sharedScript(manifest.projectId, manifest.id)
  if (!script) throw new Error("This recording's script is missing")
  yield { title: manifest.title, turns: script.turns }
}

/** The route that plays a recording. */
function audioFileUrl(manifest: AudioManifest): string {
  return `/api/projects/${encodeURIComponent(manifest.projectId)}/audio/${manifest.id}/file`
}

/** Saves the timed transcript of the audio made so far, or of all of it. */
async function saveTranscript(
  manifest: AudioManifest,
  durationSeconds: number,
  segments: ProjectAudioSegment[]
): Promise<void> {
  const transcript: ProjectAudioTranscript = {
    title: manifest.title,
    kind: manifest.kind,
    durationSeconds,
    segments,
  }
  await storeProjectFile(
    manifest.projectId,
    `Audio/${manifest.id}/transcript.json`,
    JSON.stringify(transcript)
  )
}

/** Marks a recording finished once its audio is saved as `episode.wav`. */
async function completeRecording(
  manifest: AudioManifest,
  durationSeconds: number,
  segments: ProjectAudioSegment[]
): Promise<void> {
  await saveTranscript(manifest, durationSeconds, segments)
  manifest.durationMinutes = durationSeconds / 60
  manifest.audioUrl = audioFileUrl(manifest)
  manifest.madeSeconds = undefined
  manifest.status = "completed"
  manifest.stage = undefined
  manifest.error = undefined
  await writeManifest(manifest)
}

/** Prepares the whole narration, speaks it in measured parts, then joins them into one file. */
async function recordAudiobook(
  manifest: AudioManifest,
  client: ConvexHttpClient,
  projectId: Id<"projects">
): Promise<void> {
  const passages = await audiobookPass(manifest, client, projectId)
  if (!passages.length) throw new Error("There was no text to narrate")
  manifest.stage = "recording"
  manifest.completedChunks = 0
  manifest.totalChunks = passages.length
  await writeManifest(manifest)
  const parts: AudioPart[] = []
  const segments: ProjectAudioSegment[] = []
  for (const [index, passage] of passages.entries()) {
    const path = await resolveProjectFile(
      manifest.projectId,
      `Audio/${manifest.id}/parts/${String(index + 1).padStart(4, "0")}.wav`
    )
    await synthesizeToFile({
      text: passage.spokenText,
      voiceId: passage.voiceId,
      outputPath: path,
    })
    const pauseBeforeSeconds = passage.pauseBeforeSeconds ?? 0
    parts.push({ path, pauseBeforeSeconds })
    const startSeconds =
      (segments.at(-1)?.endSeconds ?? 0) + pauseBeforeSeconds
    segments.push(
      ...timedPassages(
        passage,
        startSeconds,
        (await wavMinutes(path)) * 60,
        segments.length
      )
    )
    manifest.completedChunks = index + 1
    if (index % 3 === 2 || index === passages.length - 1)
      await writeManifest(manifest)
  }
  manifest.stage = "finishing"
  await writeManifest(manifest)
  const outputPath = await resolveProjectFile(
    manifest.projectId,
    `Audio/${manifest.id}/episode.wav`
  )
  await joinParts(outputPath, parts)
  await completeRecording(
    manifest,
    (await wavMinutes(outputPath)) * 60,
    segments
  )
  await fs.rm(
    await resolveProjectFile(manifest.projectId, `Audio/${manifest.id}/parts`),
    {
      recursive: true,
      force: true,
    }
  )
}

/**
 * Makes a podcast so that it can be played from its first half minute on. Each
 * section is spoken while the next is written, every passage goes onto the end
 * of one growing file, and that file becomes the finished recording.
 *
 * If a section can't be written, the ones before it are still spoken first. The
 * audio made by then stays playable after the failure.
 *
 * A recording that came with its script, narration included, is spoken from that.
 */
async function recordPodcast(
  manifest: AudioManifest,
  client: ConvexHttpClient,
  projectId: Id<"projects">,
  projectTitle: string
): Promise<void> {
  /** Resolves a file in this recording's own folder. */
  const file = (name: string) =>
    resolveProjectFile(manifest.projectId, `Audio/${manifest.id}/${name}`)
  const chunkPath = await file("parts/next.wav")
  const audio = await GrowingWav.create(await file(UNFINISHED_AUDIO))
  const segments: ProjectAudioSegment[] = []
  const writing = new AbortController()
  try {
    const sections = manifest.shared
      ? savedSections(manifest)
      : handOff<SpokenSection>((handOver) =>
          writePodcast(
            manifest,
            client,
            projectId,
            projectTitle,
            ({ script, turns }) => handOver({ title: script.title, script, turns }),
            writing.signal
          )
        )
    for await (const { title, script, turns } of sections) {
      manifest.title = title
      manifest.stage = "recording"
      await writeManifest(manifest)
      if (script)
        await storeProjectFile(
          manifest.projectId,
          `Audio/${manifest.id}/script.json`,
          JSON.stringify(script, null, 2)
        )
      for (const passage of podcastPassages(turns, manifest.voiceIds)) {
        await synthesizeToFile({
          text: passage.spokenText,
          voiceId: passage.voiceId,
          outputPath: chunkPath,
        })
        const startSeconds = audio.seconds
        const durationSeconds = await audio.append(chunkPath)
        segments.push(
          ...timedPassages(
            passage,
            startSeconds,
            durationSeconds,
            segments.length
          )
        )
        // Before the manifest, so the transcript always reaches as far as the audio on offer.
        await saveTranscript(manifest, audio.seconds, segments)
        if (audio.seconds >= PLAYABLE_FROM_SECONDS) {
          manifest.madeSeconds = audio.seconds
          manifest.audioUrl = `${audioFileUrl(manifest)}?through=${audio.bytes}&retry=${manifest.retries ?? 0}`
        }
        await writeManifest(manifest)
      }
    }
    if (!segments.length) throw new Error("There was no text to narrate")
    const durationSeconds = audio.seconds
    await audio.finish(await file("episode.wav"))
    await completeRecording(manifest, durationSeconds, segments)
  } finally {
    // Stops an agent still writing sections that will never be spoken.
    writing.abort()
    await audio.close()
    await fs.rm(await file("parts"), { recursive: true, force: true })
  }
}

/** Runs a queued job, preserving progress and a useful error after failure. */
async function runProjectAudio(
  manifest: AudioManifest,
  client: ConvexHttpClient,
  projectId: Id<"projects">,
  projectTitle: string
): Promise<void> {
  try {
    // A voice that can't be downloaded should stop the job before an agent is paid to write the script.
    await Promise.all(manifest.voiceIds.map(voiceForRecording))
    manifest.status = "generating"
    manifest.stage = manifest.shared ? "recording" : manifest.kind === "podcast" ? "writing" : "adapting"
    await writeManifest(manifest)
    if (manifest.kind === "audiobook" && !manifest.shared)
      await recordAudiobook(manifest, client, projectId)
    else await recordPodcast(manifest, client, projectId, projectTitle)
  } catch (error) {
    manifest.status = "failed"
    manifest.stage = undefined
    manifest.error =
      error instanceof Error ? error.message : "Audio generation failed"
    await writeManifest(manifest)
  }
}

/** Reports whether a recording is still waiting or being generated. */
function isUnfinished(item: { status: ProjectAudioItem["status"] }): boolean {
  return item.status === "queued" || item.status === "generating"
}

/**
 * Runs `work` while no other start, retry or delete for the project can begin,
 * so two near-simultaneous requests cannot both start a job or delete a
 * recording that is being restarted.
 *
 * @throws When another request for this project's audio is still in progress.
 */
async function withProjectAudioLock<T>(
  projectId: string,
  work: () => Promise<T>
): Promise<T> {
  if (startingProjects.has(projectId))
    throw new Error("Wait for the current project audio to start")
  startingProjects.add(projectId)
  try {
    return await work()
  } finally {
    startingProjects.delete(projectId)
  }
}

/** Throws when the project already has a recording queued or generating. */
async function assertNoUnfinishedAudio(projectId: string): Promise<void> {
  const existing = await listProjectAudio(projectId)
  if (existing.some(isUnfinished))
    throw new Error("Wait for the current project audio to finish")
}

/** Starts a saved queued job in the background and tracks it until it settles. */
function startProjectAudioJob(
  manifest: AudioManifest,
  client: ConvexHttpClient,
  projectTitle: string
): void {
  const job = runProjectAudio(
    manifest,
    client,
    manifest.projectId as Id<"projects">,
    projectTitle
  )
  activeJobs.set(manifest.id, job)
  void job.then(
    () => activeJobs.delete(manifest.id),
    () => activeJobs.delete(manifest.id)
  )
}

/** Returns the voices a new recording uses: the narrator for an audiobook, the hosts for a podcast. */
function recordingVoices(kind: ProjectAudioKind, voices: AudioVoices): VoiceId[] {
  return kind === "audiobook" ? [voices.narratorVoiceId] : voices.voiceIds
}

/** Validates the selected source and starts one local job without holding the HTTP request open. */
export async function createProjectAudio(
  projectId: string,
  projectTitle: string,
  client: ConvexHttpClient,
  input: CreateProjectAudioInput
): Promise<ProjectAudioItem> {
  return withProjectAudioLock(projectId, async () => {
    await assertNoUnfinishedAudio(projectId)
    let sourceFilename: string | undefined
    let unitTitle: string | undefined
    if (input.kind === "podcast" && input.unitId) {
      const unit = await client.query(api.units.get, { unitId: input.unitId as Id<"units"> })
      if (!unit || unit.projectId !== projectId)
        throw new Error("Choose a unit from this project")
      if (!unit.sources.some((source) => source.hasText))
        throw new Error("This unit has no readable material yet")
      unitTitle = unit.title
    }
    if (input.kind === "audiobook") {
      if (!input.sourceId) throw new Error("Choose a source for the audiobook")
      const source = await client.query(api.sources.getSource, {
        projectId: projectId as Id<"projects">,
        sourceId: input.sourceId as Id<"sources">,
      })
      if (!source || source.status !== "ready" || !source.extractedText.trim())
        throw new Error("Choose a ready source with readable text")
      sourceFilename = source.filename
    }
    const voiceIds = recordingVoices(input.kind, await client.query(api.audioSettings.get, {}))
    const now = Date.now()
    const id = randomUUID()
    const manifest: AudioManifest = {
      id,
      projectId,
      kind: input.kind,
      title:
        input.kind === "audiobook"
          ? `${sourceFilename} audiobook`
          : `${unitTitle ?? projectTitle} podcast`,
      status: "queued",
      createdAt: now,
      updatedAt: now,
      workerPid: process.pid,
      voiceIds,
      ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      ...(input.kind === "podcast" && input.unitId ? { unitId: input.unitId } : {}),
      ...(input.durationMinutes
        ? {
            requestedMinutes: input.durationMinutes,
            durationMinutes: input.durationMinutes,
          }
        : {}),
      ...(input.focus ? { focus: input.focus } : {}),
    }
    await writeManifest(manifest)
    startProjectAudioJob(manifest, client, projectTitle)
    return publicItem(manifest)
  })
}

/**
 * Makes the audio of a recording that came with only its script, or starts a
 * failed recording again from the same request (source, unit, length
 * and focus), in place, so it keeps its place in the list. It uses the voices
 * saved now, in case the learner changed them to fix the failure, and discards
 * any half-recorded sections from the failed run.
 *
 * @returns The queued recording, or null when it no longer exists.
 * @throws When the recording has audio already or another recording is running.
 */
export async function retryProjectAudio(
  projectId: string,
  projectTitle: string,
  client: ConvexHttpClient,
  audioId: string
): Promise<ProjectAudioItem | null> {
  return withProjectAudioLock(projectId, async () => {
    const saved = await readManifest(projectId, audioId)
    if (!saved) return null
    const manifest = await recoverInterrupted(saved)
    if (manifest.status !== "failed" && manifest.status !== "script")
      throw new Error("Only a failed recording can be tried again")
    await assertNoUnfinishedAudio(projectId)
    const settings = await client.query(api.audioSettings.get, {})
    for (const name of ["parts", UNFINISHED_AUDIO, "transcript.json"])
      await fs.rm(
        await resolveProjectFile(projectId, `Audio/${audioId}/${name}`),
        { recursive: true, force: true }
      )
    // Clear the failed run's progress; undefined fields are left out of the saved JSON.
    Object.assign(manifest, {
      madeSeconds: undefined,
      retries: (manifest.retries ?? 0) + (manifest.status === "failed" ? 1 : 0),
      status: "queued",
      error: undefined,
      stage: undefined,
      completedChunks: undefined,
      totalChunks: undefined,
      audioUrl: undefined,
      durationMinutes: manifest.shared ? manifest.durationMinutes : manifest.requestedMinutes,
      workerPid: process.pid,
      voiceIds: recordingVoices(manifest.kind, settings),
    } satisfies Partial<AudioManifest>)
    await writeManifest(manifest)
    startProjectAudioJob(manifest, client, projectTitle)
    return publicItem(manifest)
  })
}

/**
 * Permanently removes one recording's folder: its audio, transcript, script
 * and job details. A recording that is still being made cannot be deleted,
 * because its job would keep writing into the folder.
 *
 * @returns False when the recording no longer exists.
 * @throws When the recording is still queued or generating.
 */
export async function deleteProjectAudio(
  projectId: string,
  audioId: string
): Promise<boolean> {
  return withProjectAudioLock(projectId, async () => {
    const saved = await readManifest(projectId, audioId)
    if (!saved) return false
    if (isUnfinished(await recoverInterrupted(saved)))
      throw new Error("Wait for this recording to finish before deleting it")
    await fs.rm(await resolveProjectFile(projectId, `Audio/${audioId}`), {
      recursive: true,
      force: true,
    })
    return true
  })
}

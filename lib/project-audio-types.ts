/** Defines the public audio metadata shared by server routes and listening UI. */

/** Kind of generated recording stored for a project. */
export type ProjectAudioKind = "audiobook" | "podcast"
/**
 * Persisted job state shown while audio is created. `script` is a recording that
 * came in a `.blitz` file, whose audio hasn't been made on this computer yet.
 */
export type ProjectAudioStatus =
  "script" | "queued" | "generating" | "completed" | "failed"
/** Stage reported during a long local generation job. */
export type ProjectAudioStage =
  "preparing" | "adapting" | "writing" | "recording" | "finishing"

/** Public metadata for one locally stored project recording. */
export type ProjectAudioItem = {
  id: string
  kind: ProjectAudioKind
  title: string
  status: ProjectAudioStatus
  createdAt: number
  durationMinutes?: number
  error?: string
  /**
   * Where to play it. An unfinished podcast has one as soon as there is enough
   * to start on, for exactly the audio made by then; a later copy is longer and
   * has everything at the same times.
   */
  audioUrl?: string
  /** Seconds in `audioUrl` while a podcast is being made, or if it stopped part-way. Unset once finished. */
  madeSeconds?: number
  /** Times it was made again after failing. Each is a new episode under the same ID. */
  retries?: number
  sourceId?: string
  /** Unit a podcast covers; unset when it covers the whole module. */
  unitId?: string
  stage?: ProjectAudioStage
  completedChunks?: number
  totalChunks?: number
}

/**
 * How much of an unfinished podcast has been made, as a whole percentage of the
 * length asked for. It stops at 99, since only the finished episode's length is known.
 */
export function madePercent(item: ProjectAudioItem): number {
  const expected = (item.durationMinutes ?? 0) * 60
  if (!expected || !item.madeSeconds) return 0
  return Math.min(99, Math.round((item.madeSeconds / expected) * 100))
}

/** A readable passage timed within measured WAV sections for follow-along playback. */
export type ProjectAudioSegment = {
  index: number
  startSeconds: number
  endSeconds: number
  text: string
  /** The text sent to be spoken, which some older recordings spelt by sound; absent on the oldest. */
  spokenText?: string
  speaker: "narrator" | "host1" | "host2"
}

/** Transcript consumed by the listening room and selected-passage chat. */
export type ProjectAudioTranscript = {
  title: string
  kind: ProjectAudioKind
  durationSeconds: number
  segments: ProjectAudioSegment[]
}

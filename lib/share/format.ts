/**
 * What a `.blitz` file holds, shared by the code that writes one, the code
 * that adds one and the dialogs that describe both.
 *
 * A `.blitz` file is a zip. `manifest.json` lists what is in it, so the
 * import dialog never reads further than that. Everything else is in its own
 * entry, named after the manifest's keys: `units/<key>.json`,
 * `text/<key>.txt`, `originals/<key>/original`, `exams/<key>.json`,
 * `labs/<key>/…` and `recordings/<key>.json`.
 *
 * A file comes from someone else's computer, so every part is parsed with a
 * schema that bounds it before it reaches the database or the disk.
 */
import { z } from "zod"

import { MAX_UPDATED_TEACH_SECTIONS } from "../teach-limits.ts"

/** Marks a manifest as Blitz's own, whatever the file is called. */
export const SHARE_FORMAT = "blitz-share"

/**
 * Version of the layout. Raise it only when an older Blitz would add the file
 * wrongly; it then asks for an update instead.
 */
export const SHARE_VERSION = 1

/** Ending of a shared file's name. */
export const SHARE_EXTENSION = ".blitz"

/** What someone chose to share. */
export type ShareKind = "project" | "unit" | "paper" | "lab" | "recording"

/** What can be left out of a project or a unit. */
export type SharePart =
  | "lessons"
  | "practice"
  | "exams"
  | "labs"
  | "recordings"
  | "text"
  | "originals"

/** Every part, in the order the share dialog lists them. */
export const SHARE_PARTS: readonly SharePart[] = [
  "lessons",
  "practice",
  "exams",
  "labs",
  "recordings",
  "text",
  "originals",
]

/** Most of each thing one file can hold. */
export const SHARE_LIMITS = {
  units: 200,
  sources: 500,
  exams: 100,
  labs: 50,
  recordings: 100,
  sections: MAX_UPDATED_TEACH_SECTIONS,
  questions: 2_000,
} as const

/** Names an entry inside the file: letters, digits and dashes, so it is always a safe path. */
const key = z.string().regex(/^[a-z0-9-]{1,40}$/)

/** A title on one line. */
const title = z
  .string()
  .transform((value) => value.replace(/\s+/g, " ").trim().slice(0, 200))
  .refine((value) => value.length > 0)

/** A filename to show and store. The store makes its own safe name from it. */
const filename = z.string().min(1).max(255)

/** A whole number that can't be negative. */
const count = z.number().int().nonnegative()

/** One course file, with whether its text and the file itself came along. */
const sourceEntry = z.object({
  key,
  filename,
  kind: z.enum(["pdf", "markdown", "text", "paste"]),
  /** Units it teaches. Empty for a file that is in none. */
  unitKeys: z.array(key).max(SHARE_LIMITS.units),
  /** A whole book that backs up every unit. */
  reference: z.boolean().optional(),
  /** SHA-256 of the original, so a copy already in the project is used instead. */
  hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  originalUrl: z.string().max(2_000).optional(),
  mimeType: z.string().max(200).optional(),
  text: z.boolean(),
  original: z.boolean(),
})

/** `manifest.json`: what the file is and everything it holds, by name. */
export const shareManifestSchema = z.object({
  format: z.literal(SHARE_FORMAT),
  version: z.literal(SHARE_VERSION),
  kind: z.enum(["project", "unit", "paper", "lab", "recording"]),
  title,
  createdAt: z.number(),
  units: z
    .array(
      z.object({
        key,
        title,
        /** Null when the unit's lesson was never started, or was left out. */
        lesson: z.object({ sections: count, written: count }).nullable(),
        questions: count,
        cards: count,
      })
    )
    .max(SHARE_LIMITS.units),
  sources: z.array(sourceEntry).max(SHARE_LIMITS.sources),
  exams: z.array(z.object({ key, title, questions: count })).max(SHARE_LIMITS.exams),
  labs: z.array(z.object({ key, title, unitKey: key.optional() })).max(SHARE_LIMITS.labs),
  recordings: z
    .array(z.object({ key, title, kind: z.enum(["podcast", "audiobook"]), unitKey: key.optional() }))
    .max(SHARE_LIMITS.recordings),
})

/** A parsed manifest. */
export type ShareManifest = z.infer<typeof shareManifestSchema>

/** One course file in a manifest. */
export type ShareSourceEntry = z.infer<typeof sourceEntry>

/** A passage a lesson links to. `sourceKey` names the file it is from. */
const citation = z.object({
  id: z.string().min(1).max(200),
  filename,
  label: z.string().max(200),
  text: z.string().max(12_000),
  startOffset: count,
  endOffset: count,
  page: count.optional(),
  sourceKey: key,
})

/** One tutor reply, with the passages it links to. */
const reply = z.object({ content: z.string().min(1).max(250_000), citations: z.array(citation).max(200) })

/** A tutor reply as a file carries it. */
export type ShareReply = z.infer<typeof reply>

/** The lesson's plan of sections. */
const outline = z.object({
  title: z.string().min(1).max(300),
  sections: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
        title: z.string().min(1).max(300),
        concepts: z.array(z.string().max(200)).max(20).optional(),
      })
    )
    .min(1)
    .max(SHARE_LIMITS.sections)
    .refine((sections) => new Set(sections.map((section) => section.id)).size === sections.length),
})

/** A lesson: its whole plan, the quick check, and the sections that are written. */
export const shareLessonSchema = z.object({
  outline,
  /** The outline and quick check, as the tutor first sent them. */
  opening: z.string().min(1).max(250_000),
  sections: z.array(reply.extend({ id: z.string().max(40) })).max(SHARE_LIMITS.sections),
  /** The end-of-unit recap and mixed quiz. */
  recap: reply.optional(),
})

/** A parsed lesson. */
export type ShareLesson = z.infer<typeof shareLessonSchema>

/** One practice question with its answer key, in the shape `quizFields` stores. */
const question = z.object({
  concept: z.string().max(200),
  type: z.enum([
    "single-choice",
    "multiple-answer",
    "true-false",
    "cloze",
    "ordering",
    "matching",
    "code-output",
  ]),
  question: z.string().min(1).max(2_000),
  options: z.array(z.object({ id: z.string().max(100), text: z.string().max(2_000) })).max(20),
  correctOptionIds: z.array(z.string().max(100)).max(20),
  prompts: z.array(z.string().max(2_000)).max(20).optional(),
  acceptedAnswers: z.array(z.array(z.string().max(500)).max(20)).max(20).optional(),
  explanation: z.string().max(4_000),
})

/** Checks one practice question. */
export const shareQuestionSchema = question

/** One refresher card. */
const card = z.object({
  sectionId: z.string().max(40),
  concept: z.string().max(200),
  front: z.string().min(1).max(2_000),
  idea: z.string().min(1).max(4_000),
  example: z.string().max(4_000).optional(),
  fromLesson: z.string().max(4_000).optional(),
  watchOut: z.string().max(4_000).optional(),
  passage: z.string().max(20_000),
  citations: z.array(citation).max(50),
})

/** A unit's refresher deck. */
const deck = z.object({
  intro: z.object({ lede: z.string().max(4_000), thread: z.string().max(4_000) }),
  sections: z
    .array(z.object({ id: z.string().max(40), title: z.string().max(300), why: z.string().max(2_000) }))
    .max(SHARE_LIMITS.sections),
  cards: z.array(card).min(1).max(30),
})

/** Checks a refresher deck. */
export const shareDeckSchema = deck

/** A parsed refresher deck. */
export type ShareDeck = z.infer<typeof deck>

/** `units/<key>.json`: what is taught and practised in one unit. */
export const shareUnitSchema = z.object({
  lesson: shareLessonSchema.optional(),
  questions: z.array(question).max(SHARE_LIMITS.questions),
  /** Short reminders shown in the feed, one per concept. */
  recaps: z
    .array(z.object({ concept: z.string().max(200), title: z.string().max(300), body: z.string().max(4_000) }))
    .max(500),
  deck: deck.optional(),
})

/** A parsed unit. */
export type ShareUnit = z.infer<typeof shareUnitSchema>

/** `exams/<key>.json`: a paper with its answers and mark scheme. */
export const shareExamSchema = z.object({
  kind: z.enum(["past", "mock"]),
  title,
  durationMinutes: z.number().positive().max(24 * 60).optional(),
  statedTotalMarks: z.number().positive().max(10_000).optional(),
  questions: z
    .array(
      z.object({
        number: z.string().max(40),
        marks: z.number().positive().max(1_000),
        type: z.enum(["single-choice", "multiple-answer", "true-false", "written"]),
        prompt: z.string().min(1).max(40_000),
        options: z.array(z.object({ id: z.string().max(100), text: z.string().max(4_000) })).max(20).optional(),
        correctOptionIds: z.array(z.string().max(100)).max(20).optional(),
        explanation: z.string().max(20_000).optional(),
        modelAnswer: z.string().max(40_000).optional(),
        markScheme: z.array(z.object({ point: z.string().max(4_000), marks: z.number().positive() })).max(60).optional(),
        answerSource: z.enum(["solutions", "inferred"]).optional(),
        concept: z.string().max(200),
        unitKey: key.optional(),
      })
    )
    .min(1)
    .max(60),
})

/** A parsed exam paper. */
export type ShareExam = z.infer<typeof shareExamSchema>

/** `recordings/<key>.json`: what is said, turn by turn, without the audio. */
export const shareRecordingSchema = z.object({
  kind: z.enum(["podcast", "audiobook"]),
  title,
  durationMinutes: z.number().positive().max(24 * 60).optional(),
  turns: z
    .array(z.object({ speaker: z.enum(["narrator", "host1", "host2"]), text: z.string().min(1).max(100_000) }))
    .min(1)
    .max(20_000),
})

/** A parsed recording. */
export type ShareRecording = z.infer<typeof shareRecordingSchema>

/** Why a file can't be added, as a code the dialog has its own words for. */
export type ShareFileProblem = "newer" | "not-blitz" | "damaged"

/**
 * Reads `manifest.json`.
 * @returns The manifest, or why it can't be used: `newer` when a later Blitz
 *   wrote it, `not-blitz` when it isn't a manifest at all, and `damaged` when
 *   it says it is one but doesn't hold together.
 */
export function readShareManifest(text: string): ShareManifest | ShareFileProblem {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return "not-blitz"
  }
  if (!value || typeof value !== "object" || (value as { format?: unknown }).format !== SHARE_FORMAT)
    return "not-blitz"
  const { version } = value as { version?: unknown }
  if (typeof version === "number" && version > SHARE_VERSION) return "newer"
  const parsed = shareManifestSchema.safeParse(value)
  if (!parsed.success) return "damaged"
  const manifest = parsed.data
  // Everything is found by its key, so two of anything can't have the same one.
  for (const list of [manifest.units, manifest.sources, manifest.exams, manifest.labs, manifest.recordings])
    if (new Set(list.map((entry) => entry.key)).size !== list.length) return "damaged"
  return manifest
}

/** Turns a title into a filename that every system accepts, ending in `.blitz`. */
export function shareFilename(name: string): string {
  const safe = name
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .slice(0, 80)
    .replace(/[. ]+$/, "")
  return `${safe || "Blitz"}${SHARE_EXTENSION}`
}

/** Words a file's size the way Finder does. */
export function shareSize(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1_000))} KB`
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`
}

/** Writes a count with its noun, such as "1 lab" or "3 labs". */
export function shareCount(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? "" : "s"}`
}

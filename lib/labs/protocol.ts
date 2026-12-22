/**
 * Messages between a lab's sandboxed frame and Blitz.
 *
 * A lab's code can't reach Blitz, so this is the one narrow door: the frame
 * asks for a value to be saved, a score to be kept or a question to be put to
 * Ask Blitz, and the host decides. Everything arriving from a frame is
 * untrusted, so `parseLabMessage` checks its shape and size and drops the rest.
 */

/** Marks every message, so other frames' and extensions' messages are ignored. */
export const LAB_CHANNEL = "blitz-lab"

/** Most characters of saved progress one lab may keep, as JSON. */
export const MAX_LAB_SAVED_CHARACTERS = 200_000
/** Most separate values one lab may save. */
export const MAX_LAB_SAVED_KEYS = 100
/** Most characters of a question, a screen description or a problem. */
const MAX_TEXT = 8_000

/** A score as a lab records it. */
export type LabScore = { score: number; outOf: number; label?: string }
/** A score as Blitz keeps it. */
export type LabAttempt = LabScore & { at: number }

/** What a check run found. */
export type LabCheckReport = {
  /** Problems found, written for the agent that will fix them. Empty when the lab passed. */
  problems: string[]
  /** Checks the lab brought that ran and passed. */
  passed: number
}

/** What the frame needs before the lab's code runs. */
export type LabBoot = {
  /** `use` shows the lab; `check` tries it out unseen and reports what broke. */
  mode: "use" | "check"
  saved: Record<string, unknown>
  attempts: LabAttempt[]
  theme: LabTheme
}

/** The app's appearance, applied to the frame's root element. */
export type LabTheme = { dark: boolean; accent: string }

/** A message the frame sends out. */
export type LabMessage =
  | { type: "ready" }
  | { type: "save"; key: string; value: unknown }
  | { type: "score"; attempt: LabScore }
  | { type: "ask"; question: string }
  | { type: "screen"; text: string }
  | { type: "crash"; message: string }
  | { type: "report"; report: LabCheckReport }

/** A message the host sends in. */
export type LabCommand =
  | { type: "theme"; theme: LabTheme }
  /** Asks for the text on screen, so Ask Blitz can see what the learner sees. */
  | { type: "describe" }

/** Returns the value when it is a string, cut to the longest Blitz accepts. */
function text(value: unknown): string | undefined {
  return typeof value === "string" ? value.slice(0, MAX_TEXT) : undefined
}

/** Returns a valid score, or undefined when the numbers make no sense. */
export function parseLabScore(value: unknown): LabScore | undefined {
  if (!value || typeof value !== "object") return undefined
  const { score, outOf, label } = value as Record<string, unknown>
  if (typeof score !== "number" || typeof outOf !== "number") return undefined
  if (!Number.isFinite(score) || !Number.isFinite(outOf)) return undefined
  if (outOf <= 0 || score < 0 || score > outOf) return undefined
  return { score, outOf, ...(typeof label === "string" && label ? { label: label.slice(0, 120) } : {}) }
}

/**
 * Reads one message from a lab's frame.
 * @param data The event's data, which the lab's own code may have forged.
 * @returns The message, or undefined when it isn't one Blitz accepts.
 */
export function parseLabMessage(data: unknown): LabMessage | undefined {
  if (!data || typeof data !== "object") return undefined
  const message = data as Record<string, unknown>
  if (message.channel !== LAB_CHANNEL) return undefined
  switch (message.type) {
    case "ready":
      return { type: "ready" }
    case "save": {
      const { key, value } = message
      if (typeof key !== "string" || !key || key.length > 120) return undefined
      let size: number
      try {
        size = JSON.stringify(value ?? null).length
      } catch {
        return undefined
      }
      return size > MAX_LAB_SAVED_CHARACTERS ? undefined : { type: "save", key, value: value ?? null }
    }
    case "score": {
      const attempt = parseLabScore(message.attempt)
      return attempt ? { type: "score", attempt } : undefined
    }
    case "ask": {
      const question = text(message.question)
      return question?.trim() ? { type: "ask", question } : undefined
    }
    case "screen": {
      const screen = text(message.text)
      return screen === undefined ? undefined : { type: "screen", text: screen }
    }
    case "crash":
      return { type: "crash", message: text(message.message) ?? "The lab stopped" }
    case "report": {
      const report = message.report as Partial<LabCheckReport> | undefined
      if (!report || !Array.isArray(report.problems)) return undefined
      return {
        type: "report",
        report: {
          problems: report.problems
            .filter((problem): problem is string => typeof problem === "string")
            .slice(0, 12)
            .map((problem) => problem.slice(0, 1_500)),
          passed: typeof report.passed === "number" && Number.isFinite(report.passed) ? report.passed : 0,
        },
      }
    }
    default:
      return undefined
  }
}

/**
 * Adds one saved value to a lab's progress.
 * @returns The new progress, or undefined when it would be more than Blitz keeps.
 */
export function withSavedValue(
  saved: Record<string, unknown>,
  key: string,
  value: unknown
): Record<string, unknown> | undefined {
  const next = { ...saved, [key]: value }
  if (Object.keys(next).length > MAX_LAB_SAVED_KEYS) return undefined
  return JSON.stringify(next).length > MAX_LAB_SAVED_CHARACTERS ? undefined : next
}

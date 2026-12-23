/**
 * Makes sure the labs a turn made or changed open before its reply finishes.
 *
 * Blitz opens each one itself. The agent is sent back to any that don't, in
 * the same reply, so the learner never hears that a lab is ready when it isn't.
 * It is also sent back, once, when it stops without making the lab at all.
 */

import { labRetryMessage, labStillFailingNote, labUnmadeMessage, MAX_LAB_RETRIES } from "../../labs/app.ts"
import type { ProviderActivityEvent } from "../../provider-activity.ts"
import { CardChatError, type CardChatResult } from "../card-chat.ts"
import type { FailingLab, watchLabs } from "../labs/app-watch.ts"

/** Goes between what the agent wrote before being sent back and after. */
const BREAK = "\n\n"

/** Joins two traces of an agent's thinking, either of which may be missing. */
function joined(before: string | undefined, after: string | undefined): string | undefined {
  return [before, after].filter(Boolean).join(BREAK) || undefined
}

/** A line of a list, such as "- a game" or "2) a quiz". */
const LIST_LINE = /^\s*([-*•]|\d+[.)])\s/

/** A question mark that ends a sentence, with any closing marks after it. A link's address has them too, inside a word. */
const QUESTION = /\?["'”’)\]*_`]*(\s|$)/

/**
 * Whether a reply ends by asking the learner something. The question can be
 * followed by the rest of its paragraph or by a list of answers to choose from.
 */
export function endsByAsking(text: string): boolean {
  const paragraphs = text.trim().split(/\n\s*\n/)
  let last = paragraphs.length - 1
  // A list's items can have gaps between them.
  while (last > 0 && LIST_LINE.test(paragraphs[last])) last -= 1
  return paragraphs.slice(last).some((paragraph) => QUESTION.test(paragraph))
}

/**
 * Opens a turn's labs, has the agent fix any that fail, and tries them again.
 * It stops after `MAX_LAB_RETRIES`, and then the reply says which still fail.
 *
 * @param options.labs - The watcher following the turn.
 * @param options.result - The agent's finished reply.
 * @param options.signal - Aborts when the learner stops the turn or it runs out of time.
 * @param options.carryOn - Sends the agent a message in the same thread.
 * @param options.partial - Text the agent's current attempt has streamed.
 * @param options.write - Adds Blitz's own text to the reply as it streams.
 * @param options.activity - Adds to the reply's list of what was done.
 * @returns The whole reply, and the labs that still don't open.
 * @throws When the turn is stopped or runs out of time.
 */
export async function openTurnLabs(options: {
  labs: Pick<ReturnType<typeof watchLabs>, "failing" | "unmade">
  result: CardChatResult
  signal: AbortSignal
  carryOn: (message: string, threadId: string) => Promise<CardChatResult>
  partial: () => string
  write: (text: string) => void
  activity: (event: ProviderActivityEvent) => void
}): Promise<{ result: CardChatResult; failing: FailingLab[] }> {
  const { labs, signal, write } = options
  let { result } = options

  /** Tries the labs, listing it in the reply's activity when any fail. */
  const tryLabs = async (round: number): Promise<FailingLab[]> => {
    const startedAt = Date.now()
    const failing = await labs.failing(signal).catch((error: unknown) => {
      if (!signal.aborted) throw error
      const timedOut = signal.reason instanceof DOMException && signal.reason.name === "TimeoutError"
      throw new CardChatError(timedOut ? "timeout" : "aborted", "The turn ended while its labs were tried", error)
    })
    failing.forEach((lab, index) =>
      options.activity({
        id: `lab-open-${round}-${index}`,
        type: "tool",
        title: `Open the lab "${lab.title}"`,
        status: "failed",
        detail: lab.error,
        startedAt,
        completedAt: Date.now(),
      })
    )
    return failing
  }

  /** Sends the agent back with a message, adding what it writes to the reply. Returns whether it could be. */
  const sendBack = async (message: string): Promise<boolean> => {
    const before = result
    write(BREAK)
    try {
      const after = await options.carryOn(message, before.threadId)
      result = {
        ...after,
        text: `${before.text}${BREAK}${after.text}`,
        thought: joined(before.thought, after.thought),
        durationMs: (before.durationMs ?? 0) + (after.durationMs ?? 0),
      }
      return true
    } catch (error) {
      if (signal.aborted) throw error
      // The reply before this one is whole, so it is kept.
      console.warn("An agent could not be sent back to a lab", error)
      result = { ...before, text: `${before.text}${BREAK}${options.partial()}` }
      return false
    }
  }

  // An agent that ends by asking something is waiting for the learner.
  const unmade = endsByAsking(result.text) ? undefined : await labs.unmade()
  if (unmade) await sendBack(labUnmadeMessage(unmade))

  let failing = await tryLabs(0)
  for (let round = 1; failing.length && round <= MAX_LAB_RETRIES; round += 1) {
    const sent = await sendBack(labRetryMessage(failing))
    failing = await tryLabs(round)
    if (!sent) break
  }
  if (failing.length) {
    const note = `${BREAK}${labStillFailingNote(failing)}`
    write(note)
    result = { ...result, text: `${result.text}${note}` }
  }
  return { result, failing }
}

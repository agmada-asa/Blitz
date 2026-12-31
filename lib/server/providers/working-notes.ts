/**
 * Tells an agent's working notes from its answer, for runtimes that don't say
 * which is which.
 *
 * Codex marks each message as commentary or answer. Claude Code, OpenCode and
 * Antigravity stream both as plain text, so a note such as "I'll check the
 * other lecture" would open the reply. What sets a note apart is that a tool
 * starts straight after it. That is only known once the text has been written,
 * so the start of each stretch of text is held until it can only be the
 * answer, rather than shown in the reply and then taken away again.
 */

/**
 * Longest text that can still be a working note. In 609 real Blitz replies
 * (December 2026), all 90 notes written before a tool had 199 characters or
 * fewer. More would hold back the start of every answer for longer.
 */
export const MAX_WORKING_NOTE_LENGTH = 280

/** A heading, list item, quote, table row, display formula or fenced block, which only an answer has. */
const ANSWER_BLOCK = /^[ \t]*(?:#{1,6}[ \t]|[-*+][ \t]|\d+[.)][ \t]|>|\||\$\$|```|~~~)/m

/** Whether text can only be part of the answer, whatever follows it. */
function isAnswer(text: string): boolean {
  return text.length > MAX_WORKING_NOTE_LENGTH || ANSWER_BLOCK.test(text)
}

/** Holds back the start of each stretch of text between tools. */
export type NoteHold = {
  /** Takes streamed text and returns what can be shown in the reply now, which may be nothing. */
  push: (delta: string) => string
  /** Called as a tool starts. Returns the note written before it, or nothing if there was none. */
  toolStarted: () => string
  /** Called as the turn ends. Returns the text still held, which no tool followed, so it is the answer. */
  end: () => string
}

/** Creates the hold for one turn. */
export function createNoteHold(): NoteHold {
  let held = ""
  /** Whether the text since the last tool has turned out to be the answer. */
  let answering = false

  /** Empties the hold and returns what was in it. */
  const release = (): string => {
    const text = held
    held = ""
    return text
  }

  return {
    push(delta) {
      if (answering) return delta
      held += delta
      if (!isAnswer(held)) return ""
      answering = true
      return release()
    },
    toolStarted() {
      answering = false
      return release().trim()
    },
    end: release,
  }
}

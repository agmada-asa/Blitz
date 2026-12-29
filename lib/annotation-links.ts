/**
 * Finds the annotation a reply's `annotation:` link points at.
 *
 * Every message the learner sends numbers its own annotations from 1, so a chat
 * with several sets has more than one "Annotation 1". New replies link each one
 * by its id, which is unique in the chat. Replies written before that link by
 * number, so a number is looked up in the set the reply answered first, then in
 * earlier sets, newest first. It has no React or server imports, so the chat and
 * the prompt builder share it and tests can run it directly.
 */

/** One annotation as a reply's links need it. */
export type LinkedAnnotation = {
  id: string
  /** Its number within the message it was sent with, from 1. */
  number?: number
  messageId: string
  selectedText: string
  note: string
  createdAt?: number
}

/** A saved chat message, as far as its annotations go. */
type MessageWithAnnotations = {
  readonly role: "user" | "assistant"
  readonly annotations?: readonly LinkedAnnotation[]
}

/** What an id may hold to go in a Markdown link as it is. */
const LINKABLE_ID = /^[A-Za-z0-9_-]{1,100}$/

/**
 * Returns what goes after `annotation:` in a link to one annotation.
 *
 * @param annotation - The annotation, with its id and its number in its message.
 * @param index - Its place in its message, for one saved without a number.
 * @returns Its id, or its number when the id couldn't sit in a link unescaped.
 */
export function annotationLinkTarget(
  annotation: Pick<LinkedAnnotation, "id" | "number">,
  index: number
): string {
  return LINKABLE_ID.test(annotation.id)
    ? annotation.id
    : String(annotation.number ?? index + 1)
}

/**
 * Spells out the annotations sent with an earlier message, with their links,
 * for the history replayed when the model's own conversation is gone. A later
 * reply can then still link to them.
 *
 * @param annotations - The annotations saved with one of the learner's messages.
 * @returns One paragraph each, or an empty string when there are none.
 */
export function replayedAnnotationsText(
  annotations: readonly Pick<LinkedAnnotation, "id" | "number" | "selectedText" | "note">[]
): string {
  return annotations
    .map((annotation, index) => {
      const number = annotation.number ?? index + 1
      return `[Annotation ${number}](annotation:${annotationLinkTarget(annotation, index)}) on your words "${annotation.selectedText}": ${annotation.note}`
    })
    .join("\n\n")
}

/**
 * Lists the annotations one reply can link to, in the order a number is looked
 * up: the set sent with the learner's latest message before the reply first,
 * then each earlier set, newest first. Later messages and unsent notes are left
 * out, since the reply was written before them.
 *
 * @param messages - The chat's messages, oldest first.
 * @param replyIndex - Where the reply is in `messages`.
 * @returns Copies numbered within their own message; one saved without a number
 *   takes its place in that message, as the prompt that sent it did.
 */
export function linkableAnnotations(
  messages: readonly MessageWithAnnotations[],
  replyIndex: number
): LinkedAnnotation[] {
  const found: LinkedAnnotation[] = []
  for (let index = replyIndex - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== "user" || !message.annotations?.length) continue
    message.annotations.forEach(
      ({ id, number, messageId, selectedText, note, createdAt }, place) => {
        found.push({
          id,
          number: number ?? place + 1,
          messageId,
          selectedText,
          note,
          ...(createdAt === undefined ? {} : { createdAt }),
        })
      }
    )
  }
  return found
}

/**
 * Finds the annotation a link names.
 *
 * @param target - What follows `annotation:` in the link: an id, or a number
 *   from a reply written before links carried ids.
 * @param annotations - From `linkableAnnotations`, nearest set first.
 * @returns The annotation with that id; failing that, the first with that
 *   number; or nothing when neither is there.
 */
export function findLinkedAnnotation<Item extends LinkedAnnotation>(
  target: string,
  annotations: readonly Item[] | undefined
): Item | undefined {
  if (!annotations?.length) return undefined
  return (
    annotations.find((item) => item.id === target) ??
    annotations.find(
      (item) => item.number !== undefined && String(item.number) === target
    )
  )
}

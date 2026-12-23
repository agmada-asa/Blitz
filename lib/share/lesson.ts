/**
 * Turns a lesson into what a `.blitz` file carries.
 *
 * Only the lesson itself is taken: its plan, the quick check, the newest
 * version of each section and the recap. The learner's messages, what the
 * tutor answered to them, and every quiz answer stay behind.
 */
import { citationLinkProse, type ChatCitation } from "../citations.ts"
import { taughtReplies, type RefreshDeck } from "../refresh.ts"
import {
  isTeachPrecheck,
  parseTeachOutline,
  parseTeachSectionMarker,
  type TeachOutline,
} from "../teach.ts"
import { arrangeTeachReplacements, type TeachArrangedMessage } from "../teach-updates.ts"
import type { ShareLesson, ShareReply } from "./format.ts"

/** A saved lesson message, with the passages it links to. */
export type SharedMessage = TeachArrangedMessage & { citations: readonly ChatCitation[] }

/** A section that came in a file and is still waiting for the learner to reach it. `done` is the recap. */
export type WaitingSection = { sectionId: string; content: string; citations: readonly ChatCitation[] }

/** Matches a citation link and the text it is wrapped around. */
const CITATION_LINK = /\[((?:\\.|[^\]\\])*)\]\(citation:([A-Za-z0-9_-]+)\)/g

/** Matches the outline's own block, in either kind of fence. */
const OUTLINE_BLOCK = /^ {0,3}(`{3,}|~{3,})[ \t]*outline\b[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*$\n?/im

/**
 * Keeps the citations whose file is being shared and drops the rest.
 *
 * A link to a passage that isn't coming would lead nowhere, so a location
 * label such as "Page 8" goes with it, while words of the sentence stay.
 *
 * @param sourceKeys The key of each shared file, by the ID of its source here.
 */
export function shareReply(
  content: string,
  citations: readonly ChatCitation[],
  sourceKeys: ReadonlyMap<string, string>
): ShareReply {
  const byId = new Map(citations.map((citation) => [citation.id, citation]))
  const kept = new Map<string, ShareReply["citations"][number]>()
  const text = content.replace(CITATION_LINK, (link: string, words: string, id: string) => {
    const citation = byId.get(id)
    const sourceKey = citation?.sourceId ? sourceKeys.get(citation.sourceId) : undefined
    if (citation && sourceKey) {
      kept.set(id, {
        id,
        filename: citation.filename,
        label: citation.label,
        text: citation.text,
        startOffset: citation.startOffset,
        endOffset: citation.endOffset,
        ...(citation.page === undefined ? {} : { page: citation.page }),
        sourceKey,
      })
      return link
    }
    return citation ? (citationLinkProse(words, citation) ?? "") : ""
  })
  return {
    // Taking a label out can leave a space before the full stop that followed it.
    content: text === content ? content : text.replace(/ +([.,;:!?])/g, "$1"),
    citations: [...kept.values()],
  }
}

/** Writes the outline block a lesson opens with. */
function outlineBlock(outline: TeachOutline): string {
  return ["```outline", JSON.stringify(outline), "```"].join("\n")
}

/** The lesson's newest replies: one for each finished section, and the recap. */
function lessonReplies(
  outline: TeachOutline,
  messages: readonly SharedMessage[],
  waiting: readonly WaitingSection[]
) {
  const parts = new Map(waiting.map((part) => [part.sectionId, part]))
  const sections = new Map<string, Pick<SharedMessage, "content" | "citations">>()
  for (const { id } of outline.sections) {
    const part = parts.get(id)
    if (part) sections.set(id, part)
  }
  for (const [id, replies] of taughtReplies(outline, messages)) {
    // The first opens the section. The rest answer what the learner asked in it.
    const [opening] = replies
    if (opening?.status === "completed" && parseTeachSectionMarker(opening.content)) sections.set(id, opening)
  }
  let recap: Pick<SharedMessage, "content" | "citations"> | undefined = parts.get("done")
  for (const { show } of arrangeTeachReplacements(messages))
    if (
      show?.role === "assistant" &&
      show.status === "completed" &&
      parseTeachSectionMarker(show.content)?.kind === "done"
    )
      recap = show
  return { sections, recap }
}

/**
 * Builds the shared copy of a lesson.
 * @param outline The lesson's plan as it stands now, updates included.
 * @param messages The lesson's messages, oldest first.
 * @param sourceKeys The key of each shared file, by the ID of its source here.
 * @param waiting Sections the lesson itself came with that haven't been reached.
 */
export function shareLesson(
  outline: TeachOutline,
  messages: readonly SharedMessage[],
  sourceKeys: ReadonlyMap<string, string>,
  waiting: readonly WaitingSection[] = []
): ShareLesson {
  const { sections, recap } = lessonReplies(outline, messages, waiting)
  const first = messages.find(
    (message) =>
      message.role === "assistant" &&
      message.status === "completed" &&
      Boolean(parseTeachOutline(message.content)) &&
      isTeachPrecheck(message.content)
  )
  // An update changes the plan and not the reply that first proposed it. A
  // lesson that began with a question has no quick check, so it has only the plan.
  const check = first ? shareReply(first.content.replace(OUTLINE_BLOCK, ""), [], sourceKeys).content.trim() : ""
  return {
    outline,
    opening: [outlineBlock(outline), check].filter(Boolean).join("\n\n"),
    sections: outline.sections.flatMap((section) => {
      const reply = sections.get(section.id)
      return reply ? [{ id: section.id, ...shareReply(reply.content, reply.citations, sourceKeys) }] : []
    }),
    // A recap of a lesson that is missing sections would sum up what isn't there.
    ...(recap && sections.size === outline.sections.length
      ? { recap: shareReply(recap.content, recap.citations, sourceKeys) }
      : {}),
  }
}

/** Reduces Markdown to its words, so spacing between blocks doesn't matter. */
const words = (markdown: string) => markdown.replace(/\s+/g, " ").trim()

/**
 * Keeps the refresher cards that can be shared.
 *
 * Cards are written from everything the tutor said in a section, answers to the
 * learner's own questions included. Only a card whose passage is wholly in the
 * reply that opened its section goes, since that reply is all that is shared of
 * the section. The lines written about the lesson as a whole stay behind when
 * the learner asked anything in it.
 *
 * @param lesson The lesson the cards were written from. Without it nothing can be checked, so nothing goes.
 * @param messages The lesson's messages, oldest first.
 * @returns The cards to share, or null when there are none.
 */
export function shareCards(
  deck: RefreshDeck,
  lesson: { outline: TeachOutline } | null,
  messages: readonly SharedMessage[]
): RefreshDeck | null {
  if (!lesson) return null
  const replies = taughtReplies(lesson.outline, messages)
  const openings = new Map([...replies].map(([id, [opening]]) => [id, words(opening?.content ?? "")]))
  const cards = deck.cards.filter((card) => {
    const opening = openings.get(card.sectionId)
    return Boolean(opening) && card.passage.split(/\n{2,}/).every((block) => opening!.includes(words(block)))
  })
  if (!cards.length) return null
  const asked = [...replies.values()].some((section) => section.length > 1)
  const kept = new Set(cards.map((card) => card.sectionId))
  return {
    intro: asked ? { lede: "", thread: "" } : deck.intro,
    sections: deck.sections
      .filter((section) => kept.has(section.id))
      .map((section) => (asked ? { ...section, why: "" } : section)),
    cards,
  }
}

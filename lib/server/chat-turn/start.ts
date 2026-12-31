/**
 * Starts a workspace chat turn: loads the context a message is sent with,
 * saves the message and an empty reply, then works out what the reply answers
 * and, in a Teach session, the lesson it belongs to.
 *
 * The chat route calls these in order. It registers the run as soon as
 * `startTurn` resolves, so a pause can reach the turn while the rest loads.
 */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import type { AiModelSettings } from "../../ai-model-settings.ts"
import { ATTACHMENTS_ONLY_TEXT } from "../../chat-request-text.ts"
import { parseTeachSectionMarker, TEACH_QUICK_REPLIES } from "../../teach.ts"
import { TEACH_MOVED_ON } from "../../teach-focus.ts"
import { loadSavedAiModelSettings } from "../ai-model-settings.ts"
import { CardChatError } from "../card-chat.ts"
import { chatReplySelection, savedChatReplySelection } from "../teach-turn-settings.ts"
import { chatSearches } from "../workspace-chat-prompt.ts"
import type {
  WorkspaceChatCardContext,
  WorkspaceChatProjectContext,
  WorkspaceChatRequest,
} from "../workspace-chat.ts"
import { resolveSubmittedAttachments, type NativeImages } from "./attachments.ts"
import {
  getCardContext,
  getProjectContext,
  startWorkspaceTurn,
  type PersistedAttachment,
  type StartedTurn,
} from "./functions.ts"
import type { TeachContext, TeachPrecheck } from "./teach.ts"

/** Everything loaded for a message before its turn is saved. */
export type TurnContext = {
  /** The project that owns this chat's uploads, if any. */
  ownerProjectId: Id<"projects"> | undefined
  /** Submitted images, ready for the provider. */
  native: NativeImages
  /** The study card attached to this message, if any. */
  card: WorkspaceChatCardContext | undefined
  /** Projects attached to this message. */
  projects: WorkspaceChatProjectContext[]
  /** What to search the course material for. */
  searches: string[]
  /** Everything attached, in the shape saved beside the message. */
  attachments: PersistedAttachment[]
  modelSettings: AiModelSettings | null
  /** The model Settings chooses for this kind of message. */
  configuredSelection: ReturnType<typeof chatReplySelection>
}

/** Loads the files, card, projects and model settings a message is sent with. */
export async function loadTurnContext(
  client: ConvexHttpClient,
  input: WorkspaceChatRequest
): Promise<TurnContext> {
  // Read without the transcript, which can be long.
  const ownerProjectId = input.chatId
    ? ((
        await client.query(api.workspaceChats.replySelection, {
          chatId: input.chatId,
        })
      )?.projectId ?? undefined)
    : input.projectId
  const native = await resolveSubmittedAttachments(client, input.attachments, {
    ...(ownerProjectId ? { ownerProjectId } : {}),
    ...(input.chatId ? { chatId: input.chatId } : {}),
  })
  // "What does this mean?" has no topic words, so quoted text counts too.
  // Nor does "Give me a hint", so an attached card's question counts as well.
  const card = input.card
    ? await client.query(getCardContext, input.card)
    : undefined
  const searches = chatSearches(input.message, input.annotations, card)
  const projects = input.projectIds.length
    ? await client.query(getProjectContext, { projectIds: input.projectIds })
    : []
  const modelSettings = await loadSavedAiModelSettings(client)
  return {
    ownerProjectId,
    native,
    card,
    projects,
    searches,
    attachments: [
      ...(card
        ? [
            {
              kind: "card" as const,
              label: card.title,
              projectId: card.projectId,
              itemId: card.id,
            },
          ]
        : []),
      ...projects.map((project) => {
        const mention = input.mentions?.find(
          ({ type, id }) => type === "project" && id === project.id
        )
        return {
          kind: "project" as const,
          // The name the message uses, so the sent message can find it.
          label: mention?.label ?? project.title,
          projectId: project.id,
          ...(mention ? { mention: { type: mention.type, id: mention.id } } : {}),
        }
      }),
      ...input.attachments.map((attachment) => {
        const saved = { ...attachment }
        // Only this turn needs these, and the whole text can be a book.
        delete saved.fullText
        delete saved.fullTextPartial
        delete saved.chunkIds
        return saved
      }),
    ],
    modelSettings,
    configuredSelection: chatReplySelection(modelSettings, input.lab ? "lab" : "reply"),
  }
}

/**
 * Saves the learner's message and an empty reply.
 *
 * @throws `CardChatError` with `TEACH_MOVED_ON` when the message answers a
 *   reply that another tab has moved past.
 */
export async function startTurn(
  client: ConvexHttpClient,
  input: WorkspaceChatRequest,
  context: TurnContext
): Promise<StartedTurn> {
  // Read again just before the turn starts, so a provider handoff made
  // in another tab while context loaded is the one this turn uses.
  const selection = savedChatReplySelection(
    context.configuredSelection,
    input.chatId
      ? await client.query(api.workspaceChats.replySelection, { chatId: input.chatId })
      : null
  )
  return client
    .mutation(startWorkspaceTurn, {
      ...(input.chatId ? { chatId: input.chatId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.folderId ? { folderId: input.folderId } : {}),
      ...(input.access ? { access: input.access } : {}),
      providerId: selection.providerId,
      providerModel: selection.model,
      providerEffort: selection.effort,
      ...(input.continuationOf ? { continuationOf: input.continuationOf } : {}),
      ...(input.steeringPrompt ? { steeringPrompt: input.steeringPrompt } : {}),
      clientMessageId: input.clientMessageId,
      message: input.message,
      attachments: context.attachments,
      ...(input.annotations?.length ? { annotations: input.annotations } : {}),
      ...(input.editOf ? { editOf: input.editOf } : {}),
      ...(input.redo
        ? { redoOf: input.redo.messageId, redoStyle: input.redo.style }
        : {}),
      ...(input.after ? { after: input.after } : {}),
    })
    .catch((error: unknown) => {
      // Said plainly, so the Teach screen knows another tab moved on.
      if (error instanceof Error && error.message.includes(TEACH_MOVED_ON))
        throw new CardChatError("invalid-input", TEACH_MOVED_ON, error)
      throw error
    })
}

/** The request a reply answers, which for a continued reply is an earlier one. */
export type AnsweredRequest = {
  /** The request as the provider is sent it. */
  request: WorkspaceChatRequest
  /** The card a rebuilt prompt carries. */
  card: WorkspaceChatCardContext | undefined
  /** What to search the course material for. */
  searches: string[]
}

/**
 * Works out which request the turn answers. A continued reply is searched as
 * it first was, by the request it answers, not by the instruction to continue.
 */
export async function answeredRequest(
  client: ConvexHttpClient,
  input: WorkspaceChatRequest,
  turn: StartedTurn,
  context: TurnContext
): Promise<AnsweredRequest> {
  // A continued reply that stopped before any text resends its request
  // in place of the continue instruction.
  const request =
    turn.resentMessage === undefined
      ? input
      : { ...input, message: turn.resentMessage }
  const earlier = turn.replayContext.messages.filter((item) => item.role === "user")
  const continued =
    turn.resentMessage ??
    (input.continuationOf ? earlier.at(-1)?.content : undefined)
  if (continued === undefined)
    return { request, card: context.card, searches: context.searches }
  const card =
    context.card ??
    (turn.replayContext.card
      ? // A card deleted since is left out rather than failing the turn.
        await client
          .query(getCardContext, turn.replayContext.card)
          .catch(() => undefined)
      : undefined)
  // Only a chat's first message carries its card; the replay leaves
  // out a request that is being sent again.
  const first = earlier.length === (turn.resentMessage === undefined ? 1 : 0)
  return {
    request,
    card,
    // The words that stand for a message with no text name no topic.
    searches: chatSearches(
      continued === ATTACHMENTS_ONLY_TEXT ? "" : continued,
      undefined,
      first ? card : undefined
    ),
  }
}

/** The Teach side of a turn; `teach` is null in an ordinary chat. */
export type TurnLesson = {
  /** The session's unit, material and progress. */
  teach: TeachContext | null
  /** What the learner asked, which a redo repeats. */
  learnerMessage: string
  /** Whether the reply answers `Plan my lesson`. */
  planning: boolean
  /** The learner's saved pre-check answers, when the prompt needs them. */
  precheck: TeachPrecheck | undefined
}

/**
 * Loads what the tutor is given for one message in a lesson.
 *
 * @param resumedSectionId - The section the reply has already opened, if it has.
 */
export async function loadLessonContext(
  client: ConvexHttpClient,
  chatId: Id<"workspaceChats">,
  message: string,
  resumedSectionId?: string
): Promise<Pick<TurnLesson, "teach" | "planning" | "precheck">> {
  const teach = await client.query(api.units.teachContext, {
    chatId,
    message,
    ...(resumedSectionId ? { resumedSectionId } : {}),
  })
  // `Plan my lesson` carries the learner's pre-check answers, read from
  // the saved answers rather than trusted from the browser. A plan with
  // skimmed sections keeps them, so a rebuilt session knows what to cover.
  const planning = message.trim() === TEACH_QUICK_REPLIES.precheckDone
  const precheck =
    teach && (planning || teach.plan?.some((entry) => entry.mode === "skim"))
      ? await client.query(api.teach.precheckResults, { chatId })
      : undefined
  return { teach, planning, precheck }
}

/** Loads the lesson a turn belongs to. A Teach session is a chat with its unit's material and protocol. */
export async function loadLesson(
  client: ConvexHttpClient,
  input: WorkspaceChatRequest,
  turn: StartedTurn,
  request: WorkspaceChatRequest
): Promise<TurnLesson> {
  // A redo resends the request its replaced reply answered.
  const learnerMessage =
    turn.redo?.tutorMessage ?? turn.redo?.originalMessage ?? request.message
  // A resumed reply already named its section, and a redo teaches the
  // section its replaced reply did; citations follow that section.
  const resumed = turn.replyPrefix
    ? parseTeachSectionMarker(turn.replyPrefix)
    : turn.redo?.sectionId
      ? { kind: "section" as const, id: turn.redo.sectionId }
      : undefined
  const context = input.chatId
    ? await loadLessonContext(
        client,
        turn.chatId,
        learnerMessage,
        resumed?.kind === "section" ? resumed.id : undefined
      )
    : { teach: null, planning: false, precheck: undefined }
  return { ...context, learnerMessage }
}

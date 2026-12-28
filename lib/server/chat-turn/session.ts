/**
 * Decides how a turn meets its provider's saved session, and what it is sent:
 * whether the session carries on, is copied from a branch's source, is seeded
 * after a handoff, compacts first, or is rebuilt from the transcript.
 */

import type { PortableTranscript } from "agent-engines"
import type { ConvexHttpClient } from "convex/browser"

import type { Id } from "../../../convex/_generated/dataModel.js"
import { providerLabel } from "../../provider-handoff.ts"
import type { ProviderThreadFeatures } from "../../provider-thread-features.ts"
import { teachRedoMessage } from "../../teach.ts"
import { handoffPrompt, readHandoffTranscript } from "../provider-handoff.ts"
import {
  buildWorkspaceChatPrompt,
  standaloneRequest,
  type WorkspaceChatCardContext,
  type WorkspaceChatProjectContext,
} from "../workspace-chat.ts"
import { appendReplayImages, type NativeImages } from "./attachments.ts"
import { getProjectContext, type StartedTurn } from "./functions.ts"
import { replayedChatPrompt } from "./replay.ts"
import type { AnsweredRequest, TurnLesson } from "./start.ts"
import { teachTurnPrompt } from "./teach.ts"

/** Most projects one turn's prompt draws on, attached now or earlier. */
const MAX_TURN_PROJECTS = 3

/**
 * Adds projects attached on earlier turns, searched for this question.
 * Retrieval follows each new question, including projects whose provider
 * conversation does not need replay.
 *
 * @returns The turn's own projects first, then the earlier ones there is room for.
 */
export async function withEarlierProjects(
  client: ConvexHttpClient,
  projects: readonly WorkspaceChatProjectContext[],
  earlierIds: readonly Id<"projects">[],
  question: string
): Promise<WorkspaceChatProjectContext[]> {
  const all = [...projects]
  const missing = earlierIds
    .filter((projectId) => !projects.some((project) => project.id === projectId))
    .slice(0, Math.max(0, MAX_TURN_PROJECTS - projects.length))
  for (const projectId of missing) {
    try {
      all.push(
        ...(await client.query(getProjectContext, {
          projectIds: [projectId],
          question,
        }))
      )
    } catch {
      // A removed historical project does not invalidate the conversation.
    }
  }
  return all
}

/** What the prompts of one turn are built from. */
type PromptOptions = {
  client: ConvexHttpClient
  turn: StartedTurn
  answered: AnsweredRequest
  lesson: TurnLesson
  /** The card attached to this message, which a rebuilt prompt may find earlier instead. */
  card: WorkspaceChatCardContext | undefined
  /** Every project the turn draws on; see `withEarlierProjects`. */
  projects: WorkspaceChatProjectContext[]
  native: NativeImages
  /** Who owns the chat's uploads, to read earlier images. */
  owners: { ownerProjectId?: Id<"projects">; chatId?: Id<"workspaceChats"> }
  /** Stops reading earlier images when the turn ends early. */
  signal: AbortSignal
}

/** Builds the prompts one turn may need, each only when asked for. */
export function createTurnPrompts(options: PromptOptions) {
  const { client, turn, answered, lesson, projects, native } = options
  const { teach, planning, precheck } = lesson
  /** What the tutor is asked this turn: a redo adds its steer. */
  const message = turn.redo
    ? teachRedoMessage(lesson.learnerMessage, turn.redo.style)
    : (teach?.turnInstruction ?? answered.request.message)
  /** Builds this Teach turn's prompt; see `teachTurnPrompt`. */
  const teachPrompt = (
    includeContext: boolean,
    { afterCompaction, ...asked }: { afterCompaction?: boolean; message?: string } = {}
  ): string =>
    teachTurnPrompt(teach!, {
      message: asked.message ?? message,
      includeContext,
      ...(afterCompaction ? { afterCompaction: true } : {}),
      history: turn.replayContext.messages,
      ...(precheck ? (planning ? { precheck } : { precheckContext: precheck }) : {}),
    })
  /** Adds the images earlier turns attached, which a new session has not seen. */
  const addEarlierImages = (images: NativeImages): Promise<void> =>
    appendReplayImages(
      client,
      turn.replayContext.attachments,
      options.owners,
      images,
      options.signal
    )
  let replayed: Promise<string> | undefined
  return {
    /** What the provider is asked, before any material or history. */
    message: teach ? message : standaloneRequest(answered.request),
    teachPrompt,
    addEarlierImages,
    /** The prompt for a session that still holds the conversation. */
    plain: (): string =>
      buildWorkspaceChatPrompt(answered.request, projects, options.card),
    /**
     * The chat's cards and projects without its messages, for a session seeded
     * with them. The seed shortens long messages, which can cut the card or
     * passage the chat is about, so a handoff attaches that context again.
     */
    contextOnly: (): Promise<string> =>
      replayedChatPrompt(
        client,
        answered.request,
        turn.replayContext,
        projects,
        answered.card,
        { dialogue: false }
      ),
    /** Rebuilds prior dialogue and attachments, once, when thread continuity is uncertain. */
    withReplay: (): Promise<string> => {
      if (teach) return Promise.resolve(teachPrompt(true))
      replayed ??= addEarlierImages(native).then(() =>
        replayedChatPrompt(
          client,
          answered.request,
          turn.replayContext,
          projects,
          answered.card
        )
      )
      return replayed
    },
  }
}

/** The prompts of one turn. */
export type TurnPrompts = ReturnType<typeof createTurnPrompts>

/** How a turn meets its provider's session, and the prompt it opens with. */
export type SessionPlan = {
  /** The first attempt's prompt, before its citations. */
  prompt: string
  /** The saved session to carry on; absent when it must start again. */
  threadId: string | undefined
  /** A branch's source session to copy. */
  fork: StartedTurn["fork"]
  /** Another provider's conversation to open the session with. */
  seed: PortableTranscript | undefined
  /** This turn's images, and any earlier ones a seeded session is given too. */
  images: NativeImages["images"]
  /** The earlier images among them, to name should the session have to go without. */
  earlierImages: { id: Id<"chatDocuments">; name: string }[]
  /** Whether the session compacts before the turn. */
  compactFirst: boolean
  /** The runtime turn to rewind to before, for a redo. */
  rewindBeforeTurnId: string | undefined
  /** Whether the prompt sends the lesson's material again. */
  restated: boolean
}

/**
 * Plans the first attempt.
 *
 * @param options.resetContext - Whether the chat's settings changed enough that
 *   its saved session can't be used.
 */
export async function planSession(options: {
  turn: StartedTurn
  teach: boolean
  prompts: TurnPrompts
  native: NativeImages
  features: ProviderThreadFeatures
  resetContext: boolean
  workspaceDirectory: string
}): Promise<SessionPlan> {
  const { turn, teach, prompts, native, features, resetContext } = options
  // A branch copies its source's runtime session when it can; a reset
  // or a provider without forks replays the transcript instead.
  const fork = !resetContext && features.fork ? turn.fork : null
  // After a usage-limit handoff the new provider's session is seeded
  // with the old session's transcript, so the prompt needs no replay.
  // Teach rebuilds from its unit and plan instead, which a seed of its
  // first prompt (the whole unit) would only duplicate.
  const seed =
    turn.providerHandoff && !teach && !resetContext
      ? await readHandoffTranscript(turn.providerHandoff, options.workspaceDirectory)
      : undefined
  const replay = !seed && ((turn.shouldReplayContext && !fork) || resetContext)
  // A long Teach session compacts before the turn, then restates the
  // unit material, outline, and plan the summary may have lost.
  const compactFirst =
    teach && !replay && features.compact && turn.context.compactFirst
  const restate = teach && !replay && !compactFirst && turn.context.restate
  let images = native.images
  let earlierImages: SessionPlan["earlierImages"] = []
  if (seed) {
    // Images carried to a new provider are extra: one that can't be read,
    // or a model that takes none, must not stop the chat from moving.
    const carried: NativeImages = {
      ...native,
      images: [...native.images],
      documentIds: new Set(native.documentIds),
    }
    await prompts
      .addEarlierImages(carried)
      .catch(() =>
        console.warn("Workspace chat could not carry over an earlier image")
      )
    images = carried.images
    earlierImages = carried.sources.slice(native.sources.length)
  }
  return {
    prompt: seed
      ? handoffPrompt(
          await prompts.contextOnly(),
          providerLabel(turn.providerHandoff!.fromProviderId),
          turn.replyPrefix
        )
      : teach
        ? prompts.teachPrompt(replay || restate, { afterCompaction: restate })
        : replay
          ? await prompts.withReplay()
          : prompts.plain(),
    threadId: resetContext ? undefined : (turn.providerSessionId ?? undefined),
    fork,
    seed,
    images,
    earlierImages,
    compactFirst,
    rewindBeforeTurnId:
      turn.redo && !replay && features.rewind ? turn.redo.beforeTurnId : undefined,
    restated: replay || restate,
  }
}

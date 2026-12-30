"use client"

/**
 * Shares chat-level handlers and state with interactive Markdown blocks.
 *
 * The chat or Teach page wraps each assistant message in `InteractiveBlocksProvider` so quizzes can be
 * scored and recorded by the server, previously answered quizzes reload in their answered state,
 * interactive pages open where the learner left them, and follow-up suggestions can send a new message.
 * Blocks rendered without a provider still work: quizzes grade locally, pages start afresh each time and
 * follow-up suggestions stay hidden.
 */
import { createContext, useContext, type ReactNode } from "react"
import type {
  LabBlock,
  QuizBlock,
  VizBlock,
  VizUpdateBlock,
} from "@/lib/interactive-blocks"
import type { VizOffer, VizPage, VizState, VizStudy } from "@/lib/viz-pages"

/** Handlers and state for the interactive blocks inside one message. */
export type InteractiveBlocksContextValue = {
  /** True while the message containing these blocks is still streaming. */
  streaming?: boolean
  /** Server-scored answer. Return null to fall back to local scoring. Throwing shows a retryable error. */
  onQuizAnswer?: (
    block: QuizBlock,
    selectedOptionIds: string[],
    /** `guess` when the learner marked the answer as a guess. */
    confidence?: "guess"
  ) => Promise<{ correct: boolean } | null>
  /**
   * True where answers become review evidence (Teach and drills), so quizzes
   * offer the "Mark as a guess" toggle and pass its value to `onQuizAnswer`.
   */
  acceptsConfidence?: boolean
  /** Previously recorded answers keyed by quiz id, so reloads show answered state. */
  answeredQuizzes?: Record<
    string,
    { selectedOptionIds: string[]; correct: boolean }
  >
  /** Asks a suggested follow-up: as the next message in a chat, in the side chat in Teach. Suggestions are hidden without it. */
  onFollowUp?: (text: string) => void
  /** Lets a lab the reply offers be made. Without it, such as on an older reply, the offer has no button. */
  labMaking?: LabMaking
  /** Lets quizzes be saved to a unit's question bank; the action is hidden without it. */
  quizSaving?: QuizSaving
  /**
   * Finds the page an interactive block draws or changes, with where the learner got to in it. Returns
   * nothing for a block that has no page. Without it, each page stands alone and nothing is saved.
   */
  findPage?: (block: VizBlock | VizUpdateBlock) => VizPageUse | undefined
}

/** An interactive page as a chat or lesson keeps it. */
export type VizPageUse = {
  page: VizPage
  /** Whether the page lives in this block, rather than in a later reply that changed it. */
  current: boolean
  /** Whether what it opens with has loaded. */
  ready: boolean
  /** The state it opens with, or nothing the first time. */
  state?: VizState
  /** The status saved with that state. */
  note?: string
  /** The learner's progress, for a page that asks for it. */
  study?: VizStudy
  /** Keeps the page's state. `used` is whether the learner has done anything in it yet. */
  onSave: (change: { state: VizState; note?: string; used: boolean }) => void
  /** Sends a question from the page, with what went wrong in it when that's what it's about. */
  onAsk?: (text: string, error?: string) => void
  /** Finds the address an offer opens, or nothing when it can't be opened from here. */
  hrefFor?: (offer: VizOffer) => string | undefined
}

/** Where a lab offered in a chat can be made. */
export type LabMaking = {
  /** Projects to choose from. */
  projects: Array<{ id: string; title: string }>
  /** Project chosen first, when the chat has one. */
  defaultProjectId?: string
  /** Gives the chat full access to the project and has it make the lab. */
  onMake: (block: LabBlock, projectId: string) => void
}

/** Where a message's quizzes can be saved, and which already are. */
export type QuizSaving = {
  /** Module the units belong to, for the link to its Practice page. */
  projectId: string
  /** Units in the module, in order. */
  units: Array<{ id: string; title: string }>
  /** Unit offered first. */
  defaultUnitId: string
  /** Quizzes in this message already saved, keyed by quiz id. */
  saved: Record<string, { unitId: string; unitTitle: string }>
  /** Saves quizzes to a unit. Throwing shows a retryable error. */
  onSave: (quizIds: string[], unitId: string) => Promise<void>
}

/**
 * Renders Markdown nested inside an interactive block. Nested Markdown never renders further
 * interactive blocks, so a quiz inside a step body appears as code instead of recursing.
 * @param text Markdown source.
 * @param options `inline` draws it, lists, formulas and code included, with only the elements allowed inside
 * buttons, labels, legends and headings, where block elements are invalid. `linksAsText` goes with it for text
 * inside something that is pressed, where a link or a citation of its own would be a button in a button.
 */
export type MarkdownRenderer = (
  text: string,
  options?: { inline?: boolean; linksAsText?: boolean }
) => ReactNode

/** Default value used when no provider is present: local grading and no follow-up handler. */
const InteractiveBlocksContext = createContext<InteractiveBlocksContextValue>(
  {}
)

/**
 * Provides interactive block handlers to every `Markdown` rendered inside it.
 * @param value Handlers and state for the message; keep handler identities stable to avoid re-renders.
 * @param children Message content.
 * @returns The context provider.
 */
export function InteractiveBlocksProvider({
  value,
  children,
}: {
  value: InteractiveBlocksContextValue
  children: ReactNode
}) {
  return (
    <InteractiveBlocksContext.Provider value={value}>
      {children}
    </InteractiveBlocksContext.Provider>
  )
}

/**
 * Reads the nearest interactive block handlers.
 * @returns The provider value, or an empty object when no provider is present.
 */
export function useInteractiveBlocks(): InteractiveBlocksContextValue {
  return useContext(InteractiveBlocksContext)
}

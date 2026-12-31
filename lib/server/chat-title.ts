/**
 * Generates succinct titles for newly created workspace chats, and says which
 * of the learner's projects each one is about.
 *
 * Owns the prompt assembly, output sanitization, and execution lifecycle for
 * both, which one short turn answers through the cheapest available provider
 * model with lowest or no reasoning effort. For Codex, "available" means the
 * live model catalog, so a model the runtime has retired is never chosen.
 */

import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  resolveCheapestAiModelSelection,
  type AiProviderId,
} from "../ai-model-settings.ts"
import { cutText } from "../cut-text.ts"
import { getCodexModelCatalog } from "./providers/codex-models.ts"
import { runProviderTextTurn } from "./providers/run-text-turn.ts"

/** Maximum character length allowed for a persisted chat title. */
export const MAX_CHAT_TITLE_LENGTH = 64

/** Wall-clock timeout for lightweight title generation before falling back. */
const TITLE_GENERATION_TIMEOUT_MS = 15_000

/** Deadline for reading the Codex model catalog before choosing a title model. */
const TITLE_CATALOG_TIMEOUT_MS = 5_000

/** Most characters of a project's name the prompt gives. */
const MAX_PROJECT_TITLE_LENGTH = 120

/** Most characters of a project's unit names the prompt gives. */
const MAX_PROJECT_UNITS_LENGTH = 1_200

/** The line that answers which project a chat is about, by its name: `Project: Biology`, or `Project: none`. */
const PROJECT_LINE = /^[ \t*_`#>-]*project[ \t*_`]*:(.*)$/gim

/** A project a new chat could belong to. */
export type FilingProject<Id extends string = string> = {
  readonly id: Id
  readonly title: string
  /** The names of its units, which say what the project covers. */
  readonly units: readonly string[]
}

/** Puts a name on one line, so it can't pass for another project's. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()

/** The name a project goes by in the prompt. */
const listedName = (project: FilingProject): string =>
  cutText(oneLine(project.title), MAX_PROJECT_TITLE_LENGTH)

/**
 * Lists the projects, each with its units, for the model to pick from. They
 * aren't numbered, because a small model confuses a project's number with one
 * in its name, such as "Part 3".
 */
function projectList(projects: readonly FilingProject[]): string {
  return projects
    .map((project) => {
      const covers = cutText(project.units.map(oneLine).join("; "), MAX_PROJECT_UNITS_LENGTH)
      return `- ${listedName(project)}${covers ? `\n  Units: ${covers}` : ""}`
    })
    .join("\n")
}

/**
 * Builds the text prompt sent to the cheapest model to generate a succinct chat title.
 *
 * @param message - The first message sent by the user in the new chat.
 * @param contextLabels - Optional labels of attached context items (files, cards, projects).
 * @param projects - Projects to file the chat under, when it has none yet.
 * @returns The prepared instruction prompt.
 */
export function buildChatTitlePrompt(
  message: string,
  contextLabels: readonly string[] = [],
  projects: readonly FilingProject[] = []
): string {
  const cleanMessage = cutText(message.trim(), 2_000)
  const contextSnippet = contextLabels.length
    ? `Context items attached to this chat: ${contextLabels.join(", ")}\n\n`
    : ""
  const requirements =
    `Requirements:\n` +
    `- Provide a succinct, descriptive title between 2 and 6 words.\n` +
    `- Capture the core topic, intention, or question.\n` +
    `- Output ONLY the plain title text with no surrounding quotes, no markdown, no prefixes like "Title:", and no trailing punctuation.\n` +
    `- Must be under 60 characters.`
  return (
    `You are generating a concise, succinct title for a new chat based on the user's first message.\n\n` +
    `${contextSnippet}` +
    `User message:\n"""\n${cleanMessage}\n"""\n\n` +
    requirements +
    (projects.length
      ? `\n\nThe user studies these projects, which are their courses:\n${projectList(projects)}\n\n` +
        `After the title, add a second line that files the chat under the project it belongs to:\n` +
        `- Go by the topic of the message and of anything attached to the chat. A vague message about an attached item is about that item's topic.\n` +
        `- Write "Project: " and the project's name, copied exactly, when one project's subject clearly covers the topic, even if none of its units names it. The message may call a project by its initials or course code.\n` +
        `- Write "Project: none" when there is no topic to go by, the topic isn't part of any of these courses, or two projects fit equally well. A wrong project is worse than none.`
      : "")
  )
}

/**
 * Cleans, sanitizes, and bounds raw model output to fit within Convex chat title limits.
 *
 * Strips formatting artifacts such as surrounding quotation marks, markdown decoration,
 * leading labels (e.g. "Title:"), and trailing punctuation, falling back to the initial
 * fallback string if the model returns blank or malformed text.
 *
 * @param rawText - Raw text response from the model.
 * @param fallback - Fallback title to use if the text is empty or invalid.
 * @returns A clean, single-line title bounded to at most 64 characters.
 */
export function parseChatTitleOutput(
  rawText: string,
  fallback: string
): string {
  let text = rawText.trim()
  // Remove markdown formatting like backticks, bold, italic, or headers.
  text = text.replace(/[*_`#]/g, "")
  // Remove common leading label prefixes.
  text = text.replace(/^(?:title|subject|chat title)\s*:\s*/i, "")
  // Remove wrapping quotes and typographic quotation marks.
  text = text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim()
  // Retain only the first line and collapse multiple whitespace characters.
  text = text.split(/\r?\n/)[0]?.trim().replace(/\s+/g, " ") ?? ""
  // Strip trailing period, colon, or semicolons.
  text = text.replace(/[.:;!]+$/, "").trim()
  if (!text) return fallback
  return text.length <= MAX_CHAT_TITLE_LENGTH
    ? text
    : `${cutText(text, MAX_CHAT_TITLE_LENGTH - 1).trimEnd()}…`
}

/** What the title turn said about a new chat. */
export type ChatNaming<Id extends string = string> = {
  /** The generated title, or the fallback. */
  title: string
  /** The project the chat is about, when it is clearly one of those given. */
  projectId?: Id
}

/** A name's words in lower case with a space around each, so whole words can be compared. "C++" and "C#" are words. */
const wordsOf = (name: string): string =>
  ` ${name.toLowerCase().split(/[^\p{L}\p{N}+#]+/u).filter(Boolean).join(" ")} `

/**
 * Finds the project a model named. Small models shorten a name even when asked
 * to copy it, such as "Networks" for "COMP101: Networks", so words from one
 * project's name are enough when no other project's name has them.
 *
 * @returns Its id, or undefined for `none`, an unknown name, or one that fits two projects.
 */
function namedProject<Id extends string>(
  answer: string,
  projects: readonly FilingProject<Id>[]
): Id | undefined {
  const words = wordsOf(answer)
  // A number alone, such as one in "Part 2", names nothing.
  if (words === " none " || !/\p{L}/u.test(words)) return undefined
  const exact = projects.filter((project) => wordsOf(listedName(project)) === words)
  const named = exact.length
    ? exact
    : projects.filter((project) => wordsOf(listedName(project)).includes(words))
  return named.length === 1 ? named[0].id : undefined
}

/**
 * Reads a new chat's title and project from the model's answer.
 *
 * @param rawText - Raw text response from the model.
 * @param fallback - Fallback title to use if the answer has none.
 * @param projects - The projects its prompt listed, if any.
 * @returns The title, and the project when the answer names one that was listed.
 */
export function parseChatNaming<Id extends string>(
  rawText: string,
  fallback: string,
  projects: readonly FilingProject<Id>[]
): ChatNaming<Id> {
  // The last such line is the answer; a title can itself begin "Project:".
  const line = projects.length ? [...rawText.matchAll(PROJECT_LINE)].at(-1) : undefined
  if (!line) return { title: parseChatTitleOutput(rawText, fallback) }
  const title = parseChatTitleOutput(
    rawText.slice(0, line.index) + rawText.slice(line.index + line[0].length),
    fallback
  )
  const projectId = namedProject(line[1], projects)
  return projectId ? { title, projectId } : { title }
}

/**
 * Options for executing chat title generation.
 */
export interface GenerateChatTitleOptions<Id extends string = string> {
  /** The first user message initiating the chat. */
  readonly message: string
  /** Optional human-readable labels of attached cards, files, or projects. */
  readonly contextLabels?: readonly string[]
  /** Projects to file the chat under; left out for a chat that has one. */
  readonly projects?: readonly FilingProject<Id>[]
  /** The provider chosen or running for the chat session. */
  readonly providerId: AiProviderId
  /** Optional provider instance identifier. */
  readonly providerInstanceId?: string
  /** Fallback title used if generation fails or produces empty output. */
  readonly fallbackTitle: string
  /** Optional cancellation signal. */
  readonly signal?: AbortSignal
}

/**
 * Generates a succinct chat title using the cheapest model available with lowest/no reasoning,
 * and picks the chat's project in the same turn when it is given any.
 *
 * Runs an isolated, ephemeral turn without tool access or web search. For Codex, the model is
 * chosen from the live catalog; if that cannot be read, Blitz's fallback list is used. If
 * generation times out, errors, or produces invalid output, it safely catches the error and
 * returns the fallback title and no project.
 *
 * @param options - Parameters for the title generation turn.
 * @returns The succinct generated title, or the fallback title on failure, and the project.
 */
export async function generateChatTitle<Id extends string = string>(
  options: GenerateChatTitleOptions<Id>
): Promise<ChatNaming<Id>> {
  const projects = options.projects ?? []
  // Consecutive titles reuse the catalogue's short-lived cache.
  const catalog =
    options.providerId === "codex"
      ? await getCodexModelCatalog({
          requestTimeoutMs: TITLE_CATALOG_TIMEOUT_MS,
        }).catch(() => undefined)
      : undefined
  const selection = resolveCheapestAiModelSelection(options.providerId, {
    modelEnvironmentFallback: process.env.BLITZ_TITLE_MODEL,
    effortEnvironmentFallback: process.env.BLITZ_TITLE_EFFORT,
    ...(catalog ? { catalog } : {}),
  })

  // Create an isolated temporary workspace directory for this ephemeral turn.
  const directory = await mkdtemp(join(tmpdir(), "blitz-title-"))
  try {
    const result = await runProviderTextTurn(
      {
        providerId: selection.providerId,
        ...(options.providerInstanceId
          ? { providerInstanceId: options.providerInstanceId }
          : {}),
        model: selection.model,
        effort: selection.effort,
        workspaceDirectory: directory,
        prompt: buildChatTitlePrompt(options.message, options.contextLabels, projects),
        ephemeral: true,
        webSearchMode: "disabled",
        sandbox: "read-only",
        approvalPolicy: "never",
        signal: options.signal,
        timeoutMs: TITLE_GENERATION_TIMEOUT_MS,
      },
      catalog ? { codexModelCatalog: catalog } : {}
    )
    return parseChatNaming(result.text, options.fallbackTitle, projects)
  } catch {
    // If the provider fails, times out, or is interrupted, gracefully preserve the fallback title.
    return { title: options.fallbackTitle }
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined)
  }
}

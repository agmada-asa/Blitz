/**
 * Runs the agent that writes labs.
 *
 * The agent is only asked for text, and nothing it writes runs here. Claude
 * Code gets no tools at all. Codex can't be started without its own, so it runs
 * in a read-only sandbox with no network, as Blitz's other background work does. Each reply is compiled and type-checked,
 * and sent back with its errors when that fails. A draft that compiles is then
 * tried out in the sandbox by an open Blitz window (`components/labs/
 * lab-checker.tsx`), whose report comes back through `settleLabCheck` and may
 * start another turn. Only a draft that passes becomes the lab.
 */
import { randomUUID } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { resolveAiTaskSelection } from "../../ai-model-settings.ts"
import {
  buildLabChangePrompt,
  buildLabPrompt,
  buildLabRepairPrompt,
  parseLabReply,
  type LabDraft,
} from "../../labs/lab.ts"
import type { LabCheckReport } from "../../labs/protocol.ts"
import { loadSavedAiModelSettings } from "../ai-model-settings.ts"
import { CardChatError } from "../card-chat.ts"
import { serverConvexClient } from "../convex.ts"
import { runProviderTextTurn } from "../providers/run-text-turn.ts"
import { compileLab, readLabApi } from "./compile.ts"
import { whileLabRuns } from "./running.ts"

/** Longest one turn may take, inside the run's lease. */
const TURN_TIMEOUT_MS = 540_000
/** Times a reply that doesn't compile is sent back before giving up. */
const MAX_COMPILE_REPAIRS = 2
/** Times a draft that fails its try-out is sent back before giving up. */
const MAX_CHECK_REPAIRS = 2

/**
 * Reasoning levels raised to `high` for labs. Designing and checking an app
 * takes more thought than a chat reply, and with less the labs come out as
 * plain forms. A learner's own higher choice is kept.
 */
const RAISED_EFFORTS = new Set(["none", "minimal", "low", "medium"])

/** Returns an ID for a new run. */
export function newLabRunId(): string {
  return randomUUID()
}

/** Returns a short learner-facing reason for a failed run. */
function failureMessage(error: unknown): string {
  if (error instanceof CardChatError && error.reason === "spend-limit") return error.message
  const message = error instanceof Error ? error.message : ""
  if (/usage limit|rate limit|quota/i.test(message))
    return "Your AI subscription's usage limit was reached. Try again later."
  if (/timed? ?out/i.test(message)) return "Making this took too long. Try again, or ask for something simpler."
  if (/no code|didn't compile/i.test(message))
    return "Blitz couldn't get it working. Try again, or ask for something simpler."
  return "The lab could not be made. Try again."
}

/** Sends one prompt to the learner's reply model and returns its text. */
async function askAgent(prompt: string): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "blitz-lab-"))
  try {
    const settings = await loadSavedAiModelSettings(serverConvexClient())
    const selection = resolveAiTaskSelection(settings, "reply", {
      providerEnvironmentFallback: process.env.BLITZ_REPLY_PROVIDER,
      modelEnvironmentFallback: process.env.BLITZ_CODEX_MODEL,
      effortEnvironmentFallback: process.env.BLITZ_CODEX_EFFORT,
    })
    const effort = selection.effort && RAISED_EFFORTS.has(selection.effort) ? "high" : selection.effort
    const result = await runProviderTextTurn({
      providerId: selection.providerId,
      model: selection.model,
      ...(effort === undefined ? {} : { effort }),
      workspaceDirectory: directory,
      prompt,
      ephemeral: true,
      webSearchMode: "disabled",
      sandbox: "read-only",
      approvalPolicy: "never",
      timeoutMs: TURN_TIMEOUT_MS,
    })
    return result.text
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/**
 * Writes, changes or repairs a lab until it compiles, then leaves the draft to
 * be tried out. Never throws: a failure is recorded on the run.
 * @param labId Lab with a run started by `labs.create` or `labs.startRun`.
 * @param runId That run, so a replaced one stops quietly.
 * @param problems What the try-out found, when this repairs a draft.
 */
export function runLabBuild(labId: Id<"labs">, runId: string, problems?: readonly string[]): Promise<void> {
  return whileLabRuns(() => writeLab(labId, runId, problems))
}

/** Does the work of `runLabBuild`. */
async function writeLab(labId: Id<"labs">, runId: string, problems?: readonly string[]): Promise<void> {
  const client = serverConvexClient()
  try {
    const context = await client.query(api.labs.buildContext, { labId })
    if (!context?.run || context.run.id !== runId) return
    const { run, current, draft: tried } = context
    const kit = readLabApi()
    let prompt: string
    if (problems && tried) prompt = buildLabRepairPrompt(tried, problems, run.request, kit)
    else if (run.kind === "fix" && current)
      prompt = buildLabRepairPrompt(current, [run.request], context.request, kit)
    else if (run.kind === "change" && current) prompt = buildLabChangePrompt(context, current, run.request, kit)
    else prompt = buildLabPrompt(context, run.request, kit)

    for (let repair = 0; ; repair += 1) {
      const reply = await askAgent(prompt)
      const draft: LabDraft | null = parseLabReply(reply)
      const result = draft && compileLab(draft.code)
      if (draft && result?.ok) {
        await client.mutation(api.labs.saveDraft, {
          labId,
          runId,
          draft: { ...draft, compiled: result.compiled, madeAt: Date.now() },
        })
        return
      }
      const found = result && !result.ok ? result.problems : []
      console.warn("A lab didn't compile", { labId, repair, problems: draft ? found : ["The reply had no code"] })
      if (repair >= MAX_COMPILE_REPAIRS) throw new Error("The lab didn't compile")
      if (!(await client.mutation(api.labs.touchRun, { labId, runId, repairs: run.repairs }))) return
      if (draft) prompt = buildLabRepairPrompt(draft, found, run.request, kit)
    }
  } catch (error) {
    console.error("A lab could not be made", { labId, message: error instanceof Error ? error.message : "Unknown error" })
    await client.mutation(api.labs.failRun, { labId, runId, error: failureMessage(error) }).catch(() => undefined)
  }
}

/**
 * Takes a window's report on a draft.
 * @returns The repair turn to run after responding, if the draft needs one.
 */
export async function settleLabCheck(
  labId: Id<"labs">,
  runId: string,
  repairs: number,
  report: LabCheckReport
): Promise<(() => Promise<void>) | undefined> {
  const { repair } = await serverConvexClient().mutation(api.labs.settleCheck, {
    labId,
    runId,
    repairs,
    ok: report.problems.length === 0,
    passed: report.passed,
    maxRepairs: MAX_CHECK_REPAIRS,
  })
  if (report.problems.length) console.warn("A lab failed its try-out", { labId, repairs, problems: report.problems })
  return repair ? () => runLabBuild(labId, runId, report.problems) : undefined
}

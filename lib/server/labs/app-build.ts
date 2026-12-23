/**
 * Has an agent make or change an app lab, as a turn in an ordinary chat.
 *
 * The work goes through `POST /api/chat`, like a message typed by the learner,
 * so they can open the chat to watch, answer or steer, and every provider Blitz
 * can chat with can build. That route keeps the turn going without a reader and
 * updates the Labs page as it goes, so this only waits for it to start.
 */
import { randomUUID } from "node:crypto"
import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { hasChatRun } from "../chat-run-registry.ts"

/** Longest to wait for a chat turn to be saved. Reading a big project's material comes first. */
const START_TIMEOUT_MS = 60_000

/** Where this server answers. Launchers set it; `next dev` on its own uses its port. */
function serverUrl(): string {
  return process.env.BLITZ_SERVER_URL ?? `http://127.0.0.1:${process.env.PORT ?? "3000"}`
}

/**
 * Sends a message with full access to the project's folder.
 * @param chatId The chat to carry on in, or nothing for a new one.
 * @returns The chat, once the turn is saved.
 * @throws When the chat can't take the message, with a reason for the learner.
 */
async function sendWork(projectId: Id<"projects">, message: string, chatId?: Id<"workspaceChats">): Promise<Id<"workspaceChats">> {
  const response = await fetch(`${serverUrl()}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(START_TIMEOUT_MS),
    body: JSON.stringify({
      message,
      clientMessageId: randomUUID(),
      ...(chatId ? { chatId } : { projectId }),
      projectIds: [],
      attachments: [],
      autonomy: "full",
      additionalInstructions: "",
      workingProjectId: projectId,
      planFirst: false,
    }),
  })
  if (!response.ok || !response.body) throw new Error("The chat could not be started.")
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let text = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) throw new Error("The chat ended before it started.")
      text += value
      const lines = text.split("\n")
      text = lines.pop() ?? ""
      for (const line of lines) {
        const event = JSON.parse(line) as { type: string; chatId?: string; message?: string }
        if (event.type === "started" && event.chatId) return event.chatId as Id<"workspaceChats">
        if (event.type === "error") throw new Error(event.message ?? "The chat could not be started.")
      }
    }
  } finally {
    // The turn carries on without anyone reading it.
    await reader.cancel().catch(() => undefined)
  }
}

/**
 * Starts work on a lab and notes the chat doing it.
 * @param options.chatId The chat that made the lab. A new one is started when there is none.
 * @returns The chat, or why it couldn't start.
 */
export async function startLabWork(
  client: ConvexHttpClient,
  options: { labId: Id<"labs">; projectId: Id<"projects">; message: string; chatId?: Id<"workspaceChats"> }
): Promise<{ chatId: Id<"workspaceChats"> } | { error: string }> {
  try {
    const chatId = await sendWork(options.projectId, options.message, options.chatId)
    await client.mutation(api.labApps.setWork, { labId: options.labId, chatId })
    return { chatId }
  } catch (failure) {
    console.error("Work on a lab could not start", failure)
    const error = failure instanceof Error && failure.name === "Error" ? failure.message : "The agent could not be started. Try again."
    await client.mutation(api.labApps.setWork, { labId: options.labId, error }).catch(() => undefined)
    return { error }
  }
}

/** How old a turn is before it is expected to be registered here. */
const REGISTERED_AFTER_MS = 30_000

/** How long to wait before looking again at a turn that isn't registered. */
const LOOK_AGAIN_MS = 2_000

/**
 * Ends work on labs that this server is no longer doing, because it was
 * restarted part way. Without this the lab would say it is being made for ever.
 *
 * An old reply being carried on is saved as running a moment before it is
 * registered, so a turn is only ended when it is still missing on a second look.
 * @param lookAgainMs How long to wait before that second look.
 */
export async function endStrandedLabWork(
  client: Pick<ConvexHttpClient, "query" | "mutation">,
  projectId: Id<"projects">,
  lookAgainMs = LOOK_AGAIN_MS
): Promise<void> {
  const listed = await client.query(api.labs.list, { projectId })
  // Keyed by chat, since several labs can come from one.
  const missing = new Map<Id<"workspaceChats">, Id<"workspaceChatMessages">>()
  for (const { app } of listed?.labs ?? []) {
    if (!app?.chatId || !app.workingMessageId || !app.workingSince) continue
    if (app.workingSince > Date.now() - REGISTERED_AFTER_MS) continue
    if (!hasChatRun(app.chatId, app.workingMessageId)) missing.set(app.chatId, app.workingMessageId)
  }
  if (!missing.size) return
  await new Promise((resolve) => setTimeout(resolve, lookAgainMs))
  for (const [chatId, messageId] of missing) {
    if (hasChatRun(chatId, messageId)) continue
    // Does nothing if the turn has finished in the meantime.
    await client.mutation(api.workspaceChats.fail, {
      chatId,
      messageId,
      error: "Blitz was closed before this finished. Ask it to carry on.",
      reason: "interrupted",
    })
  }
}

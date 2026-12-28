/**
 * Has an agent make or change a lab, as a turn in an ordinary chat.
 *
 * The work goes through `POST /api/chat`, like a message typed by the learner,
 * so they can open the chat to watch, answer or steer, and every provider Blitz
 * can chat with can build. That route keeps the turn going without a reader and
 * updates the Labs page as it goes, so this only waits for it to start.
 */
import { randomUUID } from "node:crypto"
import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Doc, Id } from "../../../convex/_generated/dataModel.js"
import { hasChatRun } from "../chat-run-registry.ts"
import { ensureLabNode } from "./app-node.ts"

/** Longest a page is kept waiting for a chat turn to be saved. It carries on starting after that. */
const START_WAIT_MS = 60_000

/** Labs whose work this server is starting, kept on the global object because routes are bundled apart. */
const STARTING = Symbol.for("blitz.labs-starting")
type WithStarting = typeof globalThis & { [STARTING]?: Set<string> }
const starting = ((globalThis as WithStarting)[STARTING] ??= new Set())

/** Where this server answers. Launchers set it; `next dev` on its own uses its port. */
function serverUrl(): string {
  return process.env.BLITZ_SERVER_URL ?? `http://127.0.0.1:${process.env.PORT ?? "3000"}`
}

/** A chat's reply that work is being done in. */
type Reply = { chatId: Id<"workspaceChats">; messageId: Id<"workspaceChatMessages"> }

/** What the learner attached to a request for a lab, as it is kept on the lab. */
export type LabAttached = NonNullable<Doc<"labs">["attached"]>

/**
 * Sends a message with full access to the project's folder. A new chat runs on the model chosen for labs.
 * The chat is given that access too, so a reply that is steered or continued can still finish the lab.
 * @param chatId The chat to carry on in, or nothing for a new one.
 * @param attached Files and other projects that go with the message.
 * @returns The chat and its reply, once the turn is saved.
 * @throws When the chat can't take the message, with a reason for the learner.
 */
async function sendWork(
  client: ConvexHttpClient,
  projectId: Id<"projects">,
  message: string,
  chatId?: Id<"workspaceChats">,
  attached?: LabAttached
): Promise<Reply> {
  const saved = chatId ? await client.query(api.chatAgents.getSettings, { chatId }) : undefined
  const response = await fetch(`${serverUrl()}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      message,
      clientMessageId: randomUUID(),
      ...(chatId ? { chatId } : { projectId }),
      lab: true,
      projectIds: attached?.projectIds ?? [],
      attachments: (attached?.files ?? []).map((file) => ({ kind: "file", ...file })),
      access: "full",
      ...(saved ? { savedAccess: saved.access } : {}),
      additionalInstructions: "",
      workingProjectId: projectId,
    }),
  })
  if (!response.ok || !response.body) {
    const refusal = (await response.json().catch(() => null)) as { error?: unknown } | null
    throw new Error(typeof refusal?.error === "string" ? refusal.error : "The chat could not be started.")
  }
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
        const event = JSON.parse(line) as { type: string; chatId?: string; messageId?: string; message?: string }
        if (event.type === "started" && event.chatId && event.messageId)
          return { chatId: event.chatId as Id<"workspaceChats">, messageId: event.messageId as Id<"workspaceChatMessages"> }
        if (event.type === "error") throw new Error(event.message ?? "The chat could not be started.")
      }
    }
  } finally {
    // The turn carries on without anyone reading it.
    await reader.cancel().catch(() => undefined)
  }
}

/**
 * Starts work on a lab that has been claimed for it, and notes the reply doing it.
 * @param options.chatId The chat that made the lab. A new one is started when there is none.
 * @param options.attached Files and other projects the request came with.
 * @returns Why it couldn't start, or nothing once it has, or when it is taking so long that the page should stop waiting.
 */
export async function startLabWork(
  client: ConvexHttpClient,
  options: {
    labId: Id<"labs">
    projectId: Id<"projects">
    message: string
    chatId?: Id<"workspaceChats">
    attached?: LabAttached
  }
): Promise<{ error?: string }> {
  /** Starts it, however long that takes, so the lab always ends up with its reply or let go of. */
  async function start(): Promise<{ error?: string }> {
    starting.add(options.labId)
    try {
      // The agent's environment is fixed when its turn starts, so npm has to be there by then.
      await ensureLabNode()
      const reply = await sendWork(client, options.projectId, options.message, options.chatId, options.attached)
      await client.mutation(api.labApps.setWork, { labId: options.labId, reply })
      return {}
    } catch (failure) {
      console.error("Work on a lab could not start", failure)
      // `LabNodeError` keeps the name "Error", so its reason is shown too.
      const error = failure instanceof Error && failure.name === "Error" ? failure.message : "The agent could not be started. Try again."
      await client.mutation(api.labApps.setWork, { labId: options.labId, error }).catch(() => undefined)
      return { error }
    } finally {
      starting.delete(options.labId)
    }
  }
  let timer: NodeJS.Timeout | undefined
  const waited = new Promise<{ error?: string }>((resolve) => (timer = setTimeout(() => resolve({}), START_WAIT_MS)))
  return Promise.race([start(), waited]).finally(() => clearTimeout(timer))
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
  for (const { id, app } of listed?.labs ?? []) {
    if (!app.workingSince ||app.workingSince > Date.now() - REGISTERED_AFTER_MS) continue
    if (app.starting && !starting.has(id))
      await client.mutation(api.labApps.giveUp, {
        labId: id,
        since: app.workingSince,
        error: "Blitz was closed before this started. Try again.",
      })
    if (!app.chatId || !app.workingMessageId) continue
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

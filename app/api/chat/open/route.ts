/**
 * Opens a chat's runtime thread as the learner starts typing or presses Talk,
 * so the reply starts at once instead of waiting for the runtime, the
 * conversation, and the learner's tools to load.
 *
 * The thread is opened with exactly the settings the next turn will use and
 * waits for that turn; it closes itself if nothing takes it. Failures are
 * silent: the turn simply opens its own thread, as it would without this.
 */

import { rmdir } from "node:fs/promises"

import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { defaultChatAccess, effectiveChatAccess } from "@/lib/chat-access"
import { isChatFolderId } from "@/lib/chat-folder"
import { loadSavedAiModelSettings } from "@/lib/server/ai-model-settings"
import { chatCodexThread } from "@/lib/server/chat-agent"
import { chatWorkspaceDirectory } from "@/lib/server/chat-turn/attachments"
import {
  applySpokenModel,
  chatThreadSettings,
  turnAgentSettings,
} from "@/lib/server/chat-turn/settings"
import { serverConvexClient } from "@/lib/server/convex"
import { prepareProjectAgentWorkspace } from "@/lib/server/project-agent"
import { finishClosing } from "@/lib/server/providers/open-threads"
import { openProviderThread } from "@/lib/server/providers/run-text-turn"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import {
  chatReplySelection,
  savedChatReplySelection,
} from "@/lib/server/teach-turn-settings"
import { parseChatAgentSettings } from "@/lib/server/workspace-chat"

/** Uses Node.js because opening a thread starts a local provider process. */
export const runtime = "nodejs"

/**
 * Opens the thread the chat's next turn will use.
 *
 * The body carries the composer's agent settings and whether the turn will be
 * `spoken`, with either `chatId`, for a saved chat, or `folderId`, for a new one.
 *
 * @returns `{ opened }`; a chat whose next turn won't simply resume it, or a
 *   provider that can't open a thread early, reports false.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json({ error: "Open Blitz to start a chat" }, { status: 403 })
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const chatId = body?.chatId
  const newFolderId = body?.folderId
  if (
    !body ||
    (chatId === undefined
      ? !isChatFolderId(newFolderId)
      : typeof chatId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(chatId))
  )
    return Response.json({ error: "Chat is required" }, { status: 400 })
  let sent: ReturnType<typeof parseChatAgentSettings>
  try {
    sent = parseChatAgentSettings(body)
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Chat settings are invalid" },
      { status: 400 }
    )
  }
  try {
    const client = serverConvexClient(() => new Error("Blitz data is unavailable"))
    const target =
      chatId === undefined
        ? null
        : await client.query(api.workspaceChats.openTarget, {
            chatId: chatId as Id<"workspaceChats">,
          })
    const folderId = target?.folderId ?? (chatId === undefined ? newFolderId : undefined)
    if (typeof folderId !== "string") return Response.json({ opened: false })
    const modelSettings = await loadSavedAiModelSettings(client)
    const selection = savedChatReplySelection(chatReplySelection(modelSettings), target)
    if (body.spoken === true) await applySpokenModel(selection)
    const saved =
      target && sent.access === undefined
        ? await client.query(api.chatAgents.getSettings, {
            chatId: chatId as Id<"workspaceChats">,
          })
        : { access: defaultChatAccess(modelSettings), additionalInstructions: "" }
    const { access, additionalInstructions, workingProjectId } = turnAgentSettings(
      sent,
      saved,
      false
    )
    const effective = effectiveChatAccess(selection.providerId, access)
    // A turn in plan mode always opens its own thread.
    if (effective === "plan") return Response.json({ opened: false })
    await finishClosing(folderId)
    const workspaceDirectory = workingProjectId
      ? (await prepareProjectAgentWorkspace(workingProjectId)).projectDirectory
      : await chatWorkspaceDirectory(folderId)
    const opened = await openProviderThread(
      folderId,
      {
        providerId: selection.providerId,
        workspaceDirectory,
        model: selection.model,
        effort: selection.effort,
        ...(target ? { threadId: target.threadId } : {}),
        ...chatThreadSettings({
          providerId: selection.providerId,
          workspaceDirectory,
          access,
          additionalInstructions,
          workingProjectId,
          spoken: body.spoken === true,
        }),
      },
      {
        ...(selection.providerId === "codex"
          ? { codex: { thread: chatCodexThread(effective) } }
          : {}),
        // A new chat that was never sent leaves an empty folder; `rmdir`
        // removes only an empty one, so a folder with files is never touched.
        ...(target || workingProjectId
          ? {}
          : { onUnused: () => rmdir(workspaceDirectory).catch(() => undefined) }),
      }
    )
    return Response.json({ opened })
  } catch (error) {
    console.warn("A chat's agent could not be opened early", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return Response.json({ opened: false })
  }
}

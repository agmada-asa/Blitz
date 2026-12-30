/** Sets up where a chat turn's agent works: its access, its folder, and the files in it. */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import { prepareProjectAgentWorkspace } from "../project-agent.ts"
import { claimOpenThread } from "../providers/open-threads.ts"
import type { WorkspaceChatRequest } from "../workspace-chat.ts"
import {
  chatWorkspaceDirectory,
  stageWorkspaceAttachments,
  type AttachmentOwners,
} from "./attachments.ts"
import type { StartedTurn } from "./functions.ts"
import { chatRulesVersion, turnAgentSettings } from "./settings.ts"
import type { TeachContext } from "./teach.ts"

/** The access a turn runs with and the folder it runs in. */
export type TurnWorkspace = ReturnType<typeof turnAgentSettings> & {
  /** Commands the learner allowed for the rest of the chat. */
  allowedCommands: string[]
  /** Whether the settings changed enough that the saved session can't be used. */
  resetContext: boolean
  /** Which rules an ordinary chat's turn runs with, to record once its reply is saved. */
  rulesVersion: string | undefined
  /** Whether the saved session may have been given other rules. */
  rulesChanged: boolean
  /** Folder key of an ordinary chat, which its open thread is kept under. */
  chatFolderId: string
  /** Folder the agent works in. */
  workspaceDirectory: string
}

/**
 * Saves the access the turn runs with, then puts the chat's files in the
 * folder its agent works in.
 */
export async function prepareTurnWorkspace(
  client: ConvexHttpClient,
  input: WorkspaceChatRequest,
  turn: StartedTurn,
  teach: TeachContext | null,
  owners: AttachmentOwners
): Promise<TurnWorkspace> {
  const saved = await client.query(api.chatAgents.getSettings, {
    chatId: turn.chatId,
  })
  const settings = turnAgentSettings(input, saved, Boolean(teach))
  const { access, additionalInstructions, workingProjectId } = settings
  // A lesson's rules come with its material instead.
  const rulesVersion = teach ? undefined : chatRulesVersion(input.spoken === true)
  const { resetContext, rulesChanged, allowedCommands } = await client.mutation(
    api.chatAgents.configure,
    {
      chatId: turn.chatId,
      access,
      ...(input.savedAccess ? { savedAccess: input.savedAccess } : {}),
      additionalInstructions,
      ...(workingProjectId ? { workingProjectId } : {}),
      ...(rulesVersion ? { rulesVersion } : {}),
    }
  )
  const chatFolderId = turn.workspaceFolderId ?? turn.chatId
  if (!teach) await claimOpenThread(chatFolderId)
  const projectId = teach ? teach.projectId : workingProjectId
  const workspaceDirectory = projectId
    ? (await prepareProjectAgentWorkspace(projectId)).projectDirectory
    : await chatWorkspaceDirectory(chatFolderId)
  await stageWorkspaceAttachments(client, workspaceDirectory, input.attachments, owners)
  const earlier = turn.replayContext.attachments
  await stageWorkspaceAttachments(client, workspaceDirectory, earlier, owners, true)
  return {
    ...settings,
    allowedCommands,
    resetContext,
    rulesVersion,
    rulesChanged,
    chatFolderId,
    workspaceDirectory,
  }
}

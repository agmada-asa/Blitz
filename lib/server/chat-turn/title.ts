/** Names a new workspace chat from its first message, and files it under the project it is about. */

import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import type { AiProviderId } from "../../ai-model-settings.ts"
import { generateChatTitle } from "../chat-title.ts"
import type { PersistedAttachment } from "./functions.ts"

/**
 * Replaces a new chat's first-message title with a short generated one,
 * unless the learner renamed the chat meanwhile. Any failure keeps the
 * first title.
 *
 * A chat started in no project is also filed. What the message attaches or
 * mentions decides when it all comes from one project; when nothing does, the
 * model that writes the title picks a project or none. A chat the learner has
 * put in a project meanwhile stays there, and any failure leaves it in none.
 *
 * @param initialTitle - The title the chat was saved with.
 * @param message - The learner's first message.
 * @param attachments - Everything sent with it.
 * @param filed - Whether the chat was started in a project, or works in one, which files it there.
 */
export async function nameChat(
  client: ConvexHttpClient,
  chat: {
    chatId: Id<"workspaceChats">
    providerId: AiProviderId
    providerInstanceId?: string
  },
  initialTitle: string,
  message: string,
  attachments: readonly Pick<PersistedAttachment, "label" | "projectId">[],
  filed: boolean
): Promise<void> {
  const { chatId } = chat
  /** Files the chat, which the database refuses once it is in a project. */
  const file = (projectId: Id<"projects">): Promise<unknown> =>
    client
      .mutation(api.workspaceChats.assignProject, { chatId, projectId, isAutoFiled: true })
      .catch((error: unknown) =>
        console.warn("A new chat could not be filed under its project", error)
      )
  try {
    const attached = new Set(attachments.flatMap(({ projectId }) => projectId ?? []))
    const [only] = attached
    if (!filed && only && attached.size === 1) await file(only)
    // Material from two projects says that the chat isn't about one of them.
    const projects =
      filed || attached.size
        ? []
        : await client.query(api.chatContext.filingProjects, {}).catch(() => [])
    const { title, projectId } = await generateChatTitle({
      message,
      contextLabels: attachments.map(({ label }) => label),
      projects: projects ?? [],
      providerId: chat.providerId,
      providerInstanceId: chat.providerInstanceId,
      fallbackTitle: initialTitle,
    })
    if (projectId) await file(projectId)
    if (title && title !== initialTitle) {
      await client.mutation(api.workspaceChats.setGeneratedTitle, {
        chatId,
        title,
        expectedCurrentTitle: initialTitle,
      })
    }
  } catch {
    // Chat retains initialTitle on any unexpected generation or update failure.
  }
}

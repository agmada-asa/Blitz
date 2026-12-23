/**
 * Deletes labs, and stops them when their project goes.
 *
 * Deleting a lab ends everything Blitz is doing with it: the reply an agent is
 * working on it in, the lab itself if it is running, its folder with the
 * learner's work, and its row. The chat that made it is kept.
 */
import { rm } from "node:fs/promises"
import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { pauseAndAwaitChatRun } from "../chat-run-registry.ts"
import { labFolderPath } from "./app-folders.ts"
import { withLabStopped } from "./app-server.ts"

/** Longest to wait for an agent to stop working on a lab. */
const STOP_WORK_MS = 15_000

/** Longest one stopped reply is given to finish up before the lab is looked at again. */
const PAUSE_MS = 5_000

/** How often to look again at a lab that is still being worked on. */
const LOOK_AGAIN_MS = 300

/** What the routes use to talk to Convex. */
type Client = Pick<ConvexHttpClient, "query" | "mutation">

/**
 * Takes a lab for deleting, stopping the reply that is working on it. An agent
 * left running would write the lab's folder again after it had gone.
 * @returns `busy` when the work couldn't be stopped in time, and `gone` when the lab was already deleted.
 */
async function claimFromAgent(client: Client, labId: Id<"labs">, waitMs: number): Promise<"claimed" | "busy" | "gone"> {
  const until = Date.now() + waitMs
  for (;;) {
    const claimed = await client.mutation(api.labApps.claim, { labId })
    if (claimed !== "busy") return claimed
    const state = (await client.query(api.labApps.get, { labId }))?.state
    // Work that is still being started has no reply to stop yet, so it is waited for.
    if (state?.chatId && state.workingMessageId) await pauseAndAwaitChatRun(state.chatId, state.workingMessageId, PAUSE_MS)
    if (Date.now() >= until) return "busy"
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))
  }
}

/**
 * Deletes a lab, its folder and the learner's work in it.
 * @param waitMs Longest to wait for an agent working on it to stop.
 * @returns `busy` when an agent couldn't be stopped, with nothing deleted.
 * @throws When the folder can't be deleted. The lab is let go of, so it can be tried again.
 */
export async function removeLab(client: Client, labId: Id<"labs">, waitMs = STOP_WORK_MS): Promise<"removed" | "busy"> {
  const lab = await client.query(api.labApps.get, { labId })
  if (!lab) return "removed"
  const claimed = await claimFromAgent(client, labId, waitMs)
  if (claimed !== "claimed") return claimed === "gone" ? "removed" : "busy"
  try {
    const folder = await labFolderPath(lab.projectId, lab.folder)
    await withLabStopped(labId, () => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }))
    await client.mutation(api.labs.remove, { labId })
    return "removed"
  } catch (error) {
    await client.mutation(api.labApps.setWork, { labId }).catch(() => undefined)
    throw error
  }
}

/** Stops every lab of a project that is running, for when the project is deleted. Their folders stay. */
export async function stopProjectLabs(client: Client, projectId: Id<"projects">): Promise<void> {
  const labs = await client.query(api.labApps.known, { projectId })
  await Promise.all(labs.map(({ labId }) => withLabStopped(labId, async () => undefined)))
}

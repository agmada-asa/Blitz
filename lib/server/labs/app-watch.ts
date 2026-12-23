/**
 * Follows an agent that may build labs, for as long as its turn runs.
 *
 * It keeps the Labs page in step with the project's folder, and before the turn
 * ends it opens each lab the agent made or changed. An agent can say a lab is
 * finished without having run it, so one that doesn't open goes back to the
 * agent (`labRetryMessage`) rather than to the learner.
 */
import type { ConvexHttpClient } from "convex/browser"

import { api } from "../../../convex/_generated/api.js"
import type { Id } from "../../../convex/_generated/dataModel.js"
import { LAB_NOT_OPENING, type FailedLab } from "../../labs/app.ts"
import { copyLab } from "./app-copy.ts"
import { findLabFolders, fingerprint, labFolderPath, syncLabApps } from "./app-folders.ts"
import { ensureLabNode } from "./app-node.ts"
import { LabStartError, startLabProcess } from "./app-process.ts"
import { isUntrustedLab } from "./app-shared.ts"

/** How often the Labs page is brought up to date while the agent works. */
const LAB_SYNC_MS = 15_000

/** A lab that doesn't open, with its row on the Labs page. */
export type FailingLab = FailedLab & { labId: Id<"labs"> }

/**
 * Starts a copy of a lab as opening it would, and stops it once it answers.
 * The learner may have the lab itself open, and two copies can't share its files.
 * @returns Why it didn't start and the end of its output, or null when it did.
 */
export async function tryLab(
  folder: string,
  start: string,
  signal: AbortSignal
): Promise<{ error: string; log: string } | null> {
  const copy = await copyLab(folder)
  try {
    signal.throwIfAborted()
    const lab = await startLabProcess(copy.folder, start)
    // Stopping it settles `ready`, so a stopped turn doesn't wait for a lab that never answers.
    signal.addEventListener("abort", lab.stop, { once: true })
    try {
      await lab.ready
      return null
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof LabStartError)) throw error
      return { error: error.message, log: lab.log().replaceAll(copy.folder, folder) }
    } finally {
      signal.removeEventListener("abort", lab.stop)
      lab.stop()
      await lab.ended
    }
  } finally {
    await copy.remove()
  }
}

/** Sums up the code of every lab in a project, by folder. */
async function labCodes(projectId: Id<"projects">): Promise<Map<string, string>> {
  const codes = new Map<string, string>()
  for (const { folder, manifest } of (await findLabFolders(projectId)) ?? [])
    codes.set(folder, await fingerprint(await labFolderPath(projectId, folder), manifest))
  return codes
}

/**
 * Starts following an agent's turn. Failures are logged and never stop the
 * turn: the Labs page also reads the folder when it is opened.
 * @param reply The reply the agent is working in.
 */
export function watchLabs(
  client: Pick<ConvexHttpClient, "query" | "mutation">,
  projectId: Id<"projects">,
  reply: { chatId: Id<"workspaceChats">; messageId: Id<"workspaceChatMessages"> }
) {
  const agent = { chatId: reply.chatId, since: Date.now() }
  let last: Promise<void> = Promise.resolve()
  /** Reads the folder once any earlier read is done. */
  const sync = (finished: boolean): Promise<void> => {
    last = last
      .then(() => syncLabApps(client, projectId, { agent, finished }))
      .catch((error: unknown) => console.warn("A project's labs could not be read", error))
    return last
  }
  const timer = setInterval(() => void sync(false), LAB_SYNC_MS)
  let finishing: Promise<void> | undefined
  /** Each lab's code when the turn began, then as it was last seen to open. Null when it couldn't be read. */
  const opened = labCodes(projectId).catch((error: unknown) => {
    console.warn("A project's labs could not be read", error)
    return null
  })
  /** Folders that have been tried at least once. */
  const tried = new Set<string>()

  /** Tries the labs this turn has made or changed since they were last seen to open. */
  async function findFailing(signal: AbortSignal): Promise<FailingLab[]> {
    const codes = await opened
    if (!codes) return []
    // A new lab needs its row before it can be told apart from another chat's.
    await sync(false)
    const known = await client.query(api.labApps.known, { projectId })
    const failing: FailingLab[] = []
    for (const { folder, manifest } of (await findLabFolders(projectId)) ?? []) {
      const lab = known.find((row) => row.folder === folder)
      if (!lab || (lab.workingIn && lab.workingIn !== reply.chatId)) continue
      const path = await labFolderPath(projectId, folder)
      // One that came in a file runs only once the learner has agreed to it.
      if (await isUntrustedLab(path)) continue
      const code = await fingerprint(path, manifest)
      // Fixing a lab can change only its installed packages, which don't count as its code.
      const askedFor = lab.askedIn === reply.messageId && !tried.has(folder)
      if (codes.get(folder) === code && !askedFor) continue
      tried.add(folder)
      try {
        await ensureLabNode()
        const failure = await tryLab(path, manifest.start, signal)
        if (failure) {
          codes.delete(folder)
          failing.push({ labId: lab.labId, folder, title: manifest.title, ...failure })
        } else codes.set(folder, code)
      } catch (error) {
        signal.throwIfAborted()
        // One that can't be tried, such as when a file in it can't be copied, says nothing about the others.
        console.warn("A lab could not be tried", error)
      }
    }
    return failing
  }

  return {
    /** Finds the folder of a lab this reply was asked to make from the Labs page that isn't there yet. */
    async unmade(): Promise<string | undefined> {
      try {
        const known = await client.query(api.labApps.known, { projectId })
        const asked = known.find((lab) => lab.askedIn === reply.messageId && !lab.ready)
        const made = asked && (await findLabFolders(projectId))?.some(({ folder }) => folder === asked.folder)
        return made ? undefined : asked?.folder
      } catch (error) {
        console.warn("A project's labs could not be read", error)
        return undefined
      }
    },
    /**
     * Opens each lab the agent has made or changed, and returns those that don't
     * open. Called again, it tries those and any changed since.
     * @throws Only when the turn is stopped. A check that can't be done finds nothing wrong.
     */
    async failing(signal: AbortSignal): Promise<FailingLab[]> {
      try {
        return await findFailing(signal)
      } catch (error) {
        signal.throwIfAborted()
        console.warn("A lab could not be tried", error)
        return []
      }
    },
    /**
     * Stops watching and has pages with a changed lab open start the new one. Calling it again does nothing.
     * @param failing Labs that still don't open, which the Labs page then says.
     */
    finish(failing: readonly FailingLab[] = []): Promise<void> {
      clearInterval(timer)
      return (finishing ??= sync(true).then(async () => {
        for (const { labId } of failing)
          await client
            .mutation(api.labApps.setWork, { labId, error: LAB_NOT_OPENING })
            .catch((failure: unknown) => console.warn("A lab's error could not be saved", failure))
      }))
    },
  }
}

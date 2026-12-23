/**
 * Runs the lab apps that are open.
 *
 * Opening a lab starts its app and a gateway to it; opening it again, on
 * another page or device, joins the one running. An app nobody has used for a
 * while is stopped, and the page starts it again when the learner comes back:
 * a lab keeps its work in its folder, so nothing is lost.
 */
import { createHash, randomBytes } from "node:crypto"

import { openLabGateway, type LabGateway } from "./app-gateway.ts"
import { ensureLabNode, LabNodeError } from "./app-node.ts"
import { LabInstallError, prepareSharedLab } from "./app-shared.ts"
import { LAB_HOST, LabStartError, startLabProcess, type LabProcess } from "./app-process.ts"

/** How long a lab runs with no page using it. */
const IDLE_MS = 20 * 60 * 1000

/** Most labs running at once; the one used longest ago makes room. */
const MAX_RUNNING = 4

/** First of the ports labs are shown on. */
const FIRST_PORT = 43_000
/** How many ports labs are spread over. */
const PORT_COUNT = 1_000

/** One lab that is open or opening. `stopped` is set when Blitz stopped it, rather than it ending by itself. */
type Running = {
  app: LabProcess
  key: string
  usedAt: number
  stopped?: boolean
  gateway?: LabGateway
  opened: Promise<LabDoor>
}

/** Where a page finds an open lab, and the key that lets it in. */
export type LabDoor = { port: number; key: string }

/** What a failed start tells the learner, with the end of the lab's output. */
export type LabStartFailure = { error: string; log: string }

/** Longest to wait for a stopped lab to end. Its runner kills it well before this. */
const STOP_TIMEOUT_MS = 10_000

/**
 * The labs running, the last start or stop asked for of each, which the next
 * one waits for, what stops the starts that are still waiting or installing,
 * and the shared labs whose packages are being installed, with whether one was
 * asked to stop meanwhile because it had changed.
 */
type Registry = {
  labs: Map<string, Running>
  turns: Map<string, Promise<unknown>>
  starts: Map<string, Set<AbortController>>
  installing: Map<string, boolean>
  sweep: NodeJS.Timeout
}

/** Everything running, kept on the global object because routes are bundled apart and dev reloads modules. */
const REGISTRY = Symbol.for("blitz.lab-apps")
type WithRegistry = typeof globalThis & { [REGISTRY]?: Registry }

/** Returns what is running, starting the sweep for idle labs the first time. */
function registry(): Registry {
  const target = globalThis as WithRegistry
  if (!target[REGISTRY]) {
    const sweep = setInterval(() => {
      for (const [labId, lab] of running()) if (lab.usedAt < Date.now() - IDLE_MS) void stopLabApp(labId)
    }, 60_000)
    sweep.unref()
    target[REGISTRY] = { labs: new Map(), turns: new Map(), starts: new Map(), installing: new Map(), sweep }
  }
  return target[REGISTRY]
}

/** Returns the labs running. */
const running = (): Map<string, Running> => registry().labs

/**
 * Does something to a lab once whatever was asked of it before is done, so two
 * copies of it never run on the same files.
 */
function inTurn<Result>(labId: string, work: () => Promise<Result>): Promise<Result> {
  const { turns } = registry()
  const result = (turns.get(labId) ?? Promise.resolve()).then(work)
  const over = result.then(
    () => undefined,
    () => undefined
  )
  turns.set(labId, over)
  void over.then(() => {
    if (turns.get(labId) === over) turns.delete(labId)
  })
  return result
}

/** Picks the port a lab is shown on, the same one each time. */
export function labPort(labId: string): number {
  return FIRST_PORT + (createHash("sha256").update(labId).digest().readUInt32BE(0) % PORT_COUNT)
}

/** Closes a lab's door and stops it, and waits for it to have ended. Only for use in the lab's turn. */
async function close(labId: string): Promise<void> {
  const lab = running().get(labId)
  if (!lab) return
  running().delete(labId)
  lab.stopped = true
  lab.gateway?.close()
  lab.app.stop()
  let timer: NodeJS.Timeout | undefined
  await Promise.race([lab.app.ended, new Promise((resolve) => (timer = setTimeout(resolve, STOP_TIMEOUT_MS)))])
  clearTimeout(timer)
}

/** Gives up installing a shared lab's packages, which could otherwise hold up its turn for minutes. */
function stopInstalling(labId: string): void {
  for (const start of registry().starts.get(labId) ?? []) start.abort()
}

/**
 * Stops a lab. Resolves once it has ended, at once when it isn't running. One
 * whose packages are being installed isn't running yet, and waiting for that
 * could take minutes, so it is only noted that they need installing again.
 */
export function stopLabApp(labId: string): Promise<void> {
  const { installing } = registry()
  if (installing.has(labId)) {
    installing.set(labId, true)
    return Promise.resolve()
  }
  return inTurn(labId, () => close(labId))
}

/** Stops a lab that is going, installing included, and does something with its folder before anyone can open it again. */
export function withLabStopped<Result>(labId: string, work: () => Promise<Result>): Promise<Result> {
  stopInstalling(labId)
  return inTurn(labId, async () => {
    await close(labId)
    return work()
  })
}

/** Reads a lab's start command from its folder, or nothing when it has none to read. */
type ReadStart = () => Promise<string | undefined>

/** Gets a shared lab ready to start, over again for as long as it is changed meanwhile. */
async function prepare(labId: string, folder: string, signal: AbortSignal): Promise<void> {
  const { installing } = registry()
  try {
    let changed = false
    do {
      installing.set(labId, false)
      await prepareSharedLab(folder, signal, changed)
      changed = installing.get(labId) === true
    } while (changed)
  } finally {
    installing.delete(labId)
  }
}

/** Joins a lab that is running or starts it, making room if need be. Nothing when it has gone. */
function joinOrStart(labId: string, folder: string, readStart: ReadStart): Promise<Running | undefined> {
  const { starts } = registry()
  const start = new AbortController()
  const waiting = starts.get(labId) ?? new Set()
  starts.set(labId, waiting.add(start))
  /** Forgets this start once it is over. */
  const over = () => {
    waiting.delete(start)
    if (!waiting.size && starts.get(labId) === waiting) starts.delete(labId)
  }
  const { signal } = start
  return inTurn(labId, async () => {
    const already = running().get(labId)
    if (already) return already
    if (!(await readStart())) return undefined
    // Here, where every way of opening a lab passes, so one that hasn't been agreed to can't start.
    await prepare(labId, folder, signal)
    // Read now rather than when it was asked for, since a change to it may be what the lab was stopped for.
    const command = await readStart()
    if (!command) return undefined
    const oldest = [...running()].sort(([, a], [, b]) => a.usedAt - b.usedAt)
    if (oldest.length >= MAX_RUNNING) void stopLabApp(oldest[0][0])
    const lab = begin(labId, await startLabProcess(folder, command))
    running().set(labId, lab)
    return lab
  }).finally(over)
}

/**
 * Opens a lab, starting it when it isn't running.
 * @param folder The lab's folder, absolute.
 * @param readStart Reads its start command.
 * @returns Where to find it, or why it didn't start.
 */
export async function openLabApp(labId: string, folder: string, readStart: ReadStart): Promise<LabDoor | LabStartFailure> {
  try {
    // A lab made on another computer, or before Blitz moved to a newer Node.js, can be the first to need it.
    await ensureLabNode()
  } catch (error) {
    return { error: error instanceof LabNodeError ? error.message : "Blitz couldn't open it.", log: "" }
  }
  for (let again = false; ; again = true) {
    let lab: Running | undefined
    try {
      lab = await joinOrStart(labId, folder, readStart)
    } catch (error) {
      if (!(error instanceof LabStartError)) throw error
      return { error: error.message, log: error instanceof LabInstallError ? error.log : "" }
    }
    if (!lab) return { error: "Its folder is missing or has no lab.json.", log: "" }
    lab.usedAt = Date.now()
    try {
      return await lab.opened
    } catch (error) {
      // Blitz stopped it while it was starting, as when its code has just changed.
      if (running().get(labId) !== lab && lab.stopped && !again) continue
      if (running().get(labId) === lab) await stopLabApp(labId)
      if (!(error instanceof LabStartError)) console.error("A lab could not be opened", error)
      return {
        error: error instanceof LabStartError ? error.message : "Blitz couldn't open it.",
        log: lab.app.log(),
      }
    }
  }
}

/** Waits for an app to answer and opens the gateway to it. */
function begin(labId: string, app: LabProcess): Running {
  const key = randomBytes(24).toString("hex")
  const lab: Running = { app, key, usedAt: Date.now(), opened: Promise.resolve({ port: 0, key }) }
  lab.opened = app.ready.then(async () => {
    lab.gateway = await openLabGateway({
      appPort: app.port,
      key,
      // A phone can reach a lab only where it can reach Blitz.
      host: process.env.BLITZ_LAN_ADDRESS ? "0.0.0.0" : LAB_HOST,
      firstPort: labPort(labId),
      onUse: () => {
        lab.usedAt = Date.now()
      },
    })
    if (lab.stopped) {
      lab.gateway.close()
      throw new LabStartError("It was stopped while it was starting.")
    }
    return { port: lab.gateway.port, key }
  })
  // Whoever asked for it hears about a failure; one stopped before that has nobody left to tell.
  lab.opened.catch(() => undefined)
  // An app that crashes is started again by the next page that asks for it.
  void app.ended.then(() => {
    if (running().get(labId) !== lab) return
    running().delete(labId)
    lab.gateway?.close()
  })
  return lab
}

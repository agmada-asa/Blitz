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
import { LAB_HOST, LabStartError, startLabProcess, type LabProcess } from "./app-process.ts"

/** How long a lab runs with no page using it. */
const IDLE_MS = 20 * 60 * 1000

/** Most labs running at once; the one used longest ago makes room. */
const MAX_RUNNING = 4

/** First of the ports labs are shown on. */
const FIRST_PORT = 43_000
/** How many ports labs are spread over. */
const PORT_COUNT = 1_000

/** One lab that is open or opening. */
type Running = { app: LabProcess; key: string; usedAt: number; gateway?: LabGateway; opened: Promise<LabDoor> }

/** Where a page finds an open lab, and the key that lets it in. */
export type LabDoor = { port: number; key: string }

/** What a failed start tells the learner, with the end of the lab's output. */
export type LabStartFailure = { error: string; log: string }

/** Everything running, kept on the global object because routes are bundled apart and dev reloads modules. */
const REGISTRY = Symbol.for("blitz.lab-apps")
type WithRegistry = typeof globalThis & { [REGISTRY]?: { labs: Map<string, Running>; sweep: NodeJS.Timeout } }

/** Returns the labs running, starting the sweep for idle ones with the first. */
function running(): Map<string, Running> {
  const target = globalThis as WithRegistry
  if (!target[REGISTRY]) {
    const sweep = setInterval(() => {
      for (const [labId, lab] of running()) if (lab.usedAt < Date.now() - IDLE_MS) stopLabApp(labId)
    }, 60_000)
    sweep.unref()
    target[REGISTRY] = { labs: new Map(), sweep }
  }
  return target[REGISTRY].labs
}

/** Picks the port a lab is shown on, the same one each time. */
export function labPort(labId: string): number {
  return FIRST_PORT + (createHash("sha256").update(labId).digest().readUInt32BE(0) % PORT_COUNT)
}

/** Stops a lab. Nothing happens when it isn't running. */
export function stopLabApp(labId: string): void {
  const lab = running().get(labId)
  if (!lab) return
  running().delete(labId)
  lab.gateway?.close()
  lab.app.stop()
}

/**
 * Opens a lab, starting it when it isn't running.
 * @param folder The lab's folder, absolute.
 * @param start Its start command.
 * @returns Where to find it, or why it didn't start.
 */
export async function openLabApp(labId: string, folder: string, start: string): Promise<LabDoor | LabStartFailure> {
  let lab = running().get(labId)
  if (!lab) {
    const oldest = [...running()].sort(([, a], [, b]) => a.usedAt - b.usedAt)
    if (oldest.length >= MAX_RUNNING) stopLabApp(oldest[0][0])
    const app = await startLabProcess(folder, start)
    // Another page may have started it meanwhile.
    const other = running().get(labId)
    if (other) {
      app.stop()
      lab = other
    } else {
      lab = begin(labId, app)
      running().set(labId, lab)
    }
  }
  lab.usedAt = Date.now()
  try {
    return await lab.opened
  } catch (error) {
    if (running().get(labId) === lab) stopLabApp(labId)
    if (!(error instanceof LabStartError)) console.error("A lab could not be opened", error)
    return {
      error: error instanceof LabStartError ? error.message : "Blitz couldn't open it.",
      log: lab.app.log(),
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
    if (running().get(labId) !== lab) lab.gateway.close()
    return { port: lab.gateway.port, key }
  })
  // An app that crashes is started again by the next page that asks for it.
  void app.ended.then(() => {
    if (running().get(labId) === lab) stopLabApp(labId)
  })
  return lab
}

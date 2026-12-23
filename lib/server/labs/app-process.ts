/**
 * Starts one lab app and waits until it answers.
 *
 * Used by Blitz when a lab is opened (`app-server.ts`) and by the check an
 * agent runs while building one (`scripts/check-lab.ts`), so both see the same
 * environment. It imports only what that script can load too.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { get } from "node:http"
import { createServer } from "node:net"
import { delimiter, dirname, join } from "node:path"

import { withLabNode } from "./app-node.ts"

/** The address a lab listens on: this computer only. */
export const LAB_HOST = "127.0.0.1"

/** How long a lab has to answer after it is started. */
const START_TIMEOUT_MS = 90_000

/** Most characters kept of what a lab prints. */
const LOG_CHARACTERS = 20_000

/** A lab that is running, or trying to. */
export type LabProcess = {
  port: number
  /** Settles when the lab answers; rejects with a `LabStartError` when it can't. */
  ready: Promise<void>
  /** Settles when the lab and what it started have ended. */
  ended: Promise<void>
  /** The end of what the lab has printed. */
  log: () => string
  stop: () => void
}

/** A lab that didn't start, with a reason for the learner. */
export class LabStartError extends Error {}

/** Settings that belong to Blitz or could change how a lab's own tools run. */
const OWN_SETTING = /^(BLITZ_|CONVEX_|NEXT_|__NEXT|NODE_ENV$|NODE_OPTIONS$|PORT$|HOST$|HOSTNAME$|TURBOPACK$)/i

/**
 * Names of secrets: a whole word such as `KEY` or `PASS` between underscores,
 * or a longer one at the end. `PWD` counts only after another word, because by
 * itself it is the current folder.
 */
const SECRET_NAME =
  /(^|_)(KEYS?|TOKENS?|SECRETS?|PASS|PASSWD|PASSWORDS?|PASSPHRASE|PW|PAT|AUTH|CREDENTIALS?|CREDS|COOKIES?|DSN)(_|$)|_PWD(_|$)|(APIKEY|TOKEN|SECRET|PASSWORD)$/i

/** An address with a password in it, as databases are often given. */
const SECRET_ADDRESS = /^[a-z][a-z0-9+.-]*:\/\/[^/\s@]*:[^/\s@]+@/i

/** Builds a lab's environment: the learner's own, without Blitz's settings or anything that looks like a secret. */
export function labEnvironment(port: number, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const kept = Object.entries(base).filter(
    ([name, value]) => !OWN_SETTING.test(name) && !SECRET_NAME.test(name) && !SECRET_ADDRESS.test(value ?? "")
  )
  return {
    ...Object.fromEntries(kept),
    // The Node that runs Blitz is always there, even when the login shell's PATH isn't.
    PATH: [withLabNode(base).PATH, dirname(process.execPath)].filter(Boolean).join(delimiter),
    PORT: String(port),
    HOST: LAB_HOST,
    HOSTNAME: LAB_HOST,
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
  }
}

/** Finds a port nothing is using. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, LAB_HOST, () => {
      const address = server.address()
      server.close(() =>
        address && typeof address === "object" ? resolve(address.port) : reject(new Error("No free port"))
      )
    })
  })
}

/** Returns the status a lab's page answers with, or nothing when it doesn't answer. */
export function pageStatus(port: number, host = LAB_HOST): Promise<number | undefined> {
  return new Promise((resolve) => {
    const request = get({ host, port, path: "/", timeout: 5_000 }, (response) => {
      response.resume()
      resolve(response.statusCode)
    })
    request.on("error", () => resolve(undefined))
    request.on("timeout", () => {
      request.destroy()
      resolve(undefined)
    })
  })
}

/** Waits a moment. */
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Runs a shell command in a lab's folder. Closing its input stops it and
 * everything it started, which also happens when this process goes.
 * @param env The command's environment.
 * @param runner Path of `scripts/run-lab.mjs`, which does the stopping.
 */
export function spawnLabCommand(
  folder: string,
  command: string,
  env: NodeJS.ProcessEnv,
  runner = join(process.cwd(), "scripts", "run-lab.mjs")
): ChildProcessWithoutNullStreams {
  const child = spawn(process.execPath, [runner, command], {
    cwd: folder,
    // Inside the Mac app, Blitz's own Node is Electron, which needs this to run a script.
    env: { ...env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  })
  // It may have gone before its input is closed.
  child.stdin.on("error", () => undefined)
  return child
}

/**
 * Starts a lab.
 * @param folder The lab's folder, absolute.
 * @param start Its start command.
 * @param runner Path of `scripts/run-lab.mjs`.
 */
export async function startLabProcess(
  folder: string,
  start: string,
  runner?: string
): Promise<LabProcess> {
  const port = await freePort()
  const child = spawnLabCommand(folder, start, labEnvironment(port), runner)
  let output = ""
  let over = false
  /** Keeps the end of what the lab prints. */
  const keep = (chunk: Buffer) => {
    output = (output + chunk.toString("utf8")).slice(-LOG_CHARACTERS)
  }
  child.stdout.on("data", keep)
  child.stderr.on("data", keep)
  const ended = new Promise<void>((resolve) => {
    const end = () => {
      over = true
      resolve()
    }
    child.once("error", (error) => {
      output += error.message
      end()
    })
    child.once("exit", end)
  })

  /** Asks for the page until it answers. */
  async function answer(): Promise<void> {
    const deadline = Date.now() + START_TIMEOUT_MS
    let status: number | undefined
    while (Date.now() < deadline) {
      if (over) throw new LabStartError("It stopped as soon as it started.")
      status = await pageStatus(port)
      if (status !== undefined && status < 500) return
      await pause(250)
    }
    throw new LabStartError(
      status ? `Its page answers with an error (${status}).` : "It started but never answered on the port Blitz gave it."
    )
  }
  const ready = answer()
  // A caller may stop the lab without waiting for it.
  ready.catch(() => undefined)
  return { port, ready, ended, log: () => output, stop: () => child.stdin.end() }
}

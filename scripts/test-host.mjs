/**
 * Runs an isolated Blitz for testing a worktree (`npm run test:host -- <command>`).
 *
 * `start` gives the worktree its own dependencies, database, ports and file
 * folders, fills the database with a made-up module, and leaves everything
 * running in the background. Running it again reuses the host. `shot` photographs
 * pages at Mac and phone size. Nothing here reads or changes a learner's Blitz;
 * see `docs/test-host.md`.
 *
 * `start` launches this file again as `supervise`, which owns the services and
 * stops them when the host has gone unused, or its worktree is deleted.
 */

import { spawn } from "node:child_process"
import { closeSync, existsSync, openSync, readFileSync, statSync } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { ServiceManager } from "../electron/service-manager.mjs"
import { tailLog } from "./dev-console.mjs"
import { mainCheckout } from "./main-checkout.mjs"
import { processStartTime } from "./process-groups.mjs"
import {
  assertSafeCheckout,
  claimPorts,
  DIST_DIR,
  ensureDependencies,
  forgetDeletedCheckouts,
  hostEnvironment,
  hostPaths,
  testHostsHome,
} from "./test-host/checkout.mjs"
import { seedSampleModule } from "./test-host/sample-module.mjs"

const USAGE = `Usage: npm run test:host -- <command>

  start [--production] [--lan] [--hours 3]   Start this worktree's host, or reuse it
  shot <page…> --out <folder> [--prefix before] [--size mac|phone] [--theme light]
                                             Save screenshots, at both sizes by default
  status                                     Show this worktree's host and its pages
  stop                                       Stop it and keep its data
  reset                                      Stop it and delete its test data
  list                                       Show every running test host`

/** How long starting may take, including a first \`npm ci\` and production build. */
const START_TIMEOUT_MS = 15 * 60_000

/** How often the supervisor checks whether it should stop. */
const LEASE_CHECK_MS = 30_000

/** Printed by the Convex CLI once this checkout's functions are in the database. */
const FUNCTIONS_READY = /Convex functions ready/

/** How the Convex CLI starts a line about an error, after any colour codes. */
const PUSH_FAILED = /^(?:\x1b\[[\d;]*m)*✖/m

const checkout = resolve(fileURLToPath(new URL("..", import.meta.url)))
const paths = hostPaths(checkout)
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    production: { type: "boolean", default: false },
    lan: { type: "boolean", default: false },
    hours: { type: "string", default: "3" },
    out: { type: "string" },
    prefix: { type: "string" },
    size: { type: "string" },
    theme: { type: "string", default: "dark" },
  },
})
const [command, ...targets] = positionals

try {
  if (command === "start") await start()
  else if (command === "supervise") await supervise()
  else if (command === "shot") await shoot()
  else if (command === "status") await status()
  else if (command === "stop") console.log((await stop()) ? "Stopped. Its data is kept for next time." : "Not running.")
  else if (command === "reset") await reset()
  else if (command === "list") await list()
  else {
    console.log(USAGE)
    process.exitCode = command ? 1 : 0
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}

/** Reads a JSON file, or nothing when it is missing or half written. */
async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"))
  } catch {
    return undefined
  }
}

/** Writes a JSON file in one step, so a reader never sees half of it. */
async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, JSON.stringify(value, null, 2))
  await rename(`${path}.tmp`, path)
}

/** Returns whether the supervisor recorded in a host's state is still the same live process. */
function isAlive(state) {
  return Boolean(state?.pid && state.startedAt && processStartTime(state.pid) === state.startedAt)
}

/** Reads the state of a host that is running, or nothing. */
async function runningState(path = paths.state) {
  const state = await readJson(path)
  return isAlive(state) ? state : undefined
}

/** Keeps the host running for another `--hours` from now. */
async function renewLease() {
  const hours = Number(options.hours)
  if (!(hours > 0 && hours <= 24)) throw new Error("--hours must be more than 0 and at most 24.")
  await writeJson(paths.lease, { until: Date.now() + hours * 60 * 60_000 })
}

/** Starts the host in the background and waits until its pages work, or reuses a running one. */
async function start() {
  if (process.platform === "win32") throw new Error("The test host runs on macOS and Linux only.")
  assertSafeCheckout(checkout, mainCheckout(checkout))
  await forgetDeletedCheckouts((root) => isAlive(readStateSync(root)))
  const running = await runningState()
  if (running?.ready) {
    if (running.production !== options.production || running.lan !== options.lan)
      throw new Error("The host is already running with other options. Stop it first: npm run test:host -- stop")
    await renewLease()
    console.log("Already running, so it was reused.\n")
    return printHost(running)
  }
  if (running) throw new Error(`The host is still starting. Its log is ${paths.log}`)

  // The installed release usually has the newest packages, then the main checkout.
  const release = join(process.env.BLITZ_HOME?.trim() || join(homedir(), ".blitz"), "current")
  await ensureDependencies(checkout, [release, mainCheckout(checkout)], console.log)
  await renewLease()
  console.log(options.production ? "Building and starting the test host…" : "Starting the test host…")
  await rm(paths.state, { force: true })
  await mkdir(paths.root, { recursive: true })
  // Emptied, then opened for appending: services left by a killed host may still
  // hold the file, and would otherwise keep writing at their old position in it.
  await writeFile(paths.log, "")
  const log = openSync(paths.log, "a")
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(import.meta.url),
      "supervise",
      ...(options.production ? ["--production"] : []),
      ...(options.lan ? ["--lan"] : []),
    ],
    { cwd: checkout, detached: true, stdio: ["ignore", log, log] }
  )
  closeSync(log)
  child.unref()
  let exited = false
  child.once("exit", () => {
    exited = true
  })

  const deadline = Date.now() + START_TIMEOUT_MS
  while (!exited && Date.now() < deadline) {
    const state = await runningState()
    if (state?.ready) return printHost(state)
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 300))
  }
  if (!exited) child.kill("SIGTERM")
  throw new Error(
    `The test host ${exited ? "stopped while starting" : "took too long to start"}. The end of ${paths.log}:\n\n${tailLog(paths.log, 0).join("\n")}`
  )
}

/** Reads a host's state without waiting, for `forgetDeletedCheckouts`. */
function readStateSync(root) {
  try {
    return JSON.parse(readFileSync(join(root, "state.json"), "utf8"))
  } catch {
    return undefined
  }
}

/** Prints where a host is and the sample pages it has. */
function printHost(state) {
  const width = Math.max(...Object.keys(state.pages).map((name) => name.length))
  console.log(`Test host: ${state.url}${state.production ? " (production build)" : ""}`)
  console.log(`Convex:    ${state.convexUrl}`)
  console.log(`Log:       ${paths.log}\n`)
  for (const [name, path] of Object.entries(state.pages)) console.log(`  ${name.padEnd(width)}  ${state.url}${path}`)
  console.log("\nThe study data is made up, so screenshots can be published. The AI providers are your real ones:")
  console.log("opening untaught or sending a message uses your plan, and Settings shows and can disconnect your accounts.")
}

/**
 * Runs the services until the host is stopped, unused, or loses its worktree.
 * Its output goes to the host's log.
 */
async function supervise() {
  // Checked again here because this deletes an unfinished database below, and
  // nothing but this check stands between that and a learner's own.
  assertSafeCheckout(checkout, mainCheckout(checkout))
  // Imported here because it needs installed packages, which `start` may have to add first.
  const { buildCheckout, CHECKOUT_DIST_DIR } = await import("../electron/release-manager.mjs")
  // Services left by a killed host still hold its ports and database.
  await new ServiceManager({ cwd: checkout, pidFile: paths.pids }).reapOrphans()
  const ports = await claimPorts(checkout)
  const environment = hostEnvironment(paths, ports)
  for (const folder of [paths.data, paths.workspace]) await mkdir(folder, { recursive: true })
  // A development build kept from an earlier start can go stale and make a page
  // reload for ever. Compiling again costs about a second.
  await rm(join(checkout, DIST_DIR), { recursive: true, force: true })
  // The marker gets its pages once the database is filled. Without them an
  // earlier start failed part way, so its database is made again.
  const marker = (await readJson(paths.marker)) ?? {}
  if (!marker.pages) await rm(join(checkout, ".convex"), { recursive: true, force: true })
  await writeJson(paths.marker, marker)

  const state = {
    pid: process.pid,
    startedAt: processStartTime(process.pid),
    checkout,
    url: `http://localhost:${ports.web}`,
    convexUrl: `http://127.0.0.1:${ports.convex}`,
    production: options.production,
    lan: options.lan,
    ready: false,
  }
  await writeJson(paths.state, state)

  const services = new ServiceManager({
    cwd: checkout,
    port: ports.web,
    host: options.lan ? "0.0.0.0" : "127.0.0.1",
    desktop: false,
    production: options.production,
    ...(options.production ? { distDir: CHECKOUT_DIST_DIR } : {}),
    pidFile: paths.pids,
    environment,
    stdio: ["ignore", "inherit", "inherit"],
    healthTimeoutMs: 3 * 60_000,
    onStatus: (name, { state: serviceState, lastExit }) => {
      if (serviceState === "restarting") console.log(`[test-host] ${name} stopped (${lastExit}) and is restarting.`)
    },
  })
  let stopping = false
  /** Stops the services once, then exits. */
  const shutDown = async (reason, exitCode = 0) => {
    if (stopping) return
    stopping = true
    console.log(`[test-host] Stopping: ${reason}`)
    await services.stop()
    if (existsSync(paths.root)) await rm(paths.state, { force: true })
    process.exit(exitCode)
  }
  process.on("SIGTERM", () => void shutDown("asked to stop"))
  process.on("SIGINT", () => void shutDown("interrupted"))
  process.once("exit", () => services.killNow())

  try {
    const shared = await services.prepareEnvironment()
    // The Convex port may move if something took it after the claim was checked.
    state.convexUrl = shared.BLITZ_CONVEX_URL
    if (options.production)
      await buildCheckout(
        checkout,
        {
          NEXT_PUBLIC_CONVEX_URL: shared.NEXT_PUBLIC_CONVEX_URL,
          NEXT_PUBLIC_CONVEX_SITE_URL: shared.NEXT_PUBLIC_CONVEX_SITE_URL,
        },
        { environment, log: (message) => console.log(`[test-host] ${message}`) }
      )
    const logStart = statSync(paths.log).size
    await services.start()
    await waitForFunctions(logStart)
    if (!marker.pages) {
      marker.pages = await seedSampleModule(state.convexUrl)
      await writeJson(paths.marker, marker)
    }
    await writeJson(paths.state, { ...state, pages: marker.pages, ready: true })
    console.log(`[test-host] Ready at ${state.url}`)
  } catch (error) {
    console.error(`[test-host] ${error instanceof Error ? error.message : error}`)
    return shutDown("it could not start", 1)
  }

  setInterval(async () => {
    if (!existsSync(checkout)) return shutDown("its worktree was deleted")
    const lease = await readJson(paths.lease)
    if (!lease || lease.until < Date.now()) return shutDown("it has gone unused")
  }, LEASE_CHECK_MS)
}

/**
 * Waits until the Convex CLI has pushed this checkout's functions, which can
 * finish after the database itself answers.
 * @param {number} logStart Where this run's output starts in the log.
 * @throws When the functions don't push, which usually means `convex/` has an error.
 */
async function waitForFunctions(logStart) {
  let deadline = Date.now() + 3 * 60_000
  let failed = false
  while (Date.now() < deadline) {
    const output = readFileSync(paths.log).subarray(logStart).toString("utf8")
    if (FUNCTIONS_READY.test(output)) return
    // The CLI waits for an edit after an error, so there is little point in waiting with it.
    if (!failed && PUSH_FAILED.test(output)) {
      failed = true
      deadline = Date.now() + 5_000
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 250))
  }
  throw new Error("Convex did not accept this checkout's functions. The error is above.")
}

/** Saves a screenshot of each page at each size, and reports page errors. */
async function shoot() {
  if (!targets.length || !options.out) throw new Error("Name at least one page, and a folder with --out.")
  if (await runningState()) await renewLease()
  const { openTestHost } = await import("./test-host/browser.mjs")
  /** Photographs every page at one size. */
  const shootAt = async (size) => {
    const host = await openTestHost({ size, theme: options.theme, out: options.out })
    try {
      for (const target of targets) {
        const seen = host.errors.length
        await host.go(target)
        const name = target.split(/[?#]/)[0].replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "home"
        const path = await host.shot([options.prefix, name].filter(Boolean).join("-"))
        const problems = [...new Set(host.errors.slice(seen))]
        console.log([path, ...problems.map((problem) => `  Problem: ${problem}`)].join("\n"))
        if (problems.length) process.exitCode = 1
      }
    } finally {
      await host.close()
    }
  }
  await Promise.all((options.size ? [options.size] : ["mac", "phone"]).map(shootAt))
}

/** Prints this worktree's host. */
async function status() {
  const state = await runningState()
  if (state?.ready) return printHost(state)
  console.log(state ? `Starting. Its log is ${paths.log}` : "Not running. Start it with npm run test:host -- start.")
}

/**
 * Stops this worktree's host and waits for its services to end.
 * @returns {Promise<boolean>} Whether it was running.
 */
async function stop() {
  const state = await runningState()
  if (!state) return false
  process.kill(state.pid, "SIGTERM")
  const deadline = Date.now() + 30_000
  while (isAlive(state)) {
    if (Date.now() > deadline) throw new Error(`The host did not stop. Its process is ${state.pid}.`)
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100))
  }
  return true
}

/** Stops the host and deletes the database, files and logs it made. */
async function reset() {
  // Also proves that .convex is a test host's own before deleting it.
  assertSafeCheckout(checkout, mainCheckout(checkout))
  await stop()
  await rm(join(checkout, ".convex"), { recursive: true, force: true })
  await rm(paths.root, { recursive: true, force: true })
  console.log("Deleted this worktree's test data. The next start makes it again.")
}

/** Prints every running test host, whichever worktree it belongs to. */
async function list() {
  await forgetDeletedCheckouts((root) => isAlive(readStateSync(root)))
  const home = testHostsHome()
  let found = false
  for (const entry of await readdir(home).catch(() => [])) {
    const state = await runningState(join(home, entry, "state.json"))
    if (!state) continue
    found = true
    console.log(`${state.url}  ${state.checkout}${state.ready ? "" : "  (starting)"}`)
  }
  if (!found) console.log("No test hosts are running.")
}

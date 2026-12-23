/**
 * Runs a lab's start command and makes sure it never outlives Blitz.
 *
 * Blitz holds this process's input open. When Blitz stops the lab, quits or
 * crashes, the input closes, and everything the command started is stopped with
 * it: a lab may run a database beside its server, and killing only the shell
 * would leave both behind.
 *
 * Usage: node scripts/run-lab.mjs "<command>", in the lab's folder.
 */
import { spawn, spawnSync } from "node:child_process"

/** How long the lab has to stop by itself before it is killed. */
const GRACE_MS = 3_000

const windows = process.platform === "win32"
const environment = { ...process.env }
// Set when Blitz runs inside its Mac app, where it would turn a lab's Electron tools into Node.
delete environment.ELECTRON_RUN_AS_NODE

const child = spawn(process.argv[2] ?? "", {
  shell: true,
  detached: !windows,
  env: environment,
  stdio: ["ignore", "inherit", "inherit"],
  windowsHide: true,
})

/** Signals the command and everything it started. A group that has gone is fine. */
function signal(name) {
  if (!child.pid) return
  if (windows) return void spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" })
  try {
    process.kill(-child.pid, name)
  } catch {
    // Everything in the group has already exited.
  }
}

let stopping = false
/** Asks everything to stop, then kills what is left. */
function stop() {
  if (stopping) return
  stopping = true
  signal("SIGTERM")
  setTimeout(() => {
    signal("SIGKILL")
    process.exit(0)
  }, GRACE_MS)
}

process.stdin.resume()
process.stdin.on("end", stop)
process.stdin.on("close", stop)
process.stdin.on("error", stop)
for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(name, stop)

child.on("error", (error) => {
  console.error(error.message)
  process.exit(1)
})
child.on("exit", (code) => {
  // The shell can end while a program it started carries on.
  if (stopping) return
  signal("SIGKILL")
  process.exit(code ?? 1)
})

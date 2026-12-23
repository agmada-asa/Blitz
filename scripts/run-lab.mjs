/**
 * Runs a lab's start command and makes sure it never outlives Blitz.
 *
 * Blitz holds this process's input open. When Blitz stops the lab, quits or
 * crashes, the input closes, and what the command started is stopped with it:
 * a lab may run a database beside its server, and killing only the shell would
 * leave both behind. This process ends only once they have, so Blitz can wait
 * for it before starting the lab again or deleting its folder. A program that
 * cuts itself loose from its parent, as a daemon does, can't be found.
 *
 * Usage: node scripts/run-lab.mjs "<command>", in the lab's folder.
 */
import { spawn, spawnSync } from "node:child_process"

/** How long the lab has to stop by itself before it is killed. */
const GRACE_MS = 3_000

/** How often to check whether everything has stopped. */
const CHECK_MS = 50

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

/** Lists the processes the command started, and theirs, including any that left its group. */
function descendants() {
  const listed = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" })
  const parents = (listed.stdout ?? "").split("\n").map((line) => line.trim().split(/\s+/).map(Number))
  const found = []
  let level = [child.pid]
  while (level.length) {
    level = parents.filter(([pid, parent]) => level.includes(parent) && !found.includes(pid)).map(([pid]) => pid)
    found.push(...level)
  }
  return found
}

/**
 * Signals the command's group and any processes named. Signal 0 only looks.
 * @returns Whether any of them was still there.
 */
function signal(name, others = []) {
  if (!child.pid) return false
  let any = false
  for (const target of [-child.pid, ...others]) {
    try {
      process.kill(target, name)
      any = true
    } catch {
      // It has already exited.
    }
  }
  return any
}

let stopping = false
/** Asks everything to stop, kills what is left after a while, and then ends. */
function stop() {
  if (stopping) return
  stopping = true
  if (windows) {
    if (child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" })
    process.exit(0)
  }
  // Found first: once a parent has gone, nothing says whose child a process was.
  const others = descendants()
  signal("SIGTERM", others)
  const deadline = Date.now() + GRACE_MS
  setInterval(() => {
    if (Date.now() > deadline) signal("SIGKILL", others)
    else if (signal(0, others)) return
    process.exit(0)
  }, CHECK_MS)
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
  if (stopping) return
  // The shell can end while a program it started carries on.
  if (!windows) signal("SIGKILL")
  process.exit(code ?? 1)
})

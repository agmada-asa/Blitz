/**
 * Runs a lab's start command and makes sure it never outlives Blitz.
 *
 * Blitz holds this process's input open. When Blitz stops the lab, quits or
 * crashes, the input closes, and what the command started is stopped with it:
 * a lab may run a database beside its server, and killing only the shell would
 * leave both behind. The same happens when the command ends by itself. This
 * process ends only once everything has, so Blitz can wait for it before
 * starting the lab again or deleting its folder. A program that cuts itself
 * loose from its parent, as a daemon does, can't be found.
 *
 * Usage: node scripts/run-lab.mjs "<command>", in the lab's folder.
 */
import { execFile, spawn, spawnSync } from "node:child_process"

/** How long the lab has to stop by itself before it is killed. */
const GRACE_MS = 3_000

/** How often to check whether everything has stopped. */
const CHECK_MS = 50

/** How often to note what the lab has started: often while it starts, then now and then. */
const NOTE_OFTEN_MS = 150
const NOTE_LATER_MS = 5_000

/** How long a lab counts as starting. */
const STARTING_MS = 10_000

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

/** Lists every process with its parent and when it began, which tells a process from a later one with its number. */
const LIST = ["-A", "-o", "pid=,ppid=,lstart="]

/** Processes the command started, by number, with when each began. */
const started = new Map()

/** Adds the command's children, and theirs, to `started`, from what `ps` listed. */
function note(listed) {
  const all = listed.split("\n").flatMap((line) => {
    const [, pid, parent, began] = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line) ?? []
    return pid ? [{ pid: Number(pid), parent: Number(parent), began }] : []
  })
  const began = new Map(all.map((one) => [one.pid, one.began]))
  // One that has ended is dropped, or its number could belong to something else by the time the lab stops.
  for (const [pid, when] of started) if (began.get(pid) !== when) started.delete(pid)
  let parents = new Set([child.pid, ...started.keys()])
  while (parents.size) {
    const next = all.filter((one) => parents.has(one.parent) && !started.has(one.pid) && one.pid !== child.pid)
    for (const one of next) started.set(one.pid, one.began)
    parents = new Set(next.map((one) => one.pid))
  }
}

/**
 * Keeps `started` up to date. Once a parent has gone, nothing says whose child
 * a process was, so they are noted while the lab runs.
 */
function follow() {
  const wait = process.uptime() * 1000 < STARTING_MS ? NOTE_OFTEN_MS : NOTE_LATER_MS
  setTimeout(() => {
    if (stopping) return
    execFile("ps", LIST, { maxBuffer: 16 * 1024 * 1024 }, (error, listed) => {
      if (stopping) return
      if (!error) note(listed)
      follow()
    })
  }, wait).unref()
}

/**
 * Signals the command's group and everything it started. Signal 0 only looks.
 * @returns Whether any of them was still there.
 */
function signal(name) {
  if (!child.pid) return false
  let any = false
  for (const target of [-child.pid, ...started.keys()]) {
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
/** Asks everything to stop, kills what is left after a while, and then ends with a code. */
function stop(code = 0) {
  if (stopping) return
  stopping = true
  if (windows) {
    if (child.pid) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" })
    process.exit(code)
  }
  note(spawnSync("ps", LIST, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).stdout ?? "")
  signal("SIGTERM")
  const deadline = Date.now() + GRACE_MS
  setInterval(() => {
    if (Date.now() > deadline) signal("SIGKILL")
    else if (signal(0)) return
    process.exit(code)
  }, CHECK_MS)
}

process.stdin.resume()
for (const name of ["end", "close", "error"]) process.stdin.on(name, () => stop())
for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(name, () => stop())

child.on("error", (error) => {
  console.error(error.message)
  process.exit(1)
})
// The shell can end while a program it started carries on.
child.on("exit", (code) => stop(code ?? 1))
if (!windows) follow()

/** Covers running app labs where things go wrong: stopping and starting at once, stray programs, and odd or unwanted requests at the gateway. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import { createServer, request as httpRequest, type IncomingHttpHeaders, type RequestListener } from "node:http"
import { connect, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"

import { copyLab } from "../lib/server/labs/app-copy.ts"
import { openLabGateway } from "../lib/server/labs/app-gateway.ts"
import { labEnvironment, pageStatus, startLabProcess } from "../lib/server/labs/app-process.ts"
import { openLabApp, stopLabApp, withLabStopped } from "../lib/server/labs/app-server.ts"

/** Makes a folder for one test, deleted when it ends. */
async function temporaryFolder(context: TestContext): Promise<string> {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "blitz-running-")))
  context.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

/**
 * A lab that takes a moment to start and to stop, and notes both in `log.txt`,
 * so two copies running at once would show there.
 */
const SLOW_LAB = `import { appendFileSync } from "node:fs"
import { createServer } from "node:http"
appendFileSync("log.txt", "start ")
process.on("SIGTERM", () => setTimeout(() => { appendFileSync("log.txt", "stop "); process.exit() }, 300))
setTimeout(() => createServer((_, response) => response.end("ok")).listen(process.env.PORT, process.env.HOST), 300)`

/** Reads the slow lab's start command, as Blitz does from its `lab.json`, or nothing once its folder has gone. */
const startOf = (folder: string) => async () => ((await stat(folder).catch(() => null)) ? "node lab.mjs" : undefined)

/** Runs a site behind a gateway and returns a way to visit it with the key. */
async function site(context: TestContext, listener: RequestListener) {
  const app = createServer(listener)
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve))
  const appPort = (app.address() as AddressInfo).port
  const gateway = await openLabGateway({ appPort, key: "secret", host: "127.0.0.1", firstPort: 44_300, onUse: () => undefined })
  context.after(() => {
    gateway.close()
    app.closeAllConnections()
    app.close()
  })
  const { port } = gateway
  const cookie = `blitz_lab_${port}=secret`
  /** Requests a page and returns its status and headers. */
  const visit = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    new Promise<{ status: number; headers: IncomingHttpHeaders }>((resolve, reject) => {
      const request = httpRequest({ host: "127.0.0.1", port, path, method, headers: { cookie, ...headers } }, (response) => {
        response.resume()
        response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers }))
      })
      request.on("error", reject)
      request.end()
    })
  return { app, appPort, port, cookie, visit }
}

test("secrets are left out of a lab's environment by name or by what they hold", () => {
  const secret = ["AWS_SECRET_ACCESS_KEY", "DB_PASS", "MYSQL_PWD", "PGPASSWORD", "GH_PAT", "SENTRY_DSN", "NPM_TOKEN", "BASIC_AUTH", "myapikey"]
  const kept = ["PWD", "OLDPWD", "PATHEXT", "KEYBOARD", "COMPASS", "AUTHOR", "SSH_AGENT_PID", "DOCS_URL"]
  const environment = labEnvironment(1, {
    ...Object.fromEntries([...secret, ...kept].map((name) => [name, "value"])),
    DATABASE_URL: "postgres://me:hunter2@db.example/app",
    REDIS_URL: "redis://:hunter2@db.example",
    HOMEPAGE: "https://example.com/a:b@c",
  } as unknown as NodeJS.ProcessEnv)
  for (const name of [...secret, "DATABASE_URL", "REDIS_URL"]) assert.equal(environment[name], undefined, name)
  for (const name of [...kept, "HOMEPAGE"]) assert.ok(environment[name], name)
})

test("stopping a lab also stops a program that left its group", { skip: process.platform === "win32" }, async (context) => {
  const folder = await temporaryFolder(context)
  await writeFile(
    join(folder, "page.mjs"),
    `import { createServer } from "node:http"
createServer((_, response) => response.end("ok")).listen(process.env.PORT, process.env.HOST)`
  )
  await writeFile(
    join(folder, "start.mjs"),
    `import { spawn } from "node:child_process"
spawn(process.execPath, ["page.mjs"], { stdio: "ignore", detached: true })
setInterval(() => {}, 1000)`
  )
  const lab = await startLabProcess(folder, "node start.mjs")
  await lab.ready
  lab.stop()
  await lab.ended
  // Straight away: the runner ends only once everything has.
  assert.equal(await pageStatus(lab.port), undefined)
})

test("a lab that crashes takes a program that left its group with it", { skip: process.platform === "win32" }, async (context) => {
  const folder = await temporaryFolder(context)
  await writeFile(
    join(folder, "start.mjs"),
    `import { spawn } from "node:child_process"
import { writeFileSync } from "node:fs"
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: true })
writeFileSync("pid", String(child.pid))
setTimeout(() => { throw new Error("crashed") }, 700)`
  )
  const lab = await startLabProcess(folder, "node start.mjs")
  await lab.ended
  const pid = Number(await readFile(join(folder, "pid"), "utf8"))
  assert.throws(() => process.kill(pid, 0), "the program is still running")
  assert.match(lab.log(), /crashed/)
})

test("a check runs a copy, with the learner's work and without what marks it as in use", async (context) => {
  const folder = await temporaryFolder(context)
  for (const path of ["data/db", "node_modules/a", ".check"]) await mkdir(join(folder, path), { recursive: true })
  for (const path of ["server.js", "yarn.lock", "data/work.json", "data/db/postmaster.pid", "node_modules/a/index.js", ".check/phone.png"])
    await writeFile(join(folder, path), path)
  const copy = await copyLab(folder)
  /** Reads a file of the copy, or null when it isn't there. */
  const read = (path: string) => readFile(join(copy.folder, path), "utf8").catch(() => null)
  for (const path of ["server.js", "yarn.lock", "data/work.json", "node_modules/a/index.js"]) assert.equal(await read(path), path)
  for (const path of ["data/db/postmaster.pid", ".check/phone.png"]) assert.equal(await read(path), null)
  await writeFile(join(copy.folder, "data/work.json"), "answered by the agent")
  await copy.remove()
  assert.equal(await readFile(join(folder, "data/work.json"), "utf8"), "data/work.json")
  // Its packages were only linked, and are still there.
  assert.equal(await readFile(join(folder, "node_modules/a/index.js"), "utf8"), "node_modules/a/index.js")
  await assert.rejects(stat(copy.folder))
})

test("two copies of a lab never run at once", async (context) => {
  const folder = await temporaryFolder(context)
  await writeFile(join(folder, "lab.mjs"), SLOW_LAB)
  const id = `turns-${process.pid}`
  context.after(() => stopLabApp(id))
  const open = () => openLabApp(id, folder, startOf(folder))

  const [first, joined] = await Promise.all([open(), open()])
  assert.ok("port" in first && "port" in joined)
  assert.equal(first.key, joined.key)

  const stopping = stopLabApp(id)
  const second = await open()
  await stopping
  assert.ok("port" in second)
  assert.notEqual(second.key, first.key)
  if (process.platform !== "win32") assert.equal(await readFile(join(folder, "log.txt"), "utf8"), "start stop start ")
})

test("a lab stopped while it starts is started again for whoever was waiting", async (context) => {
  const folder = await temporaryFolder(context)
  await writeFile(join(folder, "lab.mjs"), SLOW_LAB)
  const id = `restart-${process.pid}`
  context.after(() => stopLabApp(id))
  // The first command never answers, and is changed while the lab is trying to start.
  let start = `node -e "setInterval(() => {}, 1000)"`
  const opening = openLabApp(id, folder, async () => start)
  await new Promise((resolve) => setTimeout(resolve, 200))
  start = "node lab.mjs"
  await stopLabApp(id)
  assert.ok("port" in (await opening))
})

test("a lab being deleted can't be opened again half way", async (context) => {
  const folder = await temporaryFolder(context)
  await writeFile(join(folder, "lab.mjs"), SLOW_LAB)
  const id = `delete-${process.pid}`
  assert.ok("port" in (await openLabApp(id, folder, startOf(folder))))
  const deleting = withLabStopped(id, () => rm(folder, { recursive: true }))
  const reopened = await openLabApp(id, folder, startOf(folder))
  await deleting
  assert.ok("error" in reopened)
  assert.match(reopened.error, /folder is missing/)
  await assert.rejects(stat(folder))
})

test("the gateway survives addresses and answers that make no sense", async (context) => {
  const { app, appPort, port, cookie, visit } = await site(context, (request, response) => {
    const to = new URL(request.url ?? "/", "http://lab").searchParams.get("to")
    if (to) return void response.writeHead(302, { Location: to }).end()
    if (request.url === "/odd") return void request.socket.end("HTTP/1.1 99 Odd\r\nContent-Length: 0\r\n\r\n")
    if (request.url === "/switch")
      return void request.socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: other\r\n\r\n")
    response.end("ok")
  })
  assert.ok(app.listening)
  /** Sends a request line as it is, which Node's own client wouldn't. */
  const raw = (target: string) =>
    new Promise<string>((resolve) => {
      let text = ""
      const socket = connect(port, "127.0.0.1", () =>
        socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nCookie: ${cookie}\r\nConnection: close\r\n\r\n`)
      )
      socket.on("data", (chunk) => (text += chunk.toString()))
      socket.on("error", () => resolve(text))
      socket.on("close", () => resolve(text))
    })
  assert.match(await raw("http://elsewhere.example/"), /^HTTP\/1\.1 400/)
  assert.match(await raw("*"), /^HTTP\/1\.1 400/)
  assert.equal((await visit("/odd")).status, 502)
  assert.equal((await visit("/switch")).status, 502)
  assert.equal((await visit("/")).status, 200)

  /** Where the lab's redirect ends up pointing. */
  const redirected = async (to: string) => (await visit(`/?to=${encodeURIComponent(to)}`)).headers.location
  assert.equal(await redirected(`http://127.0.0.1:${appPort}`), "/")
  assert.equal(await redirected(`http://localhost:${appPort}/a?b=1`), "/a?b=1")
  assert.equal(await redirected(`http://localhost:${appPort}9/a`), `http://localhost:${appPort}9/a`)
  assert.equal(await redirected("https://example.com/"), "https://example.com/")
})

test("a browser asks for a lab's files again unless the lab says how long they last", async (context) => {
  const { visit } = await site(context, (request, response) => {
    response.setHeader("Last-Modified", "Mon, 01 Jan 2024 00:00:00 GMT")
    if (request.url === "/kept") response.setHeader("Cache-Control", "max-age=60")
    response.end("ok")
  })
  assert.equal((await visit("/")).headers["cache-control"], "no-cache")
  assert.equal((await visit("/kept")).headers["cache-control"], "max-age=60")
})

test("the gateway turns away other sites' pages even when the browser sends the key", async (context) => {
  const { port, visit } = await site(context, (_, response) => response.end("ok"))
  const own = `http://127.0.0.1:${port}`
  assert.equal((await visit("/", { origin: own }, "POST")).status, 200)
  assert.equal((await visit("/", { "sec-fetch-site": "same-origin" })).status, 200)
  assert.equal((await visit("/", { origin: "http://127.0.0.1:9" }, "POST")).status, 403)
  assert.equal((await visit("/", { origin: "null" }, "POST")).status, 403)
  assert.equal((await visit("/", { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" })).status, 403)
  // Following a link, or Blitz showing it in a frame.
  assert.equal((await visit("/", { "sec-fetch-site": "same-site", "sec-fetch-mode": "navigate" })).status, 200)
})

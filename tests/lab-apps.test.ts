/** Covers labs without a browser or an agent: their folder, what agents are told, starting and stopping one, and the gateway to it. */
import assert from "node:assert/strict"
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { createServer, request as httpRequest, type IncomingHttpHeaders } from "node:http"
import { connect, type AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import vm from "node:vm"

import { parseInteractiveBlock } from "../lib/interactive-blocks.ts"
import {
  isLabFolderName,
  labChangeMessage,
  labFixMessage,
  labFolderName,
  labRequestMessage,
  parseLabManifest,
} from "../lib/labs/app.ts"
import { registerChatRun } from "../lib/server/chat-run-registry.ts"
import { endStrandedLabWork } from "../lib/server/labs/app-build.ts"
import { labBridge, openLabGateway } from "../lib/server/labs/app-gateway.ts"
import { labGuide, labInstructions } from "../lib/server/labs/app-guide.ts"
import { labEnvironment, LabStartError, pageStatus, startLabProcess } from "../lib/server/labs/app-process.ts"
import { labPort } from "../lib/server/labs/app-server.ts"
import { projectAgentInstructions } from "../lib/server/project-agent.ts"
import { isStudyRoute } from "../lib/study-routes.ts"

/** What a request got back. */
type Answer = { status: number; headers: IncomingHttpHeaders; body: string }

/** Requests a page without following redirects or keeping cookies. */
function visit(port: number, path: string, headers: Record<string, string> = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port, path, headers }, (response) => {
      let body = ""
      response.setEncoding("utf8")
      response.on("data", (chunk: string) => (body += chunk))
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body }))
    })
    request.on("error", reject)
    request.end()
  })
}

/** Waits until something is true, for up to eight seconds. */
async function until(check: () => Promise<boolean>): Promise<boolean> {
  for (let tries = 0; tries < 80; tries += 1) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

test("a lab fills a phone's screen, and the list of labs keeps the navigation bar", () => {
  assert.equal(isStudyRoute("/projects/p1/labs/lab1"), true)
  assert.equal(isStudyRoute("/projects/p1/labs"), false)
})

test("a lab.json needs a title and falls back to npm start", () => {
  assert.deepEqual(parseLabManifest('{"title":"SQL joins","summary":"Write joins","start":"node server.js"}'), {
    title: "SQL joins",
    summary: "Write joins",
    start: "node server.js",
    cover: null,
  })
  // A cover that can't be used doesn't hide the lab.
  assert.equal(parseLabManifest('{"title":"Joins","cover":"../secret.svg"}')?.cover, null)
  assert.equal(parseLabManifest('{"title":" Joins\\n lab "}')?.title, "Joins lab")
  assert.equal(parseLabManifest('{"title":"Joins"}')?.start, "npm start")
  for (const bad of ["", "{", "[]", "null", "{}", '{"title":""}', '{"title":3}']) assert.equal(parseLabManifest(bad), null, bad)
})

test("a lab's folder is named after what was asked for", () => {
  assert.equal(labFolderName("Make me a lab to practise SQL joins", []), "practise-sql-joins")
  assert.equal(labFolderName("SQL joins", ["SQL-Joins", "sql-joins-2"]), "sql-joins-3")
  assert.equal(labFolderName("练习", []), "lab")
  for (const request of ["../../etc", "a".repeat(300), "Une école, très bien!"])
    assert.ok(isLabFolderName(labFolderName(request, [])), request)
  for (const name of ["", "..", "../x", "a/b", "a\\b", ".git", "a..b"]) assert.ok(!isLabFolderName(name), name)
})

test("messages to the agent name the folder and carry the lab's output safely", () => {
  assert.match(labRequestMessage(" Practise joins ", "joins", "Week 3"), /^Make a lab: Practise joins\n\n.*"Week 3".*\n\nPut it in Labs\/joins\.$/)
  assert.doesNotMatch(labRequestMessage("Practise joins", "joins"), /unit/)
  assert.match(labChangeMessage("Harder", "Joins", "joins"), /Labs\/joins: Harder/)
  const fix = labFixMessage("Joins", "joins", `${"x".repeat(9_000)}\n\`\`\`end`)
  assert.ok(fix.length < 3_000)
  assert.equal(fix.split("```").length, 3)
})

test("an agent with access is sent to the guide, and one without offers a button", () => {
  const builds = labInstructions("/projects/one")
  assert.ok(builds.includes(join("/projects/one", "Labs")))
  assert.doesNotMatch(builds, /```lab/)
  const offer = labInstructions()
  const example = /```lab\n([\s\S]+?)\n```/.exec(offer)?.[1] ?? ""
  // The example has to be one Blitz accepts, or agents would copy a block that doesn't render.
  assert.ok(parseInteractiveBlock("lab", example).ok)
  // What runs in the browser alone goes in the reply, not in a lab.
  for (const instructions of [builds, offer]) assert.match(instructions, /viz block in your reply unless they ask for a lab/)
  // Lessons share these instructions and can't make labs, so they aren't told about them.
  assert.doesNotMatch(projectAgentInstructions("/projects/one"), /Labs:/)
  assert.match(projectAgentInstructions("/projects/one", "", false, "offer"), /```lab/)
  assert.ok(labGuide("node check-lab.ts").includes('node check-lab.ts "'))
})

test("a lab offer in a chat is validated", () => {
  const parsed = parseInteractiveBlock("lab", '{"title":"SQL joins","request":"Write joins on a small database"}')
  assert.ok(parsed.ok)
  for (const bad of ["{", "[]", '{"title":"SQL"}', '{"title":"","request":"x"}', JSON.stringify({ title: "a", request: "b".repeat(2_001) })])
    assert.ok(!parseInteractiveBlock("lab", bad).ok, bad)
})

test("a lab's environment leaves out Blitz's settings and secrets", () => {
  const environment = labEnvironment(4_321, {
    PATH: "/bin",
    HOME: "/home/me",
    LANG: "en_GB.UTF-8",
    BLITZ_SERVER_URL: "x",
    NEXT_PUBLIC_CONVEX_URL: "x",
    CONVEX_SELF_HOSTED_ADMIN_KEY: "x",
    NODE_OPTIONS: "x",
    OPENAI_API_KEY: "x",
    GITHUB_TOKEN: "x",
    PORT: "3000",
  } as unknown as NodeJS.ProcessEnv)
  assert.equal(environment.PORT, "4321")
  assert.equal(environment.HOST, "127.0.0.1")
  assert.equal(environment.HOME, "/home/me")
  assert.ok(environment.PATH?.startsWith("/bin"))
  for (const name of ["BLITZ_SERVER_URL", "NEXT_PUBLIC_CONVEX_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY", "NODE_OPTIONS", "OPENAI_API_KEY", "GITHUB_TOKEN"])
    assert.equal(environment[name], undefined, name)
})

test("a lab keeps the same port between visits", () => {
  assert.equal(labPort("abc"), labPort("abc"))
  for (const id of ["a", "b", "c"]) assert.ok(labPort(id) >= 43_000 && labPort(id) < 44_000)
})

test("a lab starts in its folder and stopping it stops what it started", async (context) => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "blitz-lab-")))
  context.after(() => rm(folder, { recursive: true, force: true }))
  // The page is served by a program the lab's own program started, as a database would be.
  await writeFile(
    join(folder, "page.mjs"),
    `import { createServer } from "node:http"
createServer((_, response) => response.end(process.cwd())).listen(process.env.PORT, process.env.HOST)`
  )
  await writeFile(
    join(folder, "start.mjs"),
    `import { spawn } from "node:child_process"
spawn(process.execPath, ["page.mjs"], { stdio: "inherit" })
setInterval(() => {}, 1000)`
  )
  const lab = await startLabProcess(folder, "node start.mjs")
  await lab.ready
  assert.equal((await visit(lab.port, "/")).body, folder)
  lab.stop()
  await lab.ended
  assert.ok(await until(async () => (await pageStatus(lab.port)) === undefined), "the page is still being served")
})

test("a lab that can't start says so with its output", async (context) => {
  const folder = await mkdtemp(join(tmpdir(), "blitz-lab-"))
  context.after(() => rm(folder, { recursive: true, force: true }))
  const lab = await startLabProcess(folder, `node -e "console.error('no such table'); process.exit(3)"`)
  await assert.rejects(lab.ready, LabStartError)
  await lab.ended
  assert.match(lab.log(), /no such table/)
})

test("the gateway lets in only a page with the key, and hides Blitz from the lab", async (context) => {
  let seen: IncomingHttpHeaders = {}
  const app = createServer((request, response) => {
    seen = request.headers
    if (request.url === "/data") return void response.setHeader("Content-Type", "application/json").end('{"a":"<head>"}')
    if (request.url === "/away") return void response.writeHead(302, { Location: `http://localhost:${appPort}/data` }).end()
    response.setHeader("Content-Type", "text/html; charset=utf-8")
    response.setHeader("X-Frame-Options", "DENY")
    response.setHeader("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; img-src data:")
    response.end("<!doctype html><html><head><title>é</title></head><body>Lab</body></html>")
  })
  app.on("upgrade", (request, socket) => {
    seen = request.headers
    socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n")
    socket.pipe(socket)
  })
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve))
  const appPort = (app.address() as AddressInfo).port
  let uses = 0
  const gateway = await openLabGateway({ appPort, key: "secret", host: "127.0.0.1", firstPort: 44_100, onUse: () => (uses += 1) })
  context.after(() => {
    gateway.close()
    app.closeAllConnections()
    app.close()
  })
  const { port } = gateway

  assert.equal((await visit(port, "/")).status, 403)
  assert.equal((await visit(port, "/__blitz/open?key=wrong")).status, 403)
  assert.equal((await visit(port, "/__blitz/bridge.js")).status, 403)
  assert.equal(uses, 0)

  // Only addresses written as an origin are let into the policy and the script.
  await visit(port, `/__blitz/open?key=secret&from=${encodeURIComponent('http://a"; script-src *')}`)
  await visit(port, "/__blitz/open?key=wrong&from=http://elsewhere.example")
  const door = await visit(port, "/__blitz/open?key=secret&theme=dark.blue&from=http://localhost:3000")
  assert.equal(door.status, 302)
  const cookie = (door.headers["set-cookie"] ?? []).map((line) => line.split(";")[0]).join("; ")
  assert.match(cookie, /blitz_lab_theme=dark\.blue/)

  const page = await visit(port, "/", { cookie: `${cookie}; mine=1`, accept: "text/html" })
  assert.match(page.body, /<head><script src="\/__blitz\/bridge\.js"><\/script><title>é<\/title>/)
  assert.equal(page.headers["x-frame-options"], undefined)
  assert.equal(
    page.headers["content-security-policy"],
    "default-src 'self';  img-src data:, frame-ancestors 'self' http://localhost:3000"
  )
  assert.match((await visit(port, "/__blitz/bridge.js", { cookie })).body, /!\["http:\/\/localhost:3000"\]\.includes/)
  assert.equal(seen.cookie, "mine=1")
  assert.equal(seen.host, `localhost:${appPort}`)

  assert.equal((await visit(port, "/data", { cookie })).body, '{"a":"<head>"}')
  assert.equal((await visit(port, "/away", { cookie })).headers.location, "/data")
  assert.equal((await visit(port, "/__blitz/bridge.js", { cookie })).status, 200)
  assert.ok(uses > 0)

  /** Opens a web socket by hand and returns what comes back. */
  const upgrade = (headers: string) =>
    new Promise<string>((resolve) => {
      let text = ""
      const socket = connect(port, "127.0.0.1", () =>
        socket.write(`GET /live HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${headers}\r\n`)
      )
      socket.on("data", (chunk) => {
        text += chunk.toString()
        if (text.endsWith("ping")) socket.destroy()
        else if (text.endsWith("\r\n\r\n")) socket.write("ping")
      })
      socket.on("error", () => resolve(text))
      socket.on("close", () => resolve(text))
    })
  assert.match(await upgrade(`Cookie: ${cookie}\r\nOrigin: http://127.0.0.1:${port}\r\n`), /^HTTP\/1\.1 101[\s\S]*ping$/)
  assert.equal(seen.origin, `http://localhost:${appPort}`)
  assert.equal(await upgrade(""), "")
  assert.equal(await upgrade(`Cookie: ${cookie}\r\nOrigin: http://elsewhere.example\r\n`), "")
})

test("only work this server isn't doing is ended", async () => {
  const old = Date.now() - 60_000
  /** A lab as the list returns it, being worked on in a chat of the same name. */
  const lab = (name: string, workingSince: number | null) => ({
    app: { chatId: name, workingMessageId: workingSince === null ? null : `${name}-reply`, workingSince },
  })
  const labs = [
    lab("stranded", old),
    lab("stranded", old),
    lab("running", old),
    lab("carried-on", old),
    lab("just-started", Date.now()),
    lab("finished", null),
  ]
  const ended: string[] = []
  const client = {
    query: async () => ({ labs }),
    mutation: async (_name: unknown, args: { chatId: string }) => void ended.push(args.chatId),
  } as unknown as Parameters<typeof endStrandedLabWork>[0]

  const expiresAt = Date.now() + 60_000
  const running = registerChatRun("running", "running-reply", new AbortController(), expiresAt)
  const check = endStrandedLabWork(client, "project" as Parameters<typeof endStrandedLabWork>[1], 50)
  // Registered between the two looks, as a reply being carried on is.
  await new Promise((resolve) => setTimeout(resolve, 10))
  const carriedOn = registerChatRun("carried-on", "carried-on-reply", new AbortController(), expiresAt)
  await check
  running()
  carriedOn()
  assert.deepEqual(ended, ["stranded"])
})

test("the script added to a lab's pages parses", () => {
  assert.doesNotThrow(() => new vm.Script(labBridge(["http://localhost:3000"])))
})

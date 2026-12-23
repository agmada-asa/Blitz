/**
 * The door between a Blitz page and a running lab app.
 *
 * A lab listens on this computer only. Each one gets a port of its own here,
 * which passes requests and web sockets on, so the lab is an ordinary site at
 * `/` with its own origin: it needs no knowledge of Blitz, and can't read
 * Blitz's page. The port may be reachable from a phone, so nothing is passed on
 * without the key, which only a Blitz page gets (`POST /api/labs/apps/open`).
 *
 * A small script is added to the lab's pages. It follows Blitz's theme, tells
 * Ask Blitz what is on screen, and says the lab is still in use.
 */
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http"
import { connect } from "node:net"
import { timingSafeEqual } from "node:crypto"

import { LAB_HOST } from "./app-process.ts"

/** Paths the gateway answers itself. */
const OWN = "/__blitz"

/** Added to the lab's pages. Messages go only to and from the Blitz page around the lab. */
const BRIDGE_TAG = `<script src="${OWN}/bridge.js"></script>`

/** Most of a page read while looking for its head. */
const HEAD_LIMIT = 64_000

/**
 * Writes the script behind `BRIDGE_TAG`. It is for any browser and careful to touch nothing the lab uses.
 * @param blitz Origins of the Blitz pages that may talk to the lab.
 */
export const labBridge = (blitz: readonly string[]) => `(() => {
  if (window.parent === window || window.blitz) return
  const root = document.documentElement
  const theme = new URLSearchParams(document.cookie.replaceAll("; ", "&")).get("blitz_lab_theme")
  const paint = (dark, accent) => {
    root.classList.toggle("dark", dark)
    root.style.colorScheme = dark ? "dark" : "light"
    if (accent) root.dataset.accent = accent
    else delete root.dataset.accent
  }
  if (theme) paint(theme.startsWith("dark"), theme.split(".")[1])
  let blitz = null
  const send = (message) => window.parent.postMessage(message, blitz ?? "*")
  const screenText = () => {
    const fields = [...document.querySelectorAll("textarea, input:not([type=password]):not([type=hidden]), select")]
      .filter((field) => field.offsetParent && field.value && !["checkbox", "radio", "button", "submit", "range"].includes(field.type))
      .map((field) => (field.labels?.[0]?.innerText || field.getAttribute("aria-label") || field.name || "Field") + ": " + field.value)
    return [document.body.innerText, ...fields].join("\\n").replace(/\\n{3,}/g, "\\n\\n").slice(0, 20000)
  }
  addEventListener("message", (event) => {
    if (event.source !== window.parent || !${JSON.stringify(blitz)}.includes(event.origin)) return
    const message = event.data
    if (message?.type === "blitz:hello") {
      blitz = event.origin
      send({ type: "blitz:ready" })
    }
    if (message?.type === "blitz:theme") {
      document.cookie = "blitz_lab_theme=" + (message.dark ? "dark" : "light") + "." + (message.accent || "") + "; path=/; samesite=lax"
      paint(message.dark, message.accent)
    }
    if (message?.type === "blitz:describe") send({ type: "blitz:screen", id: message.id, text: screenText() })
  })
  window.blitz = { ask: (question) => send({ type: "blitz:ask", question: String(question) }) }
  let asking = false
  const alive = async () => {
    if (document.hidden || asking) return
    asking = true
    let here = false
    // A phone that has just been unlocked can be without its network for a moment.
    for (const wait of [0, 1000, 3000]) {
      await new Promise((resolve) => setTimeout(resolve, wait))
      const response = await fetch("${OWN}/alive", { cache: "no-store" }).catch(() => null)
      here = Boolean(response?.ok)
      if (response) break
    }
    asking = false
    if (!here) send({ type: "blitz:gone" })
  }
  setInterval(alive, 30000)
  addEventListener("visibilitychange", alive)
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", () => send({ type: "blitz:ready" }))
  else send({ type: "blitz:ready" })
})()
`

/** A lab's open door. */
export type LabGateway = { port: number; close: () => void }

/** Name of the cookie that holds the key. Cookies ignore ports, so labs on one computer need different ones. */
const cookieName = (port: number) => `blitz_lab_${port}`

/** Compares two keys without giving away how much of them matched. */
function sameKey(given: string | undefined, key: string): boolean {
  const left = Buffer.from(given ?? "")
  const right = Buffer.from(key)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Splits a cookie header into names and values. */
function cookies(header: string | undefined): [name: string, value: string][] {
  return (header ?? "").split(";").flatMap((part) => {
    const at = part.indexOf("=")
    return at < 0 ? [] : [[part.slice(0, at).trim(), part.slice(at + 1).trim()] as [string, string]]
  })
}

/**
 * Rewrites a request's headers for the lab: it sees a visit to its own
 * address, so frameworks that compare the two agree, and never sees Blitz's keys.
 */
function labHeaders(headers: IncomingHttpHeaders, appPort: number): IncomingHttpHeaders {
  const own = `localhost:${appPort}`
  const kept = cookies(headers.cookie).filter(([name]) => !name.startsWith("blitz_lab_"))
  const next: IncomingHttpHeaders = { ...headers, host: own }
  if (headers.origin && headers.host && headers.origin.endsWith(`//${headers.host}`)) next.origin = `http://${own}`
  if (kept.length) next.cookie = kept.map(([name, value]) => `${name}=${value}`).join("; ")
  else delete next.cookie
  return next
}

/**
 * Whether a request was made by a page on another site, which a browser says.
 * Cookies ignore ports, so another program's page on this computer carries the
 * key too. Following a link here is allowed, since that is how a lab is opened.
 */
function foreign({ headers, method }: IncomingMessage): boolean {
  const site = headers["sec-fetch-site"]
  if (site === "same-origin") return false
  if (headers.origin) return !headers.origin.endsWith(`//${headers.host}`)
  // Browsers leave these out over plain HTTP on a network, where `Origin` still covers all but reading.
  return (site === "same-site" || site === "cross-site") && !(headers["sec-fetch-mode"] === "navigate" && method === "GET")
}

/** Returns an address's origin when it is written as one, which is all that is put in a header or script. */
function originOf(address: string | null): string | undefined {
  if (!address || !URL.canParse(address)) return undefined
  const { origin, protocol } = new URL(address)
  return origin === address && protocol.startsWith("http") ? origin : undefined
}

/**
 * Rewrites a lab's content policies so that only Blitz, and the lab itself, can
 * show it in a frame, whatever its framework says about that. Another program's
 * page on this computer could otherwise frame it and read its screen.
 */
function framePolicies(own: string | string[] | undefined, blitz: Iterable<string>): string[] {
  const kept = [own ?? []].flat().map((policy) => policy.replace(/frame-ancestors[^;]*;?/gi, "").trim())
  return [...kept.filter(Boolean), ["frame-ancestors 'self'", ...blitz].join(" ")]
}

/** Sends a page through with the bridge put at the top of its head, or at its end when it has none. */
function sendPage(from: IncomingMessage, to: ServerResponse): void {
  let start = ""
  let placed = false
  from.setEncoding("utf8")
  from.on("data", (chunk: string) => {
    if (placed) return void to.write(chunk)
    start += chunk
    const head = /<head(?:\s[^>]*)?>/i.exec(start)
    if (head) {
      const at = head.index + head[0].length
      to.write(start.slice(0, at) + BRIDGE_TAG + start.slice(at))
      placed = true
    } else if (start.length > HEAD_LIMIT) {
      to.write(start)
      start = ""
    }
  })
  from.on("end", () => to.end(placed ? undefined : start + BRIDGE_TAG))
}

/** Listens on a port, trying the ones after it when it is taken. */
async function listen(server: Server, host: string, first: number, tries = 40): Promise<number> {
  for (let port = first; port < first + tries; port += 1) {
    const free = await new Promise<boolean>((resolve, reject) => {
      // Windows keeps some ranges of ports to itself, and refuses them with EACCES.
      const fail = (error: NodeJS.ErrnoException) =>
        error.code === "EADDRINUSE" || error.code === "EACCES" ? resolve(false) : reject(error)
      server.once("error", fail)
      server.listen({ port, host, exclusive: true }, () => {
        server.off("error", fail)
        resolve(true)
      })
    })
    if (free) return port
  }
  throw new Error("No port is free for this lab")
}

/**
 * Opens the door to a running lab.
 * @param options.appPort Port the lab listens on.
 * @param options.key What a visitor must have.
 * @param options.host Address to listen on: this computer, or every network Blitz itself is on.
 * @param options.firstPort Port to use when it is free, so a lab keeps its origin between visits.
 * @param options.onUse Called on each request that is let through.
 */
export async function openLabGateway(options: {
  appPort: number
  key: string
  host: string
  firstPort: number
  onUse: () => void
}): Promise<LabGateway> {
  const { appPort, key, onUse } = options
  let port = 0
  /** Origins Blitz has opened the lab from: this computer's own, and its address on the network for a phone. */
  const blitz = new Set<string>()
  /** Whether a request carries the key. */
  const allowed = (request: IncomingMessage) =>
    sameKey(cookies(request.headers.cookie).find(([name]) => name === cookieName(port))?.[1], key)

  const server = createServer((request, response) => {
    const address = `http://lab${request.url ?? "/"}`
    if (!request.url?.startsWith("/") || !URL.canParse(address))
      return void response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end("That address isn't valid.")
    const url = new URL(address)
    if (url.pathname === `${OWN}/open`) {
      if (!sameKey(url.searchParams.get("key") ?? undefined, key)) return refuse(response)
      const from = originOf(url.searchParams.get("from"))
      if (from) blitz.add(from)
      const theme = /^(dark|light)\.[a-z]{0,12}$/.exec(url.searchParams.get("theme") ?? "")?.[0]
      response.writeHead(302, {
        Location: "/",
        "Cache-Control": "no-store",
        "Set-Cookie": [
          `${cookieName(port)}=${key}; Path=/; HttpOnly; SameSite=Lax`,
          ...(theme ? [`blitz_lab_theme=${theme}; Path=/; SameSite=Lax`] : []),
        ],
      })
      return void response.end()
    }
    if (!allowed(request) || foreign(request)) return refuse(response)
    onUse()
    if (url.pathname === `${OWN}/alive`) return void response.writeHead(204).end()
    if (url.pathname === `${OWN}/bridge.js`) {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache" })
      return void response.end(labBridge([...blitz]))
    }
    const headers = labHeaders(request.headers, appPort)
    // Pages are changed on the way through, so they have to come as plain text.
    const wantsPage = request.method === "GET" && Boolean(request.headers.accept?.includes("text/html"))
    if (wantsPage) delete headers["accept-encoding"]
    const onward = httpRequest(
      { host: LAB_HOST, port: appPort, method: request.method, path: request.url, headers },
      (answer) => {
        const type = answer.headers["content-type"] ?? ""
        const page = wantsPage && type.includes("text/html") && !answer.headers["content-encoding"]
        // Node sends an array as several headers, and each policy in one applies, but its types allow only a string here.
        const policies = framePolicies(answer.headers["content-security-policy"], blitz).join(", ")
        const kept: OutgoingHttpHeaders = { ...answer.headers, "content-security-policy": policies }
        delete kept["x-frame-options"]
        if (page) delete kept["content-length"]
        // A redirect to the lab's own address has to stay at this one.
        if (answer.headers.location)
          kept.location = answer.headers.location.replace(new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${appPort}(?=[/?#]|$)`), "") || "/"
        try {
          response.writeHead(answer.statusCode ?? 502, kept)
        } catch {
          // A status or header that can't be passed on, such as a status of 99.
          return void fail()
        }
        if (page) sendPage(answer, response)
        else answer.pipe(response)
        answer.on("error", () => response.destroy())
      }
    )
    /** Ends a request the lab didn't answer, or answered with something that can't be passed on. */
    function fail(): void {
      onward.destroy()
      if (response.headersSent) return void response.destroy()
      response
        .writeHead(502, { "Content-Type": "text/plain; charset=utf-8" })
        .end("This lab isn't answering. Open it again from Blitz.")
    }
    onward.on("error", fail)
    // It switched to another protocol without being asked to.
    onward.on("upgrade", fail)
    response.on("close", () => onward.destroy())
    request.pipe(onward)
  })

  server.on("upgrade", (request, socket, head) => {
    if (!allowed(request) || foreign(request)) return void socket.destroy()
    onUse()
    const headers = labHeaders(request.headers, appPort)
    const onward = connect(appPort, LAB_HOST, () => {
      const lines = Object.entries(headers).flatMap(([name, value]) =>
        (Array.isArray(value) ? value : [value]).map((item) => `${name}: ${item}`)
      )
      onward.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`)
      if (head.length) onward.write(head)
      socket.pipe(onward).pipe(socket)
    })
    onward.on("error", () => socket.destroy())
    socket.on("error", () => onward.destroy())
    socket.on("close", () => onward.destroy())
  })

  port = await listen(server, options.host, options.firstPort)
  return {
    port,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}

/** Turns away a visitor without the key. */
function refuse(response: ServerResponse): void {
  response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }).end("Open this lab from Blitz.")
}

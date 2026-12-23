/**
 * Tries a lab out the way Blitz opens it, for the agent making it.
 *
 * Starts the lab, loads its page at phone and computer size, saves a picture of
 * each and of its cover for the agent to look at, and lists what is wrong. The
 * pictures need a browser: the one Playwright installs, or Chrome or Edge. The
 * one at computer size is also the lab's cover when it has no other.
 *
 * It runs a copy, because the learner may have the lab open, and two copies
 * can't share a database. With `--serve` it only starts the copy and leaves it
 * running, for the agent to use as the learner would without touching their work.
 *
 * Usage: node --experimental-strip-types scripts/check-lab.ts "<lab folder>" [--serve]
 */
import { randomBytes } from "node:crypto"
import { mkdir, readFile } from "node:fs/promises"
import { networkInterfaces } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { Browser } from "playwright-core"

import { LAB_MANIFEST, parseLabManifest } from "../lib/labs/app.ts"
import { LAB_COVER_FILE, LAB_PICTURES, labCoverType, MAX_LAB_COVER_BYTES, parseLabCover } from "../lib/labs/cover.ts"
import { copyLab } from "../lib/server/labs/app-copy.ts"
import { openLabGateway } from "../lib/server/labs/app-gateway.ts"
import { freePort, LAB_HOST, LabStartError, pageStatus, startLabProcess } from "../lib/server/labs/app-process.ts"
import { isUntrustedLab } from "../lib/server/labs/app-shared.ts"

/** How long a copy started with `--serve` runs if nobody stops it. */
const SERVE_MS = 30 * 60 * 1000

/** The sizes a lab has to work at. */
const SIZES = [
  { name: "phone", width: 390, height: 760, touch: true },
  { name: "computer", width: 1440, height: 830, touch: false },
] as const

const serve = process.argv.includes("--serve")
const folder = resolve(process.argv.slice(2).find((word) => word !== "--serve") ?? ".")
const pictures = join(folder, LAB_PICTURES)
const problems: string[] = []
const notes: string[] = []

/** Opens whichever browser this computer has, or nothing. */
async function openBrowser(): Promise<Browser | undefined> {
  const playwright = await import("playwright-core").catch(() => undefined)
  if (!playwright) return undefined
  for (const options of [{}, { channel: "chrome" }, { channel: "msedge" }]) {
    const browser = await playwright.chromium.launch(options).catch(() => undefined)
    if (browser) return browser
  }
  return undefined
}

/** Finds what is wrong with the cover `lab.json` chose, and returns its art, if that is what it chose. */
async function checkCover(): Promise<{ bytes: Buffer; type: string } | undefined> {
  const value = manifest ? (JSON.parse(await readFile(join(folder, LAB_MANIFEST), "utf8")) as { cover?: unknown }).cover : LAB_COVER_FILE
  const choice = parseLabCover(value)
  if (!choice) return void notes.push(`${LAB_MANIFEST} has no "cover". Choose one, so the lab can be told apart on the Labs page.`)
  if ("problem" in choice) return void problems.push(`cover: ${choice.problem}`)
  if (choice.kind !== "art") return undefined
  const bytes = await readFile(join(folder, choice.file)).catch(() => undefined)
  // Before lab.json is written there may be no cover yet either.
  if (!bytes) return manifest ? void problems.push(`cover: there is no ${choice.file} beside ${LAB_MANIFEST}`) : undefined
  if (bytes.length > MAX_LAB_COVER_BYTES) problems.push(`cover: ${choice.file} is over ${MAX_LAB_COVER_BYTES / 1024 / 1024} MB`)
  const type = labCoverType(choice.file)!
  if (type === "image/svg+xml") {
    const svg = bytes.toString("utf8")
    if (/<text[\s>]/i.test(svg)) problems.push("cover: it has words in it. The title is already underneath, so leave them out.")
    if (/(?:href|src)\s*=\s*["']\s*(?:https?:)?\/\/|url\(\s*["']?\s*(?:https?:)?\/\/|@import/i.test(svg))
      problems.push("cover: it links to something outside the file, which won't be shown")
  }
  return { bytes, type }
}

/** Saves a picture of the cover as the Labs page shows it, on a computer and on a phone. */
async function lookAtCover(browser: Browser, art: { bytes: Buffer; type: string }): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 704, height: 272 }, deviceScaleFactor: 2 })
  const source = `data:${art.type};base64,${art.bytes.toString("base64")}`
  const tile = (width: number, height: number) =>
    `<img src="${source}" style="width:${width}px;height:${height}px;object-fit:cover;border-radius:16px">`
  await page.setContent(`<body style="margin:24px;background:#101010;display:flex;gap:32px">${tile(358, 224)}${tile(224, 224)}</body>`)
  const shown = await page.evaluate(() => {
    const image = document.querySelector("img")!
    return image.decode().then(() => image.naturalWidth / image.naturalHeight, () => 0)
  })
  if (!shown) problems.push('cover: a browser can\'t show it. An SVG needs xmlns="http://www.w3.org/2000/svg" and has to be valid XML.')
  else {
    if (shown < 1.4 || shown > 1.8) problems.push("cover: it should be 640 wide and 400 tall, or the same shape")
    const picture = join(pictures, "cover.png")
    await page.screenshot({ path: picture })
    notes.push(`Look at ${picture}: the cover on a computer, then cropped on a phone`)
  }
  await page.close()
}

/**
 * Loads the lab at each size, saving pictures and noting errors, and looks at its cover.
 * @param address Where a browser gets in, as Blitz does: some things a lab can do alone fail there.
 */
async function look(address: string): Promise<void> {
  const art = await checkCover()
  const browser = await openBrowser()
  if (!browser) return void notes.push("No browser was found, so the page wasn't looked at. Check it another way.")
  await mkdir(pictures, { recursive: true })
  if (art) await lookAtCover(browser, art)
  for (const size of SIZES) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      hasTouch: size.touch,
      colorScheme: "dark",
    })
    const page = await context.newPage()
    const outside = new Set<string>()
    page.on("pageerror", (error) => problems.push(`${size.name}: the page threw "${error.message}"`))
    page.on("request", (request) => {
      const { protocol, hostname } = new URL(request.url())
      if (protocol.startsWith("http") && !["localhost", "127.0.0.1"].includes(hostname)) outside.add(hostname)
    })
    page.on("response", (response) => {
      if (response.status() >= 400 && !response.url().endsWith("/favicon.ico"))
        problems.push(`${size.name}: ${response.request().method()} ${new URL(response.url()).pathname} answered ${response.status()}`)
    })
    await page.goto(address, { waitUntil: "load", timeout: 30_000 })
    await page.evaluate(() => document.documentElement.classList.add("dark"))
    await page.waitForTimeout(1_500)
    const seen = await page.evaluate(() => ({
      over: document.documentElement.scrollWidth - innerWidth,
      text: document.body.innerText.trim().length,
    }))
    if (seen.over > 0) problems.push(`${size.name}: the page is ${seen.over}px wider than the screen`)
    if (!seen.text) problems.push(`${size.name}: the page is empty`)
    for (const host of outside) problems.push(`${size.name}: the page loads something from ${host}, which won't work offline`)
    const picture = join(pictures, `${size.name}.png`)
    await page.screenshot({ path: picture })
    notes.push(`Look at ${picture}`)
    await context.close()
  }
  await browser.close()
}

/** Finds this computer's address on its network, if it has one. */
function networkAddress(): string | undefined {
  return Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address
}

const manifest = await readFile(join(folder, LAB_MANIFEST), "utf8").then(parseLabManifest, () => undefined)
if (manifest === null) problems.push(`${LAB_MANIFEST} isn't valid JSON with a title`)
if (manifest === undefined) notes.push(`There is no ${LAB_MANIFEST} yet, so this used "npm start". Write it once the lab works, then run this again.`)

// Somebody else's code, which only the learner can agree to run.
if (await isUntrustedLab(folder)) {
  console.log(
    "PROBLEM: This lab came from a file someone shared, and the student hasn't agreed to run it. Don't run any of its code. Ask them to open it in Labs and choose Run lab, then stop."
  )
  process.exit(1)
}

const copy = await copyLab(folder)
const lab = await startLabProcess(
  copy.folder,
  manifest?.start ?? "npm start",
  join(dirname(fileURLToPath(import.meta.url)), "run-lab.mjs")
)

/** Stops the copy and deletes it. */
async function finish(): Promise<void> {
  lab.stop()
  await lab.ended
  await copy.remove()
}
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
  process.once(name, () => void finish().finally(() => process.exit(1)))

if (serve) {
  await lab.ready.catch(async (error: Error) => {
    console.log(`PROBLEM: ${error.message}\n\nWhat it printed:\n${lab.log().trim().slice(-3_000)}`)
    await finish()
    process.exit(1)
  })
  console.log(`A copy of the lab is at http://${LAB_HOST}:${lab.port}/. Nothing done there reaches the student's work.`)
  console.log("Stop this command when you have finished. It stops by itself after 30 minutes.")
  await Promise.race([lab.ended, new Promise((resolve) => setTimeout(resolve, SERVE_MS))])
  await finish()
  process.exit(0)
}

const began = Date.now()
try {
  await lab.ready
  const seconds = (Date.now() - began) / 1000
  notes.push(`It answered after ${seconds.toFixed(1)} seconds.`)
  if (seconds > 30) problems.push("It takes too long to start. Do the installing and building beforehand.")
  const address = networkAddress()
  if (address && (await pageStatus(lab.port, address)) !== undefined)
    problems.push("Other people on the network can open it. Listen on $HOST only.")
  const key = randomBytes(24).toString("hex")
  const firstPort = await freePort()
  const gateway = await openLabGateway({ appPort: lab.port, key, host: LAB_HOST, firstPort, onUse: () => undefined })
  try {
    await look(`http://${LAB_HOST}:${gateway.port}/__blitz/open?key=${key}`)
  } finally {
    gateway.close()
  }
} catch (error) {
  problems.push(error instanceof LabStartError ? error.message : `The check itself failed: ${String(error)}`)
}
await finish()

for (const note of notes) console.log(note)
if (problems.length) {
  console.log(`\n${[...new Set(problems)].map((problem) => `PROBLEM: ${problem}`).join("\n")}`)
  const output = lab.log().trim()
  if (output) console.log(`\nWhat it printed:\n${output.slice(-3_000)}`)
  process.exit(1)
}
console.log("\nIt starts and its page loads cleanly. Now use it as the student would.")

/**
 * Tries a lab out the way Blitz opens it, for the agent making it.
 *
 * Starts the lab, loads its page at phone and computer size, saves a picture of
 * each for the agent to look at, and lists what is wrong. The page checks need
 * a browser: the one Playwright installs, or Chrome or Edge.
 *
 * Usage: node --experimental-strip-types scripts/check-lab.ts "<lab folder>"
 */
import { mkdir, readFile } from "node:fs/promises"
import { networkInterfaces } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import type { Browser } from "playwright-core"

import { LAB_MANIFEST, parseLabManifest } from "../lib/labs/app.ts"
import { LabStartError, pageStatus, startLabProcess } from "../lib/server/labs/app-process.ts"

/** The sizes a lab has to work at. */
const SIZES = [
  { name: "phone", width: 390, height: 760, touch: true },
  { name: "computer", width: 1440, height: 830, touch: false },
] as const

const folder = resolve(process.argv[2] ?? ".")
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

/** Loads the lab at each size, saving pictures and noting errors. */
async function look(port: number): Promise<void> {
  const browser = await openBrowser()
  if (!browser) return void notes.push("No browser was found, so the page wasn't looked at. Check it another way.")
  const pictures = join(folder, ".check")
  await mkdir(pictures, { recursive: true })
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
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load", timeout: 30_000 })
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
if (manifest === undefined) notes.push(`There is no ${LAB_MANIFEST} yet, so this used "npm start". Write it once the lab works.`)

const lab = await startLabProcess(
  folder,
  manifest?.start ?? "npm start",
  join(dirname(fileURLToPath(import.meta.url)), "run-lab.mjs")
)
const began = Date.now()
try {
  await lab.ready
  const seconds = (Date.now() - began) / 1000
  notes.push(`It answered after ${seconds.toFixed(1)} seconds.`)
  if (seconds > 30) problems.push("It takes too long to start. Do the installing and building beforehand.")
  const address = networkAddress()
  if (address && (await pageStatus(lab.port, address)) !== undefined)
    problems.push("Other people on the network can open it. Listen on $HOST only.")
  await look(lab.port)
} catch (error) {
  problems.push(error instanceof LabStartError ? error.message : `The check itself failed: ${String(error)}`)
}
lab.stop()
await lab.ended

for (const note of notes) console.log(note)
if (problems.length) {
  console.log(`\n${[...new Set(problems)].map((problem) => `PROBLEM: ${problem}`).join("\n")}`)
  const output = lab.log().trim()
  if (output) console.log(`\nWhat it printed:\n${output.slice(-3_000)}`)
  process.exit(1)
}
console.log("\nIt starts and its page loads cleanly. Now use it as the student would.")

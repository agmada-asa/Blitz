/**
 * Opens a running test host in a headless browser, at Mac or phone size, and
 * saves screenshots and recordings as evidence of a change.
 *
 * `npm run test:host -- shot` uses this for still pages. To test a flow, import
 * `openTestHost` from a short script and drive `page` with Playwright. The
 * address comes from the running host, so a script can't reach a learner's Blitz
 * by mistake, and Blitz doesn't hand an automated browser's pages to the desktop app.
 */

import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { mkdir, readFile, rename, rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { hostPaths } from "./checkout.mjs"
import { samplePath } from "./sample-module.mjs"

const run = promisify(execFile)
const thisCheckout = fileURLToPath(new URL("../..", import.meta.url))

/** Browser settings for each size evidence is taken at. */
const SIZES = {
  mac: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  // For the What's new tour, which shows its screenshots small: a small window, so its text can be read.
  tour: { viewport: { width: 800, height: 500 }, deviceScaleFactor: 1.5 },
}

/** GitHub shows a GIF inline up to this size. */
const MAX_GIF_BYTES = 10 * 1024 * 1024

/**
 * Starts Playwright's own headless browser, or Chrome when that isn't installed.
 * @throws With the install command when neither is available.
 */
async function launchBrowser() {
  const { chromium } = await import("playwright-core")
  try {
    return await chromium.launch()
  } catch (error) {
    if (!/Executable doesn't exist/.test(String(error))) throw error
  }
  try {
    return await chromium.launch({ channel: "chrome" })
  } catch {
    throw new Error("No browser to test with. Run npx playwright-core install chromium-headless-shell, or install Chrome.")
  }
}

/**
 * Opens this checkout's running test host.
 * @param {{
 *   size?: "mac" | "phone" | "tour",
 *   theme?: "dark" | "light",
 *   out?: string,
 *   record?: string,
 *   checkout?: string,
 * }} [options] `out` is where files go, by default the current folder. `record`
 *   names a recording of the whole visit. `checkout` opens another worktree's host.
 * @returns {Promise<{
 *   page: import("playwright-core").Page,
 *   pages: Record<string, string>,
 *   errors: string[],
 *   go: (page: string) => Promise<void>,
 *   settle: () => Promise<void>,
 *   shot: (name: string) => Promise<string>,
 *   close: () => Promise<string[]>,
 * }>} `go` opens a sample page name or a path. `errors` collects console
 *   errors, page crashes, failed Blitz requests and pages that stay busy. `go` and `settle`
 *   wait until the page has loaded; call `settle` after a click that loads
 *   something. `shot` saves `<name>-<size>.png`. `close` returns the recording's files.
 * @throws When no host is running for the checkout.
 */
export async function openTestHost({ size = "mac", theme = "dark", out = ".", record, checkout = thisCheckout } = {}) {
  if (!SIZES[size]) throw new Error(`Unknown size "${size}". Use mac, phone or tour.`)
  const state = await readFile(hostPaths(resolve(checkout)).state, "utf8").then(JSON.parse, () => undefined)
  if (!state?.ready) throw new Error("No test host is running for this checkout. Start one with npm run test:host -- start.")
  const directory = resolve(out)
  await mkdir(directory, { recursive: true })

  const browser = await launchBrowser()
  const context = await browser.newContext({
    ...SIZES[size],
    baseURL: state.url,
    colorScheme: theme,
    ...(record ? { recordVideo: { dir: directory, size: SIZES[size].viewport } } : {}),
  })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)
  /** @type {string[]} */
  const errors = []
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text())
  })
  page.on("response", (response) => {
    if (response.status() >= 500) errors.push(`${response.status()} from ${new URL(response.url()).pathname}`)
  })

  let loads = 0
  page.on("domcontentloaded", () => {
    loads += 1
  })
  /** Runs a step, and says so plainly if it failed because the page never stops reloading. */
  const unlessReloading = async (step) => {
    const before = loads
    try {
      return await step()
    } catch (error) {
      if (loads - before <= 3) throw error
      const { pathname } = new URL(page.url())
      throw new Error(`${pathname} keeps reloading. If your change doesn't cause it, stop the host and start it again.`)
    }
  }

  /** Waits until loading placeholders are gone and fonts and animations have finished. */
  const settle = async () => {
    await page
      .waitForFunction(() => !document.querySelector('[data-slot="skeleton"], [aria-busy="true"]'), undefined, { timeout: 15_000 })
      // A page can be busy for good reason, such as a reply still being written.
      .catch(() => errors.push(`${new URL(page.url()).pathname} was still busy after 15 seconds`))
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    await page.waitForTimeout(500)
  }

  return {
    page,
    pages: state.pages,
    errors,
    go: (target) =>
      unlessReloading(async () => {
        // Development mode compiles a page on its first visit.
        await page.goto(samplePath(target, state.pages), { timeout: 90_000 })
        await settle()
      }),
    settle: () => unlessReloading(settle),
    shot: (name) =>
      unlessReloading(async () => {
        const path = join(directory, `${name}-${size}.png`)
        await page.screenshot({ path })
        return path
      }),
    close: async () => {
      const video = record ? page.video() : undefined
      await context.close()
      const saved = await video?.path()
      await browser.close()
      return saved ? saveRecording(saved, join(directory, `${record}-${size}`)) : []
    },
  }
}

/**
 * Turns a recording into an MP4 to watch and a GIF that shows inline on GitHub.
 * Without ffmpeg the original WebM is kept.
 * @param {string} video The recording Playwright saved.
 * @param {string} base The output path without an extension.
 * @returns {Promise<string[]>} The files written.
 * @throws When ffmpeg fails.
 */
async function saveRecording(video, base) {
  /** Runs ffmpeg over the recording. */
  const convert = (...args) => run("ffmpeg", ["-y", "-loglevel", "error", "-i", video, ...args], { maxBuffer: 16 * 1024 * 1024 })
  try {
    await convert("-pix_fmt", "yuv420p", "-movflags", "+faststart", `${base}.mp4`)
  } catch (error) {
    if (error.code !== "ENOENT") throw error
    await rename(video, `${base}.webm`)
    return [`${base}.webm`]
  }
  await convert(
    "-fs",
    String(MAX_GIF_BYTES),
    "-vf",
    "fps=8,scale='min(960,iw)':-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse",
    `${base}.gif`
  )
  await rm(video)
  return [`${base}.gif`, `${base}.mp4`].filter((path) => existsSync(path))
}

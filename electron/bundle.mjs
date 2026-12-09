/**
 * The self-contained Mac app: a copy of Blitz that `scripts/package-mac.mjs`
 * built ahead of time and put inside `Blitz.app`, for people without Node.js,
 * Git or a checkout.
 *
 * The app's entry point (`electron/bundle-entry.mjs`) copies that build out of
 * the read-only app bundle into the app's data folder and loads `main.mjs`
 * from the copy, so this file's helpers run with the copy as the repository
 * root. They differ from a release under `~/.blitz` in three ways:
 *
 * - Nothing is built on this computer. New versions arrive as signed releases
 *   on GitHub (`./bundle-updates.mjs`), not from `main`.
 * - Its services run on Electron's own Node.js (`ELECTRON_RUN_AS_NODE`), which
 *   a `node` command written into the copy's `bundle-bin` folder starts, so
 *   every place that spawns `node` works without Node.js installed. The same
 *   folder holds the Codex CLI the build ships with, so Codex needs only a
 *   sign-in; Claude Code already comes with the Claude Agent SDK.
 * - The browser bundle was built for the first free local Convex port pair
 *   (`BUNDLE_CONVEX_PORTS`), so the app refuses to start on any other.
 */

import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs"
import { delimiter, join } from "node:path"

/** Written into the bundled build by the packaging script; its presence marks a self-contained app. */
export const BUNDLE_MARKER = ".blitz-bundle.json"

/** The folder in the bundled build whose commands go first on `PATH`. */
export const BUNDLE_BIN = "bundle-bin"

/**
 * The local Convex ports the bundled browser code was built for: the first
 * pair `resolveLocalConvexPorts` picks on a computer that has no Blitz database.
 */
export const BUNDLE_CONVEX_PORTS = { cloud: 3220, site: 3221 }

/**
 * @typedef {{id: string, version: string, commit: string, builtAt: string, arch: string, convexUrl: string, updateFeed?: string}} BundleMetadata
 *   `id` names the build and its copy in the app's data folder. `updateFeed`
 *   is the update service's address for the repository the build came from;
 *   without it the app never checks for updates.
 */

/**
 * Reads the bundle marker from a build.
 * @param {string} root The build's root folder.
 * @returns {BundleMetadata | undefined} The metadata, or nothing when `root` is not a bundled build.
 */
export function readBundle(root) {
  const path = join(root, BUNDLE_MARKER)
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, "utf8"))
}

/**
 * Makes `node` in child processes run this app's Electron as Node.js: writes
 * the `node` command into `bundle-bin` and puts that folder first on `PATH`.
 * `ELECTRON_RUN_AS_NODE` is set only inside that command, never on the app
 * itself, because Electron's own helper processes (the window's renderer,
 * the GPU process) inherit the app's environment and would start as Node.js.
 * Call it after the login shell's environment is loaded, which replaces `PATH`.
 * @param {string} root The bundled build.
 * @param {string} electronPath This app's executable (`process.execPath`).
 * @param {NodeJS.ProcessEnv} [environment] The environment to change; the app's own by default.
 */
export function provideBundledNode(root, electronPath, environment = process.env) {
  const bin = join(root, BUNDLE_BIN)
  mkdirSync(bin, { recursive: true })
  const node = join(bin, "node")
  // Rewritten on every launch, since the app may have moved since the last one.
  const quoted = `'${electronPath.replaceAll("'", `'\\''`)}'`
  writeFileSync(node, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quoted} "$@"\n`)
  chmodSync(node, 0o755)
  environment.PATH = [bin, environment.PATH].filter(Boolean).join(delimiter)
}

/**
 * Checks that the services will use the Convex port the browser code was
 * built for.
 * @param {BundleMetadata} bundle The build's metadata.
 * @param {string} convexUrl The URL the services resolved.
 * @throws When another program holds the port, with what to do about it.
 */
export function assertBundlePorts(bundle, convexUrl) {
  if (new URL(convexUrl).port === new URL(bundle.convexUrl).port) return
  throw new Error(
    `Blitz needs port ${new URL(bundle.convexUrl).port} for its database, and another program is using it. Quit that program or restart your Mac, then open Blitz again.`
  )
}

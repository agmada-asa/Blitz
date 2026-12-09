/**
 * Verifies the self-contained Mac app's helpers in `electron/bundle.mjs`:
 * reading the bundle marker, the `node` command that runs Electron as
 * Node.js, and the check that the database gets the port the build expects.
 */

import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import test from "node:test"
import {
  assertBundlePorts,
  BUNDLE_BIN,
  BUNDLE_MARKER,
  provideBundledNode,
  readBundle,
} from "../electron/bundle.mjs"

/** A bundle's metadata, as the packaging script writes it. */
const metadata = {
  id: "abc1234-20261209170000",
  version: "0.1.0",
  commit: "abc1234",
  builtAt: "2026-12-09T17:00:00.000Z",
  arch: "x64",
  convexUrl: "http://127.0.0.1:3220",
}

test("reads the bundle marker, and nothing from an ordinary checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-bundle-"))
  try {
    assert.equal(readBundle(root), undefined)
    await writeFile(join(root, BUNDLE_MARKER), JSON.stringify(metadata))
    assert.deepEqual(readBundle(root), metadata)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("puts a node command first on PATH that runs the given executable as Node.js", async () => {
  const root = await mkdtemp(join(tmpdir(), "blitz-bundle-"))
  try {
    const environment: NodeJS.ProcessEnv = { ...process.env, PATH: "/usr/bin:/bin" }
    // Stands in for Electron: a Node.js that reports whether it was asked to run as Node.js.
    provideBundledNode(root, process.execPath, environment)
    const bin = join(root, BUNDLE_BIN)
    assert.equal(environment.PATH, [bin, "/usr/bin:/bin"].join(delimiter))
    assert.equal(environment.ELECTRON_RUN_AS_NODE, undefined)
    assert.ok((await stat(join(bin, "node"))).mode & 0o100)
    const output = execFileSync(
      join(bin, "node"),
      ["-e", "process.stdout.write(process.env.ELECTRON_RUN_AS_NODE ?? '')"],
      { encoding: "utf8" }
    )
    assert.equal(output, "1")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("accepts the port the build expects and explains any other", () => {
  assert.doesNotThrow(() => assertBundlePorts(metadata, "http://127.0.0.1:3220"))
  assert.throws(() => assertBundlePorts(metadata, "http://127.0.0.1:3222"), /port 3220/)
})

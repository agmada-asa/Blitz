/** Checks how Blitz tells a finished speech setup from an old or unfinished one, on each kind of computer. */

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import { hasSpeechPackages } from "../lib/speech-status.ts"

/** The list the installed speech package asks for. */
const requirements = readFileSync(
  new URL("../node_modules/voice-engines/requirements.txt", import.meta.url),
  "utf8"
)
/** What pip leaves behind for the packages every computer needs, amid others and their code. */
const everywhere = ["certifi", "certifi-2026.7.22.dist-info", "kokoro_onnx-0.6.1.dist-info", "numpy-2.4.6.dist-info"]
/** The same for the ones only Apple silicon Macs use. */
const appleSilicon = [
  "mlx_whisper-0.4.3.dist-info",
  "mlx_audio-0.6.4.dist-info",
  "misaki-0.9.4.dist-info",
  "torch-2.15.0.dist-info",
]

test("a finished setup is recognised, with Apple silicon's packages only wanted there", () => {
  assert.equal(hasSpeechPackages(requirements, [...everywhere, ...appleSilicon], true), true)
  assert.equal(hasSpeechPackages(requirements, everywhere, false), true)
  assert.equal(hasSpeechPackages(requirements, everywhere, true), false)
})

test("a setup that stopped part way, or was made for an older Blitz, isn't ready", () => {
  assert.equal(hasSpeechPackages(requirements, [], false), false)
  assert.equal(hasSpeechPackages(requirements, ["kokoro_onnx-0.6.1.dist-info"], false), false)
  assert.equal(
    hasSpeechPackages(requirements, ["certifi-2026.7.22.dist-info", "kokoro_onnx-0.5.0.dist-info"], false),
    false
  )
})

test("a package kept below a version isn't ready at that version or later", () => {
  const ready = (version: string) =>
    hasSpeechPackages("torch<2.16; platform_machine == 'arm64'\n", [`torch-${version}.dist-info`], true)
  assert.deepEqual(["2.9.1", "2.15.0", "2.16.0", "2.16.1", "3.0"].map(ready), [true, true, false, false, false])
})

test("package names match however they're spelled, and comments ask for nothing", () => {
  assert.equal(hasSpeechPackages("# speech\n\nSome.Thing[extra]==1.0\n", ["some_thing-1.0.dist-info"], true), true)
})

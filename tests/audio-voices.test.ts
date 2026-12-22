/** Verifies which voices are used before and after the learner chooses a narrator. */

import assert from "node:assert/strict"
import test from "node:test"

import { resolveAudioVoices } from "../lib/kokoro-voices.ts"

test("nothing chosen yet uses the default voice for everything", () => {
  assert.deepEqual(resolveAudioVoices(null), { voiceIds: ["af_heart"], narratorVoiceId: "af_heart" })
})

test("hosts saved before narrators existed keep the first host reading aloud", () => {
  assert.equal(resolveAudioVoices({ voiceIds: ["am_puck", "af_bella"] }).narratorVoiceId, "am_puck")
})

test("a chosen narrator doesn't depend on the hosts", () => {
  assert.deepEqual(resolveAudioVoices({ voiceIds: ["am_puck"], narratorVoiceId: "af_nicole" }), {
    voiceIds: ["am_puck"],
    narratorVoiceId: "af_nicole",
  })
})

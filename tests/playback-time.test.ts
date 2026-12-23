/** Checks how playback times are written and spoken. */
import assert from "node:assert/strict"
import test from "node:test"

import { formatPlaybackTime, spokenPlaybackTime } from "../lib/playback-time.ts"

test("playback times show hours only when there are some", () => {
  assert.equal(formatPlaybackTime(309.9), "5:09")
  assert.equal(formatPlaybackTime(4312), "1:11:52")
  // The length isn't known until the recording's details load.
  assert.equal(formatPlaybackTime(Number.NaN), "0:00")
  assert.equal(formatPlaybackTime(-1), "0:00")
})

test("playback times are read out in words", () => {
  assert.equal(spokenPlaybackTime(3661), "1 hour 1 minute 1 second")
  assert.equal(spokenPlaybackTime(120), "2 minutes")
  assert.equal(spokenPlaybackTime(0), "0 seconds")
})

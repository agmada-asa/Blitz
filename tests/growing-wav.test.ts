/** Checks that a recording can be played part-way through being made, and ends up as the same audio. */

import assert from "node:assert/strict"
import { mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test, type TestContext } from "node:test"

import { GrowingWav, readPcmWav, WAV_HEADER_BYTES, wavHeaderThrough } from "../lib/server/growing-wav.ts"
import { handOff } from "../lib/server/hand-off.ts"
import { encodePcm16Wav } from "../lib/speech-wav.ts"

/** One second of a constant sample at 100 samples a second, so lengths are easy to read. */
function second(value: number, rate = 100): Uint8Array {
  return encodePcm16Wav(new Float32Array(rate).fill(value), rate)
}

/** Makes a folder that is removed after the test, and a way to save chunks in it. */
async function workspace(context: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "blitz-growing-wav-"))
  context.after(() => rm(folder, { recursive: true, force: true }))
  return {
    path: (name: string) => join(folder, name),
    chunk: async (bytes: Uint8Array) => {
      const path = join(folder, "chunk.wav")
      await writeFile(path, bytes)
      return path
    },
  }
}

/** Reads a recording as a listener is served it: the header for a length, then the bytes up to there. */
async function copyThrough(path: string, audioBytes: number): Promise<Buffer> {
  const file = await open(path, "r")
  try {
    const header = await wavHeaderThrough(file, audioBytes)
    return Buffer.concat([header, (await readFile(path)).subarray(WAV_HEADER_BYTES, WAV_HEADER_BYTES + audioBytes)])
  } finally {
    await file.close()
  }
}

test("an early copy is a complete WAV, and the start of the finished one", async (context) => {
  const { path, chunk } = await workspace(context)
  const wav = await GrowingWav.create(path("making.wav"))
  assert.equal(await wav.append(await chunk(second(0.25))), 1)
  const bytes = wav.bytes
  const early = await copyThrough(path("making.wav"), bytes)
  assert.equal(early.readUInt32LE(4), early.length - 8)
  assert.equal(readPcmWav(early).audio.length, 200)
  assert.deepEqual(readPcmWav(early).format, { channels: 1, rate: 100, bits: 16 })

  assert.equal(await wav.append(await chunk(second(0.5))), 1)
  assert.equal(wav.seconds, 2)
  await wav.finish(path("episode.wav"))
  const finished = await readFile(path("episode.wav"))
  assert.equal(finished.readUInt32LE(40), 400)
  assert.equal(finished.length, WAV_HEADER_BYTES + 400)
  assert.deepEqual(readPcmWav(finished).audio.subarray(0, 200), readPcmWav(early).audio)
  // A listener who started on the early copy can keep using it after the rename.
  assert.deepEqual(await copyThrough(path("episode.wav"), bytes), early)
  await assert.rejects(readFile(path("making.wav")), /ENOENT/)
})

test("asking for audio that isn't there yet, or part of a sample, is refused", async (context) => {
  const { path, chunk } = await workspace(context)
  const wav = await GrowingWav.create(path("making.wav"))
  await assert.rejects(copyThrough(path("making.wav"), 2), /not ready/)
  await wav.append(await chunk(second(0.5)))
  for (const bytes of [202, 101, 0, -2, Number.NaN])
    await assert.rejects(copyThrough(path("making.wav"), bytes), /not ready/)
  await wav.close()
})

test("chunks that can't be joined are refused without harming what is there", async (context) => {
  const { path, chunk } = await workspace(context)
  const wav = await GrowingWav.create(path("making.wav"))
  await assert.rejects(wav.finish(path("episode.wav")), /no audio/)
  await wav.append(await chunk(second(0.5)))
  await assert.rejects(wav.append(await chunk(second(0.5, 200))), /different audio formats/)
  await assert.rejects(wav.append(await chunk(encodePcm16Wav(new Float32Array(0), 100))), /empty/)
  await assert.rejects(wav.append(await chunk(new TextEncoder().encode("not audio"))), /not a WAV/)
  assert.equal(wav.seconds, 1)
  assert.equal(readPcmWav(await copyThrough(path("making.wav"), wav.bytes)).audio.length, 200)
  await wav.close()
})

test("the audio is found behind other chunks in the file", () => {
  const plain = Buffer.from(second(0.5))
  const note = Buffer.from("LIST\x03\x00\x00\x00abc\x00", "latin1")
  const file = Buffer.concat([plain.subarray(0, 36), note, plain.subarray(36)])
  assert.deepEqual(readPcmWav(file).audio, plain.subarray(44))
})

test("a producer works ahead, and what it made before failing is still used", async () => {
  let made = 0
  const items = handOff<number>(async (handOver) => {
    for (const item of [1, 2, 3]) {
      handOver(item)
      made = item
    }
    await Promise.resolve()
    throw new Error("section 4 failed")
  })
  assert.equal(made, 3)
  const seen: number[] = []
  await assert.rejects(async () => {
    for await (const item of items) {
      seen.push(item)
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
  }, /section 4 failed/)
  assert.deepEqual(seen, [1, 2, 3])
})

test("a consumer waits for items that come later, and ends with the producer", async () => {
  const items = handOff<string>(async (handOver) => {
    for (const item of ["a", "b"]) {
      await new Promise((resolve) => setTimeout(resolve, 2))
      handOver(item)
    }
  })
  const seen: string[] = []
  for await (const item of items) seen.push(item)
  assert.deepEqual(seen, ["a", "b"])
})

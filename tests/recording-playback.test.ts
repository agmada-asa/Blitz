/** Checks playback of a podcast that grows while it is heard, with an element driven by hand. */

import assert from "node:assert/strict"
import test from "node:test"

import { bindListeningProgress } from "../lib/client/listening-progress.ts"
import { RecordingPlayback, type RecordingCopy } from "../lib/client/recording-playback.ts"

/** An `<audio>` stand-in that loads, seeks and ends only when told to. */
class FakeAudio extends EventTarget {
  paused = true
  currentTime = 0
  duration = Number.NaN
  readyState = 0
  error: unknown = null
  plays = 0
  private url = ""

  constructor(copy: RecordingCopy) {
    super()
    this.url = copy.url
    this.duration = copy.seconds
    this.readyState = 1
  }

  get ended(): boolean {
    return this.currentTime >= this.duration
  }

  /** Finishes a seek, which browsers follow with `ended` when it went to the end, even if paused. */
  settle(): void {
    this.emit("seeked")
    if (this.ended) this.emit("ended")
  }

  get src(): string {
    return this.url
  }

  /** A new address empties the element and puts it back to the start, like a browser. */
  set src(url: string) {
    this.url = url
    this.paused = true
    this.error = null
    this.currentTime = 0
    this.duration = Number.NaN
    this.readyState = 0
    this.emit("timeupdate")
  }

  play(): Promise<void> {
    this.plays += 1
    this.paused = false
    return Promise.resolve()
  }

  pause(): void {
    this.paused = true
    this.emit("pause")
  }

  emit(type: string): void {
    this.dispatchEvent(new Event(type))
  }

  /** Finishes loading, then any seek that loading led to. */
  load(seconds: number): void {
    this.duration = seconds
    this.readyState = 1
    this.emit("loadedmetadata")
    this.settle()
  }

  /** Plays through to the end. */
  end(): void {
    this.currentTime = this.duration
    this.emit("timeupdate")
    this.paused = true
    this.emit("pause")
    this.emit("ended")
  }
}

/** A copy of the same recording at some length. */
function copy(seconds: number, final = false): RecordingCopy {
  return { url: `/file?through=${seconds}`, seconds, final }
}

/** Starts playback of a copy, recording when it says it is waiting for more. */
function setUp(first: RecordingCopy) {
  const audio = new FakeAudio(first)
  const held: boolean[] = []
  const playback = new RecordingPlayback(audio as unknown as HTMLAudioElement, first, (value) => held.push(value))
  return { audio, held, playback }
}

test("playback carries on into a longer copy from the same place", () => {
  const { audio, held, playback } = setUp(copy(30))
  playback.play()
  playback.update(copy(90))
  assert.equal(audio.src, "/file?through=30", "the copy playing is left alone until it runs out")
  audio.end()
  assert.equal(audio.src, "/file?through=90")
  assert.equal(audio.paused, false)
  assert.equal(playback.steady, false)
  audio.load(90)
  assert.equal(audio.currentTime, 30)
  assert.equal(playback.steady, true)
  assert.deepEqual(held, [])
})

test("playback that catches up waits, then goes on by itself", () => {
  const { audio, held, playback } = setUp(copy(30))
  playback.play()
  audio.end()
  assert.deepEqual(held, [true])
  playback.update(copy(30))
  assert.deepEqual(held, [true], "nothing new yet")
  playback.update(copy(60))
  assert.deepEqual(held, [true, false])
  audio.load(60)
  assert.equal(audio.currentTime, 30)
  assert.equal(audio.paused, false)
})

test("pausing while it waits means it stays paused, and play picks it up again", () => {
  const { audio, held, playback } = setUp(copy(30))
  playback.play()
  audio.end()
  playback.pause()
  playback.update(copy(60))
  assert.equal(audio.src, "/file?through=30")
  assert.equal(audio.paused, true)
  playback.play()
  audio.load(60)
  assert.equal(audio.currentTime, 30, "not back at the start")
  assert.deepEqual(held, [true, false])
})

test("the end of the finished recording is the end", () => {
  const { audio, held, playback } = setUp(copy(30))
  playback.play()
  playback.update(copy(60, true))
  assert.equal(playback.whole, false)
  audio.end()
  audio.load(60)
  assert.equal(playback.whole, true)
  audio.end()
  assert.equal(audio.src, "/file?through=60")
  assert.equal(audio.paused, true)
  assert.deepEqual(held, [])
})

test("waiting ends when the podcast stops being made with nothing more to play", () => {
  const { audio, held, playback } = setUp(copy(30))
  playback.play()
  audio.end()
  playback.update(copy(30, true))
  assert.deepEqual(held, [true, false])
  assert.equal(audio.paused, true)
  assert.equal(playback.whole, true)
})

test("seeking reaches audio made since the copy in the element, and no further", () => {
  const { audio, playback } = setUp(copy(30))
  playback.seek(20)
  assert.equal(audio.currentTime, 20)
  assert.equal(audio.src, "/file?through=30")
  playback.update(copy(90))
  playback.seek(500)
  audio.load(90)
  assert.equal(audio.currentTime, 90)
  assert.equal(audio.paused, true, "a paused recording stays paused")
  playback.play()
  assert.equal(audio.paused, true, "there is nothing past the end to play yet")
  playback.seek(10)
  assert.equal(audio.currentTime, 10)
  assert.equal(audio.paused, false, "it was waiting to play")
})

test("a seek while the next copy loads replaces where it was going", () => {
  const { audio, playback } = setUp(copy(30))
  playback.play()
  playback.update(copy(90))
  audio.end()
  playback.seek(12)
  audio.load(90)
  assert.equal(audio.currentTime, 12)
})

test("play after an error goes back to where the listener was", () => {
  const { audio, playback } = setUp(copy(60, true))
  playback.play()
  audio.currentTime = 42
  audio.emit("timeupdate")
  audio.error = { code: 2 }
  audio.currentTime = 0
  playback.play()
  audio.load(60)
  assert.equal(audio.currentTime, 42)
})

test("a paused recording moved to its end stays paused when there is more", () => {
  const { audio, held, playback } = setUp(copy(30))
  playback.seek(30)
  audio.settle()
  playback.update(copy(60))
  assert.equal(audio.src, "/file?through=30")
  playback.seek(60)
  audio.load(60)
  playback.update(copy(90))
  assert.equal(audio.src, "/file?through=60")
  assert.equal(audio.plays, 0)
  assert.deepEqual(held, [])
  playback.play()
  audio.load(90)
  assert.equal(audio.currentTime, 60, "play then goes on from there")
  assert.equal(audio.paused, false)
})

test("a pause from outside the page is kept, and so is moving to the end while playing", () => {
  const { audio, held, playback } = setUp(copy(30))
  playback.play()
  audio.currentTime = 10
  audio.pause()
  playback.seek(30)
  audio.settle()
  assert.deepEqual(held, [])
  playback.seek(5)
  playback.play()
  playback.seek(30)
  audio.settle()
  assert.deepEqual(held, [true])
})

test("a seek after an error is where play starts again", () => {
  const { audio, playback } = setUp(copy(600, true))
  playback.play()
  audio.currentTime = 42
  audio.emit("timeupdate")
  audio.error = { code: 2 }
  playback.seek(300)
  assert.equal(audio.src, "/file?through=600")
  playback.play()
  audio.load(600)
  assert.equal(audio.currentTime, 300)
})

/** Saves the position of a playback under "key", starting from what is there. */
function saveProgress(audio: FakeAudio, playback: RecordingPlayback, saved: Map<string, string>, seen: number[] = []) {
  return bindListeningProgress({
    audio: audio as unknown as HTMLAudioElement,
    storage: {
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
      removeItem: (key) => void saved.delete(key),
    },
    key: "key",
    onPosition: (seconds) => seen.push(seconds),
    playback,
  })
}

test("when the file fails to load, play goes to the saved position unless another was chosen", () => {
  for (const [sought, expected] of [
    [undefined, 42],
    [300, 300],
  ] as const) {
    const { audio, playback } = setUp(copy(600, true))
    audio.readyState = 0
    saveProgress(audio, playback, new Map([["key", "42"]]))
    audio.error = { code: 2 }
    if (sought !== undefined) playback.seek(sought)
    playback.play()
    audio.load(600)
    assert.equal(audio.currentTime, expected)
  }
})

test("running off a copy into the finished file isn't finishing", () => {
  const { audio, playback } = setUp(copy(300))
  const saved = new Map<string, string>()
  const seen: number[] = []
  saveProgress(audio, playback, saved, seen)
  playback.play()
  playback.update(copy(900, true))
  seen.length = 0
  audio.end()
  assert.equal(audio.src, "/file?through=900")
  assert.equal(saved.get("key"), "300")
  assert.deepEqual(seen, [], "the start of the new file isn't shown as the position")
  audio.load(900)
  audio.end()
  assert.equal(saved.has("key"), false)
})

test("moving to a longer copy never loses the saved position", () => {
  const { audio, playback } = setUp(copy(30))
  const saved = new Map<string, string>([["key", "30"]])
  const progress = saveProgress(audio, playback, saved)
  assert.equal(audio.currentTime, 30, "a place saved at the end of what there was is still a place")
  playback.play()
  assert.equal(saved.get("key"), "30")
  playback.update(copy(60, true))
  assert.equal(saved.get("key"), "30", "the new copy starts from zero, which isn't the listener's place")
  audio.load(60)
  audio.currentTime = 45
  audio.emit("timeupdate")
  assert.equal(saved.get("key"), "45")
  audio.end()
  assert.equal(saved.has("key"), false, "finishing clears it")
  progress.dispose()
  playback.dispose()
})

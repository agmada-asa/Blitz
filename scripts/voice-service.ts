/**
 * Loopback-only microphone service. It owns the sockets, the private turn log and one listener per
 * connection (speech and turn detection, from `voice-engines`); `voice-turns.ts` owns the turn rules and
 * `voice-order.ts` the order things are heard in. The app's own routes transcribe and speak, so the models
 * are loaded once.
 *
 * While a reply is read aloud the browser says which pieces it plays and when. The listener compares the
 * microphone with those pieces' audio, so the reply coming back through the speaker is never taken for the
 * learner.
 */
import { createServer } from "node:http"
import { execFileSync } from "node:child_process"
import { mkdir, rename, appendFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { installListener, Listener, pcmOf } from "voice-engines"
import { WebSocketServer, WebSocket } from "ws"
import { ArrivalOrder } from "./voice-order.ts"
import { VoiceTurns } from "./voice-turns.ts"

const appPort = Number(process.env.BLITZ_PORT ?? 3007)
const port = Number(process.env.BLITZ_VOICE_PORT ?? appPort + 100)
const appOrigin = `http://127.0.0.1:${process.env.BLITZ_PORT ?? 3007}`
// macOS paths on purpose: voice input needs an Apple silicon Mac, and the warm-up
// check stops it elsewhere before these are used. Read-aloud's paths are in lib/server/speech.ts.
/** Where the private turn log is kept; a test host has its own, so testing never adds to the learner's. */
const directory = process.env.BLITZ_VOICE_DIR?.trim() || join(homedir(), "Library", "Application Support", "Blitz", "voice")
const python = process.env.BLITZ_KOKORO_PYTHON || join(process.env.BLITZ_KOKORO_DIR || join(homedir(), "Library", "Application Support", "Blitz", "kokoro"), "venv", "bin", "python3")
/** Most microphone audio held back while a turn's final words are transcribed: 30 seconds of small frames. */
const MAX_HELD_FRAMES = 1000
const origins = new Set((process.env.BLITZ_VOICE_ORIGINS || `http://localhost:${appPort},http://127.0.0.1:${appPort}`).split(",").map(x => x.trim()))
try {
  const status = JSON.parse(execFileSync("tailscale", ["status", "--json"], { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] }))
  const host = status.Self?.DNSName?.replace(/\.$/, "")
  if (host) origins.add(`https://${host}:${process.env.BLITZ_VOICE_HTTPS_PORT || 8443}`)
} catch { /* Optional tailnet access; localhost works without this CLI. */ }
const server = createServer((_request, response) => { response.writeHead(200); response.end("ready") })
const sockets = new WebSocketServer({ noServer: true, maxPayload: 32000 })
server.on("upgrade", (request, socket, head) => {
  if (request.url !== "/voice" || !origins.has(request.headers.origin || "") || sockets.clients.size >= 2) {
    socket.destroy()
    return
  }
  sockets.handleUpgrade(request, socket, head, ws => sockets.emit("connection", ws, request))
})
let models: Promise<string> | undefined

/** Downloads the turn detection models once per service lifetime; a failed download is tried again next time. */
function listeningModels(): Promise<string> {
  return (models ??= installListener().catch(() => {
    models = undefined
    throw new Error("Turn detection models could not be downloaded. Try again.")
  }))
}

/** Encodes streamed PCM16 as a mono 16 kHz WAV for the existing transcription route. */
function wav(pcm: Buffer): Buffer {
  const header = Buffer.alloc(44)
  header.write("RIFF"); header.writeUInt32LE(pcm.length + 36, 4); header.write("WAVEfmt ", 8)
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22)
  header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28)
  header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34)
  header.write("data", 36); header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

let logging = Promise.resolve()
/** Serializes bounded private logs, including the words explicitly requested by the owner. */
function log(value: object): void {
  logging = logging.then(async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const path = join(directory, "turns.jsonl")
    if (((await stat(path).catch(() => null))?.size ?? 0) > 10 * 1024 * 1024) {
      await rename(path, path + ".previous")
    }
    await appendFile(path, JSON.stringify({ at: new Date().toISOString(), ...value }) + "\n", { mode: 0o600 })
  }).catch(error => console.error("Voice log failed", error))
}

sockets.on("connection", socket => {
  let listener: Listener | undefined
  let started = false
  let prompt = ""
  let closed = false
  /** The last piece announced before playback stopped; none up to it plays any more. */
  let stoppedThrough = 0
  /** When the microphone was muted, or its silence last filled in, by the clock; undefined while it's on. */
  let mutedAt: number | undefined
  const lifetime = new AbortController()
  // A session ends after 30 minutes without microphone audio, such as left muted; audio restarts the clock.
  const limit = setTimeout(() => socket.close(1000, "Voice ended after 30 minutes without the microphone."), 30 * 60_000)

  /** Sends one protocol message only while the owning connection is live. */
  function send(value: object): void { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(value)) }
  /** Reports recoverable errors and closes the microphone connection. */
  function fail(error: unknown): void {
    send({ type: "error", message: error instanceof Error ? error.message : "Voice failed. Reconnect." })
    socket.close()
  }
  /** Sends a snapshot of speech to the app without saving raw audio beyond the request. */
  async function post<T>(pcm: Buffer, context: string, query = ""): Promise<T> {
    // The models read the end of the prompt most closely, so the words just dictated go last.
    // The route keeps only the first 2000 characters, so trim the vocabulary rather than the context.
    const vocabulary = context ? prompt.slice(-Math.max(0, 1999 - context.length)) + "\n" + context : prompt
    const response = await fetch(appOrigin + "/api/audio/transcribe" + query, {
      method: "POST", body: new Uint8Array(wav(pcm)), signal: lifetime.signal,
      headers: { "x-voice-vocabulary": encodeURIComponent(vocabulary.slice(-2000).toWellFormed()) },
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error || "Transcription failed.")
    return result
  }
  // Muting resets the turn, so a transcript still in flight is dropped rather than sent later.
  const turns = new VoiceTurns({
    transcribe: async (pcm, context = "") => (await post<{ text: string }>(pcm, context)).text,
    caption: (pcm, context = "") => post<{ text: string; live: boolean }>(pcm, context, "?caption=1"),
    clean: (pcm, from) => listener?.clean(pcm, from).audio ?? pcm,
    echoed: (text, from) => listener?.echoed(text, from) ?? false,
    send, log, fail,
    endTurn: () => listener?.endTurn(),
    closed: () => closed,
  })

  /**
   * Microphone audio and playback messages, held while a turn's final words are transcribed. Dictation is over
   * once those are asked for; in conversation the learner may already be talking again.
   */
  const arrivals = new ArrivalOrder(
    frame => { if (turns.audio(frame)) listener?.audio(frame) },
    () => turns.transcribing && turns.mode === "voice",
    MAX_HELD_FRAMES
  )

  /**
   * Stands in for the audio a muted browser doesn't send, as silence. The listener places the reply's audio on the
   * microphone's own clock, so without this a reply still playing would look out of step after unmuting.
   */
  function passMutedTime(): void {
    if (mutedAt === undefined || !listener) return
    const now = Date.now()
    // Half a minute outlasts any one piece of a reply, so a longer gap adds nothing.
    const silence = Buffer.alloc(Math.min(30_000, now - mutedAt) * 32)
    mutedAt = now
    if (silence.length && turns.audio(silence)) listener.audio(silence)
  }

  /** Fetches a piece of the reply, which the browser has asked for too, so its echo can be recognised. */
  async function fetchPiece(id: number, text: string, voiceId: string): Promise<void> {
    const response = await fetch(appOrigin + "/api/audio/speech", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, voiceId }), signal: lifetime.signal,
    })
    if (response.ok) listener?.reply(id, pcmOf(Buffer.from(await response.arrayBuffer())))
  }

  /** Asks the app to load the speech models, waiting out a first download that takes longer than one request may. */
  async function warmModels(): Promise<Response> {
    for (;;) {
      try {
        return await fetch(appOrigin + "/api/audio/transcribe?warm=1", { method: "POST", signal: lifetime.signal })
      } catch (error) {
        // `fetch` gives up on a reply after five minutes; the app is still downloading, and asking again joins it.
        const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined
        if (cause?.code !== "UND_ERR_HEADERS_TIMEOUT") throw error
      }
    }
  }

  /** Starts listening once both the models and the app are ready. */
  async function start(mode: "voice" | "dictate"): Promise<void> {
    const warm = await warmModels()
    if (!warm.ok) {
      // A 503 says why, e.g. that this computer can't run voice input at all.
      const reason = warm.status === 503 ? await warm.json().then(body => body?.error, () => undefined) : undefined
      throw new Error(typeof reason === "string" && reason ? reason : "Speech isn't ready. Try again in a moment.")
    }
    // Both modes listen with Silero and Smart Turn: voice mode to end turns, dictation to
    // commit segments so live captions and the final words stay quick on long dictations.
    const dir = await listeningModels()
    if (closed) return
    listener = new Listener({
      python, dir,
      on: {
        ready: () => send({ type: "ready" }),
        failed: () => fail(new Error("Listening stopped. Reconnect.")),
        // Hearing the learner only turns a reply down; the turn logic stops it once it has caught real
        // words, so noise or a voice across the room never cuts the reply off.
        speech: (at, since) => { if (turns.speech(at, since) && mode === "voice") send({ type: "state", state: "hearing" }) },
        pause: () => turns.pause(),
        over: () => { if (mode === "voice") void turns.take(); else turns.commit() },
        aside: () => { turns.ignore(); log({ echo: true, mode }) },
        judged: ({ ms, silenceMs }) => log({ detectionMs: ms, silenceMs, mode }),
      },
    })
  }

  socket.on("message", (data, binary) => {
    if (binary) {
      limit.refresh()
      if (!listener) return
      arrivals.add(Buffer.from(data as Buffer))
      return
    }
    try {
      const message = JSON.parse(data.toString())
      if (message.type === "reset") {
        turns.reset()
        arrivals.silence()
        passMutedTime()
        mutedAt = message.muted === true ? mutedAt ?? Date.now() : undefined
      }
      if (message.type === "start" && !started) {
        started = true
        const mode = turns.mode = message.mode === "voice" ? "voice" : "dictate"
        prompt = typeof message.prompt === "string" ? message.prompt.slice(-2000) : ""
        void start(mode).catch(fail)
      }
      // Dictation opens the microphone before the models are ready; what it heard meanwhile comes next.
      if (message.type === "held" && turns.mode === "dictate" && Number.isInteger(message.samples) && message.samples > 0)
        turns.heldBack(message.samples)
      if (message.type === "stop" && turns.mode === "dictate") void turns.take()
      if (message.type === "piece" && Number.isInteger(message.id) && typeof message.text === "string" && typeof message.voiceId === "string") {
        listener?.says(message.id, message.text)
        // Without its audio a piece's echo is told by its words alone, and the conversation still works.
        void fetchPiece(message.id, message.text, message.voiceId).catch(() => undefined)
      }
      if (message.type === "playing" && Number.isInteger(message.id)) {
        // Placed on the mic's clock now, in order with its audio, even if the piece's own audio is still on its
        // way: waiting for it would line the echo up late, and the reply's first words would pass for the learner's.
        arrivals.add(() => {
          if (message.id <= stoppedThrough) return
          passMutedTime()
          listener?.playing(message.id)
        })
      }
      if (message.type === "quiet" && Number.isInteger(message.through)) {
        stoppedThrough = message.through
        arrivals.add(() => { passMutedTime(); listener?.quiet() })
      }
      if (message.type === "reply" && typeof message.text === "string")
        log({ reply: message.text.slice(0, 24000), mode: turns.mode })
      if (message.type === "timing" && Number.isFinite(message.heardMs) && Number.isFinite(message.synthesisMs))
        log({ heardMs: message.heardMs, synthesisMs: message.synthesisMs, mode: turns.mode })
    } catch { fail(new Error("Invalid voice message.")) }
  })
  socket.on("error", () => socket.close())
  socket.on("close", () => {
    closed = true; clearTimeout(limit)
    lifetime.abort(); listener?.close(); turns.clear()
  })
})
server.listen(port, "127.0.0.1", () => console.log(`Voice service listening on loopback port ${port}`))
/** Closes sockets and children when the supervisor stops the service. */
function shutdown(): void { for (const socket of sockets.clients) socket.close(); server.close(); setTimeout(() => process.exit(), 1000).unref() }
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)

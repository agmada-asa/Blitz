/**
 * A WAV file that can be played while it is still being made. Each speech chunk
 * is added to the end of one file, so the audio heard early on is the same bytes,
 * at the same times, as the finished recording.
 *
 * A WAV states its length in its first 44 bytes, so a listener is given the file
 * "as it was" after some number of audio bytes: a header written for that length
 * (`wavHeaderThrough`), then the bytes up to there. Every such copy is a complete
 * file, which any browser can play and seek in.
 */

import { promises as fs } from "node:fs"

/** Bytes before the audio in every file made here, and in every file `join-wav.py` makes. */
export const WAV_HEADER_BYTES = 44

/** The largest audio a WAV's 32-bit sizes can describe, about 24 hours of speech. */
const MAX_AUDIO_BYTES = 0xffffffff - WAV_HEADER_BYTES

/** How the samples are stored. Chunks can only be joined when these match. */
type PcmFormat = { channels: number; rate: number; bits: number }

/** Writes the 44-byte header of a PCM WAV holding `audioBytes` of audio. */
function wavHeader({ channels, rate, bits }: PcmFormat, audioBytes: number): Buffer {
  const frameBytes = (channels * bits) / 8
  const header = Buffer.alloc(WAV_HEADER_BYTES)
  header.write("RIFF", 0, "latin1")
  header.writeUInt32LE(WAV_HEADER_BYTES - 8 + audioBytes, 4)
  header.write("WAVEfmt ", 8, "latin1")
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * frameBytes, 28)
  header.writeUInt16LE(frameBytes, 32)
  header.writeUInt16LE(bits, 34)
  header.write("data", 36, "latin1")
  header.writeUInt32LE(audioBytes, 40)
  return header
}

/**
 * Finds the format and audio of a PCM WAV, passing over any other chunks.
 * @throws When it isn't a PCM WAV or holds no audio.
 */
export function readPcmWav(file: Buffer): { format: PcmFormat; audio: Buffer } {
  if (file.toString("latin1", 0, 4) !== "RIFF" || file.toString("latin1", 8, 12) !== "WAVE")
    throw new Error("The generated speech is not a WAV file")
  let format: PcmFormat | undefined
  for (let at = 12; at + 8 <= file.length; ) {
    const name = file.toString("latin1", at, at + 4)
    const size = file.readUInt32LE(at + 4)
    const start = at + 8
    if (name === "fmt " && start + 16 <= file.length) {
      if (file.readUInt16LE(start) !== 1) throw new Error("The generated speech is not PCM audio")
      format = {
        channels: file.readUInt16LE(start + 2),
        rate: file.readUInt32LE(start + 4),
        bits: file.readUInt16LE(start + 14),
      }
    } else if (name === "data" && format) {
      const frameBytes = (format.channels * format.bits) / 8
      const audio = file.subarray(start, start + size)
      const whole = frameBytes ? audio.length - (audio.length % frameBytes) : 0
      if (!whole) throw new Error("The generated speech is empty")
      return { format, audio: audio.subarray(0, whole) }
    }
    // Chunks are padded to an even length.
    at = start + size + (size % 2)
  }
  throw new Error("The generated speech is empty")
}

/** Builds one recording by adding speech chunks to the end of a file. */
export class GrowingWav {
  private format: PcmFormat | undefined
  private audioBytes = 0
  private readonly file: fs.FileHandle
  private readonly path: string

  private constructor(path: string, file: fs.FileHandle) {
    this.path = path
    this.file = file
  }

  /** Starts an empty recording at `path`, replacing what was there. Its folder must exist. */
  static async create(path: string): Promise<GrowingWav> {
    return new GrowingWav(path, await fs.open(path, "w"))
  }

  /** Audio bytes added so far, for `wavHeaderThrough`. */
  get bytes(): number {
    return this.audioBytes
  }

  /** Length so far in seconds. */
  get seconds(): number {
    if (!this.format) return 0
    return (this.audioBytes * 8) / (this.format.rate * this.format.channels * this.format.bits)
  }

  /**
   * Adds one chunk's audio to the end.
   * @returns The chunk's own length in seconds.
   * @throws When the chunk isn't PCM, is empty, or doesn't match the ones before it.
   */
  async append(chunkPath: string): Promise<number> {
    const { format, audio } = readPcmWav(await fs.readFile(chunkPath))
    const expected = this.format
    if (!expected) {
      // Copies served meanwhile read the format from here. The sizes are set when it is finished.
      await this.write(wavHeader(format, 0), 0)
      this.format = format
    } else if (
      format.channels !== expected.channels ||
      format.rate !== expected.rate ||
      format.bits !== expected.bits
    ) {
      throw new Error("The recording's voices use different audio formats")
    }
    if (this.audioBytes + audio.length > MAX_AUDIO_BYTES) throw new Error("The recording is too long")
    const before = this.seconds
    await this.write(audio, WAV_HEADER_BYTES + this.audioBytes)
    this.audioBytes += audio.length
    return this.seconds - before
  }

  /** Writes the final length and moves the finished file to `outputPath` in one step. */
  async finish(outputPath: string): Promise<void> {
    if (!this.format) throw new Error("There is no audio to save")
    await this.write(wavHeader(this.format, this.audioBytes), 0)
    await this.file.sync()
    await this.close()
    await fs.rename(this.path, outputPath)
  }

  /** Lets go of the file, leaving what was made in place. Safe to call again. */
  async close(): Promise<void> {
    await this.file.close().catch(() => undefined)
  }

  /** Writes every byte at a position, since one write may stop short. */
  private async write(bytes: Buffer, position: number): Promise<void> {
    for (let done = 0; done < bytes.length; ) {
      const { bytesWritten } = await this.file.write(bytes, done, bytes.length - done, position + done)
      done += bytesWritten
    }
  }
}

/**
 * Makes the header for the first `audioBytes` of a recording made here, whether
 * or not it is finished, so the file can be served as it was at that point.
 * @throws When the file is not that long, or the length splits a sample.
 */
export async function wavHeaderThrough(file: fs.FileHandle, audioBytes: number): Promise<Buffer> {
  const saved = Buffer.alloc(WAV_HEADER_BYTES)
  const { bytesRead } = await file.read(saved, 0, WAV_HEADER_BYTES, 0)
  const format = { channels: saved.readUInt16LE(22), rate: saved.readUInt32LE(24), bits: saved.readUInt16LE(34) }
  const frameBytes = (format.channels * format.bits) / 8
  if (
    bytesRead < WAV_HEADER_BYTES ||
    !frameBytes ||
    !Number.isSafeInteger(audioBytes) ||
    audioBytes <= 0 ||
    audioBytes % frameBytes ||
    WAV_HEADER_BYTES + audioBytes > (await file.stat()).size
  )
    throw new Error("That much of the recording is not ready")
  return wavHeader(format, audioBytes)
}

/**
 * Writes and reads the zip inside a `.blitz` file.
 *
 * Reading is strict because the file is someone else's. It goes by the
 * directory at the end of the zip, so no entry can hide between others, and
 * refuses anything Blitz itself never writes: encrypted entries, links,
 * absolute or climbing paths, two entries with one name, and files so large or
 * so compressible that opening them would fill the disk. Every entry's size
 * and checksum are compared with what the directory says.
 */
import { createWriteStream, promises as fs } from "node:fs"
import { dirname } from "node:path"
import { Transform, type TransformCallback } from "node:stream"
import { pipeline } from "node:stream/promises"
import { crc32, createInflateRaw } from "node:zlib"
import { Zip, ZipDeflate, ZipPassThrough } from "fflate"

/** Largest file Blitz makes or opens, and the most it may unpack to. */
export const MAX_SHARE_BYTES = 2_000_000_000

/** Most entries in one file. */
const MAX_ENTRIES = 30_000

/** Longest entry name, in bytes. */
const MAX_NAME_BYTES = 1_000

/** Bytes of a file read and compressed at a time. */
const READ_BYTES = 256 * 1024

/** Kinds of file that are compressed already, which are stored as they are. */
const COMPRESSED = /\.(pdf|docx|pptx|xlsx|zip|gz|png|jpe?g|webp|gif|woff2?|mp[34]|m4a|webm)$/i

/** Signatures of the zip records that are read. */
const LOCAL_HEADER = 0x04034b50
const DIRECTORY_ENTRY = 0x02014b50
const DIRECTORY_END = 0x06054b50

/** Says that a file can't be read as a `.blitz` file. */
export class ShareArchiveError extends Error {}

/** Returns whether an entry's name is one Blitz writes: relative, plain, and never climbing out. */
export function isSafeEntryName(name: string): boolean {
  if (!name || Buffer.byteLength(name) > MAX_NAME_BYTES) return false
  if (/[\u0000-\u001f\u007f\\]/.test(name) || /^[A-Za-z]:/.test(name)) return false
  return name.split("/").every((part) => part !== "" && part !== "." && part !== "..")
}

/** Writes a new archive to disk, one entry at a time. */
export class ShareArchiveWriter {
  private readonly file: fs.FileHandle
  private readonly zip: Zip
  private waiting: Uint8Array[] = []
  private failure: Error | undefined
  private entries = 0
  /** Bytes written so far. */
  size = 0

  /** Use `ShareArchiveWriter.create`. */
  private constructor(file: fs.FileHandle) {
    this.file = file
    this.zip = new Zip((error, chunk) => {
      if (error) this.failure = error
      else this.waiting.push(chunk)
    })
  }

  /**
   * Starts an archive.
   * @param path Where to write it. Nothing may be there yet.
   */
  static async create(path: string): Promise<ShareArchiveWriter> {
    return new ShareArchiveWriter(await fs.open(path, "wx"))
  }

  /** Writes out what has been compressed so far. */
  private async flush(): Promise<void> {
    if (this.failure) throw this.failure
    const chunks = this.waiting
    this.waiting = []
    for (const chunk of chunks) {
      this.size += chunk.length
      if (this.size > MAX_SHARE_BYTES) throw new ShareArchiveError("This is too large to share as one file.")
      await this.file.writeFile(chunk)
    }
  }

  /** Begins an entry. */
  private begin(name: string, stored: boolean, executable: boolean): ZipDeflate | ZipPassThrough {
    if (!isSafeEntryName(name)) throw new ShareArchiveError(`“${name}” can't go in a shared file.`)
    if (++this.entries > MAX_ENTRIES) throw new ShareArchiveError("This has too many files to share.")
    const entry = stored ? new ZipPassThrough(name) : new ZipDeflate(name, { level: 6 })
    entry.os = 3
    entry.attrs = ((0o100000 | (executable ? 0o755 : 0o644)) << 16) >>> 0
    this.zip.add(entry)
    return entry
  }

  /** Adds text. */
  async addText(name: string, text: string): Promise<void> {
    this.begin(name, false, false).push(Buffer.from(text), true)
    await this.flush()
  }

  /**
   * Adds a file from disk as it is now. A link is never followed.
   * @throws When it isn't an ordinary file.
   */
  async addFile(name: string, path: string): Promise<void> {
    const source = await fs.open(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    try {
      const info = await source.stat()
      if (!info.isFile()) throw new ShareArchiveError(`“${name}” isn't an ordinary file.`)
      const entry = this.begin(name, COMPRESSED.test(name), Boolean(info.mode & 0o100))
      for (;;) {
        // A new buffer each time, since the archive keeps hold of what it is given.
        const { bytesRead, buffer } = await source.read(Buffer.allocUnsafe(READ_BYTES), 0, READ_BYTES, null)
        entry.push(buffer.subarray(0, bytesRead), bytesRead === 0)
        await this.flush()
        if (!bytesRead) return
      }
    } finally {
      await source.close()
    }
  }

  /** Writes the directory and closes the file. */
  async finish(): Promise<void> {
    this.zip.end()
    await this.flush()
    await this.file.close()
  }

  /** Closes the file without finishing it. */
  async abandon(): Promise<void> {
    this.zip.terminate()
    await this.file.close().catch(() => undefined)
  }
}

/** One entry, as the archive's directory describes it. */
export type ShareArchiveEntry = {
  name: string
  /** Bytes once unpacked. */
  size: number
  /** Whether it was a program on the computer it came from. */
  executable: boolean
  compressedSize: number
  method: number
  crc: number
  offset: number
}

/** Passes bytes on while checking that they are exactly the ones the directory promised. */
class CheckedBytes extends Transform {
  private seen = 0
  private sum = 0
  private readonly entry: ShareArchiveEntry

  /** @param entry What the bytes should add up to. */
  constructor(entry: ShareArchiveEntry) {
    super()
    this.entry = entry
  }

  /** Counts and sums a chunk, stopping at once when there is more than there should be. */
  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    this.seen += chunk.length
    if (this.seen > this.entry.size) return callback(new ShareArchiveError("The file is damaged."))
    this.sum = crc32(chunk, this.sum)
    callback(null, chunk)
  }

  /** Compares the totals once everything has gone through. */
  override _flush(callback: TransformCallback): void {
    const whole = this.seen === this.entry.size && this.sum === this.entry.crc
    callback(whole ? null : new ShareArchiveError("The file is damaged."))
  }
}

/** Reads `length` bytes at `position`, or fails when the file is shorter. */
async function readExactly(file: fs.FileHandle, position: number, length: number): Promise<Buffer> {
  const bytes = Buffer.alloc(length)
  const { bytesRead } = await file.read(bytes, 0, length, position)
  if (bytesRead !== length) throw new ShareArchiveError("The file is damaged.")
  return bytes
}

/**
 * Returns whether a file that can't be opened begins as a `.blitz` file does, so
 * is one that was cut short or altered, not another kind of file.
 */
export async function startsAsArchive(path: string): Promise<boolean> {
  const file = await fs.open(path, "r")
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(60), 0, 60, 0)
    if (bytesRead < 30 || buffer.readUInt32LE(0) !== LOCAL_HEADER) return false
    return /^(units|text|originals|exams|labs|recordings)\/|^manifest\.json/.test(buffer.toString("latin1", 30))
  } finally {
    await file.close()
  }
}

/** Reads one entry of the directory. */
function directoryEntry(directory: Buffer, at: number): { entry: ShareArchiveEntry; next: number } {
  if (at + 46 > directory.length || directory.readUInt32LE(at) !== DIRECTORY_ENTRY)
    throw new ShareArchiveError("The file is damaged.")
  const flags = directory.readUInt16LE(at + 8)
  const method = directory.readUInt16LE(at + 10)
  const nameLength = directory.readUInt16LE(at + 28)
  const next = at + 46 + nameLength + directory.readUInt16LE(at + 30) + directory.readUInt16LE(at + 32)
  const name = directory.toString("utf8", at + 46, at + 46 + nameLength)
  // The upper half holds Unix permissions when a Unix system or Blitz wrote the entry.
  const mode = directory.readUInt32LE(at + 38) >>> 16
  const type = mode & 0o170000
  if (flags & 1) throw new ShareArchiveError("The file is locked with a password.")
  if ((method !== 0 && method !== 8) || (type !== 0 && type !== 0o100000) || !isSafeEntryName(name))
    throw new ShareArchiveError("The file has something in it that Blitz can't open.")
  return {
    entry: {
      name,
      method,
      crc: directory.readUInt32LE(at + 16),
      compressedSize: directory.readUInt32LE(at + 20),
      size: directory.readUInt32LE(at + 24),
      offset: directory.readUInt32LE(at + 42),
      executable: Boolean(mode & 0o100),
    },
    next,
  }
}

/** An open archive. Close it when done. */
export class ShareArchive {
  private readonly file: fs.FileHandle
  private readonly byName: Map<string, ShareArchiveEntry>

  /** Use `ShareArchive.open`. */
  private constructor(file: fs.FileHandle, entries: ShareArchiveEntry[]) {
    this.file = file
    this.byName = new Map(entries.map((entry) => [entry.name, entry]))
  }

  /**
   * Opens an archive and checks its directory.
   * @throws {ShareArchiveError} When it isn't a zip, or holds something Blitz never writes.
   */
  static async open(path: string): Promise<ShareArchive> {
    const file = await fs.open(path, "r")
    try {
      return new ShareArchive(file, await ShareArchive.readDirectory(file))
    } catch (error) {
      await file.close()
      throw error
    }
  }

  /** Finds the directory from the end of the file and reads every entry in it. */
  private static async readDirectory(file: fs.FileHandle): Promise<ShareArchiveEntry[]> {
    const { size } = await file.stat()
    if (size < 22) throw new ShareArchiveError("The file is damaged.")
    // A zip can end with a comment of up to 64 KB, so its last record is looked for from the back.
    const tailLength = Math.min(size, 22 + 0xffff)
    const tail = await readExactly(file, size - tailLength, tailLength)
    let end = tail.length - 22
    while (end >= 0 && tail.readUInt32LE(end) !== DIRECTORY_END) end -= 1
    if (end < 0) throw new ShareArchiveError("The file is damaged.")
    const count = tail.readUInt16LE(end + 10)
    const length = tail.readUInt32LE(end + 12)
    const start = tail.readUInt32LE(end + 16)
    const directoryEnd = size - tailLength + end
    if (count > MAX_ENTRIES) throw new ShareArchiveError("The file has too much in it to open.")
    if (start + length > directoryEnd) throw new ShareArchiveError("The file is damaged.")
    const directory = await readExactly(file, start, length)
    const entries: ShareArchiveEntry[] = []
    const names = new Set<string>()
    let total = 0
    for (let at = 0; entries.length < count; ) {
      const { entry, next } = directoryEntry(directory, at)
      at = next
      total += entry.size
      // Names are compared as a Mac's disk does, where `A` and `a` are one file.
      const name = entry.name.normalize("NFC").toLowerCase()
      if (names.has(name) || entry.offset + entry.compressedSize > start)
        throw new ShareArchiveError("The file is damaged.")
      if (total > MAX_SHARE_BYTES) throw new ShareArchiveError("The file is too large to open.")
      names.add(name)
      entries.push(entry)
    }
    return entries
  }

  /** Lists the entries whose names start with `prefix`. */
  list(prefix = ""): ShareArchiveEntry[] {
    return [...this.byName.values()].filter((entry) => entry.name.startsWith(prefix))
  }

  /** Streams an entry's checked bytes to wherever `into` sends them. */
  private async unpack(entry: ShareArchiveEntry, into: NodeJS.WritableStream): Promise<void> {
    const header = await readExactly(this.file, entry.offset, 30)
    if (header.readUInt32LE(0) !== LOCAL_HEADER) throw new ShareArchiveError("The file is damaged.")
    const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
    const bytes = this.bytes(start, entry.compressedSize)
    try {
      if (entry.method === 8) await pipeline(bytes, createInflateRaw(), new CheckedBytes(entry), into)
      else await pipeline(bytes, new CheckedBytes(entry), into)
    } catch (error) {
      // Bad compressed data is the file's fault. A full disk isn't.
      const code = (error as NodeJS.ErrnoException).code ?? ""
      throw code.startsWith("Z_") ? new ShareArchiveError("The file is damaged.") : error
    }
  }

  /**
   * Reads part of the file a piece at a time, leaving it open for the next
   * entry. A read stream would stay attached to the file until it closes, which
   * adds up over thousands of entries.
   */
  private async *bytes(start: number, length: number): AsyncGenerator<Buffer> {
    for (let done = 0; done < length; ) {
      const piece = await readExactly(this.file, start + done, Math.min(READ_BYTES, length - done))
      done += piece.length
      yield piece
    }
  }

  /**
   * Reads an entry as text.
   * @param maximum Most bytes it may unpack to.
   * @returns The text, or null when there is no such entry.
   */
  async text(name: string, maximum: number): Promise<string | null> {
    const entry = this.byName.get(name)
    if (!entry) return null
    if (entry.size > maximum) throw new ShareArchiveError("The file has too much in it to open.")
    const chunks: Buffer[] = []
    const collect = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        chunks.push(chunk)
        callback()
      },
    })
    collect.resume()
    await this.unpack(entry, collect)
    return Buffer.concat(chunks).toString("utf8")
  }

  /** Unpacks an entry to a new file, making the folders above it. */
  async extract(entry: ShareArchiveEntry, path: string): Promise<void> {
    await fs.mkdir(dirname(path), { recursive: true })
    await this.unpack(entry, createWriteStream(path, { flags: "wx", mode: entry.executable ? 0o755 : 0o644 }))
  }

  /** Closes the file. */
  async close(): Promise<void> {
    await this.file.close()
  }
}

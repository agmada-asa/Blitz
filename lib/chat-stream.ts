/** Reads newline-delimited conversation snapshots from a streamed reply, used by Teach turns. */

/**
 * Parses the text left when a stream ends without a final newline.
 * @throws "Chat stream was interrupted" when that text is not whole JSON.
 */
function parseLastLine(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    throw new Error("Chat stream was interrupted")
  }
}

/**
 * Decodes NDJSON across arbitrary byte boundaries, including split UTF-8
 * characters. Chat and Teach both read `/api/chat` through this.
 *
 * A complete last line without a newline is still read; a cut-off one throws
 * "Chat stream was interrupted", and an unfinished line over 16 MB throws
 * "Chat response is too large". The body is
 * cancelled when reading stops early, including when `onSnapshot` throws.
 */
export async function readChatStream(
  body: ReadableStream<Uint8Array>,
  onSnapshot: (value: unknown) => void
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ""
  try {
    while (true) {
      const { value, done } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      let newline: number
      while ((newline = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, newline)
        pending = pending.slice(newline + 1)
        if (line.trim()) onSnapshot(JSON.parse(line))
      }
      if (pending.length > 16_000_000)
        throw new Error("Chat response is too large")
      if (done) {
        if (pending.trim()) onSnapshot(parseLastLine(pending))
        return
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

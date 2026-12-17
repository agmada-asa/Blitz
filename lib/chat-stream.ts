/** Reads newline-delimited conversation snapshots from a streamed reply, used by Teach turns. */

/** Decodes NDJSON across arbitrary byte boundaries, including split UTF-8 characters. */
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
        if (pending.trim()) throw new Error("Chat stream was interrupted")
        return
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

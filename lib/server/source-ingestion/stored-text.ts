/** Limits on how much of a source goes to Convex at once, shared by uploads and shared files. */

/**
 * Largest extracted text stored on the source record. Convex documents are
 * capped near 1 MB; the complete text stays searchable through source chunks.
 */
export const MAX_STORED_TEXT_BYTES = 450_000

/** Sections written per Convex call, keeping each request well under its size limit. */
export const CHUNK_BATCH = 200

/** Truncates text to a UTF-8 byte budget without splitting a character. */
export function boundedStoredText(text: string): string {
  const encoder = new TextEncoder()
  if (encoder.encode(text).byteLength <= MAX_STORED_TEXT_BYTES) return text
  let low = 0
  let high = text.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (encoder.encode(text.slice(0, middle)).byteLength <= MAX_STORED_TEXT_BYTES)
      low = middle
    else high = middle - 1
  }
  return text.slice(0, low)
}

/** Validates native chat image metadata and bytes before provider delivery. */

/** Native image formats supported by the provider attachment contract. */
export const CHAT_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const

export type ChatImageMimeType = (typeof CHAT_IMAGE_MIME_TYPES)[number]

/**
 * Largest original that is treated as an image. It bounds what is read into
 * memory; `chat-turn/fit-images.ts` shrinks what is too large to send.
 */
export const MAX_CHAT_IMAGE_BYTES = 50_000_000

/** Returns whether a MIME type is one of the supported native image formats. */
export function isChatImageMimeType(
  value: string | null | undefined
): value is ChatImageMimeType {
  return CHAT_IMAGE_MIME_TYPES.includes(
    (value?.split(";", 1)[0].trim().toLowerCase() ?? "") as ChatImageMimeType
  )
}

/** The supported image type a file's first bytes say it is, whatever it is named. */
export function chatImageTypeOf(bytes: Uint8Array): ChatImageMimeType | undefined {
  /** Whether the bytes from `offset` are these. */
  const has = (offset: number, ...values: number[]): boolean =>
    values.every((value, index) => bytes[offset + index] === value)
  if (has(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png"
  if (has(0, 0xff, 0xd8, 0xff)) return "image/jpeg"
  if (has(0, 0x47, 0x49, 0x46, 0x38) && (has(4, 0x37, 0x61) || has(4, 0x39, 0x61)))
    return "image/gif"
  if (has(0, 0x52, 0x49, 0x46, 0x46) && has(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp"
  return undefined
}

/** Verifies a bounded image buffer matches its claimed supported MIME type. */
export function validateChatImageBytes(
  bytes: Uint8Array,
  mimeType: ChatImageMimeType
): void {
  if (bytes.byteLength < 12 || bytes.byteLength > MAX_CHAT_IMAGE_BYTES)
    throw new Error("Chat image is too large or empty.")
  if (chatImageTypeOf(bytes) !== mimeType)
    throw new Error("The image content does not match its file type.")
}

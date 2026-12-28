/**
 * Makes a turn's images fit what every provider accepts in one request.
 *
 * Providers refuse a request that is too large, so a message with many big
 * screenshots can't be sent as it is. Images that fit are sent untouched. When
 * they don't, smaller copies of the largest are sent instead, no smaller than
 * the text in a screenshot needs to stay readable. The originals are only read.
 */

import { chatImageTypeOf, type ChatImageMimeType } from "../chat-attachments.ts"
import type { ProviderImageAttachment } from "../providers/types.ts"

/**
 * Most image bytes one turn hands a provider, across all its images. Gemini and
 * Amazon Bedrock take 20 MB a request, in base64, which adds a third, and the
 * prompt shares it. Claude Code takes 32 MB and OpenAI 512 MB.
 */
export const MAX_TURN_IMAGE_BYTES = 14_000_000

/** Largest single image sent: Claude Code and Amazon Bedrock take 5 MB each, in base64. */
export const MAX_SENT_IMAGE_BYTES = 3_700_000

/**
 * The copies to try, largest first. No model loses detail to the first: Claude
 * looks at 3.75 million pixels of an image at most, and Codex sends 2.56 million.
 * At the last, 11 pt text in a full-screen Retina screenshot is still readable.
 */
const COPIES = [
  { pixels: 3_750_000, quality: 85 },
  { pixels: 2_500_000, quality: 80 },
  { pixels: 1_250_000, quality: 70 },
] as const

/** Longest side WebP can store. */
const MAX_WEBP_SIDE = 16_383

/** Images read or shrunk at once, so a message of large ones doesn't fill memory. */
const IMAGES_AT_ONCE = 4

/** A saved image a turn wants to show its provider. */
export type ImageSource<Id extends string = string> = {
  id: Id
  /** Its file name, which the provider and the learner are given. */
  name: string
  /** Size of the original. */
  sizeBytes: number
  /** Reads the original, or returns null when its file has gone and the turn can do without it. */
  read: () => Promise<Uint8Array | null>
}

/** The images to send, and those that can't be. */
export type FittedImages<Id extends string = string> = {
  /** What to send for each image, in the order given. */
  images: { id: Id; image: ProviderImageAttachment }[]
  /** Images too damaged, or too many, to send. One whose file has gone is in neither list. */
  leftOut: { id: Id; name: string }[]
}

/** Runs `work` on every item, a few at a time. */
async function eachFew<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values()
  await Promise.all(
    Array.from({ length: IMAGES_AT_ONCE }, async () => {
      for (const item of queue) await work(item)
    })
  )
}

/**
 * Makes a smaller WebP copy of an image, the right way up. An animation keeps
 * its first frame.
 *
 * @throws When the image can't be decoded, or this computer has no build of the image library.
 */
async function smallerCopy(
  bytes: Uint8Array,
  { pixels, quality }: (typeof COPIES)[number]
): Promise<Uint8Array> {
  // Loaded when needed, so a computer it has no build for can still chat.
  const { default: sharp } = await import("sharp")
  const { autoOrient: size } = await sharp(bytes).metadata()
  const scale = Math.min(
    1,
    // By area, not by side, so a long scrolling screenshot stays readable.
    Math.sqrt(pixels / (size.width * size.height)),
    MAX_WEBP_SIDE / Math.max(size.width, size.height)
  )
  return sharp(bytes)
    .autoOrient()
    .resize({
      width: Math.max(1, Math.round(size.width * scale)),
      height: Math.max(1, Math.round(size.height * scale)),
      fit: "fill",
    })
    // Without it, coloured text blurs.
    .webp({ quality, smartSubsample: true })
    .toBuffer()
}

/**
 * The size above which images must shrink for them all to fit: an even share of
 * the room, once those that need less than a share have taken only what they need.
 */
function fairShare(sizes: readonly number[], room: number): number {
  let left = room
  for (const [index, size] of [...sizes].sort((a, b) => a - b).entries()) {
    const share = left / (sizes.length - index)
    if (size > share) return share
    left -= size
  }
  return Infinity
}

/**
 * Fits a turn's images into one request.
 *
 * @param sources - The images, most important first: when even the smallest
 *   copies don't all fit, the later ones are left out.
 * @throws When an original can't be read.
 */
export async function fitImages<Id extends string>(
  sources: readonly ImageSource<Id>[]
): Promise<FittedImages<Id>> {
  type Entry = {
    source: ImageSource<Id>
    size: number
    /** What to send; the original until a smaller copy replaces it. */
    copy?: Uint8Array
    gone?: boolean
    /** It couldn't be made smaller, so it is only tried once. */
    fixed?: boolean
  }
  let entries: Entry[] = sources.map((source) => ({ source, size: source.sizeBytes }))

  for (const step of COPIES) {
    const share = Math.min(
      MAX_SENT_IMAGE_BYTES,
      fairShare(entries.map(({ size }) => size), MAX_TURN_IMAGE_BYTES)
    )
    const large = entries.filter(({ size, fixed }) => size > share && !fixed)
    if (!large.length) break
    await eachFew(large, async (entry) => {
      const original = await entry.source.read()
      if (!original) {
        entry.gone = true
        return
      }
      const copy = await smallerCopy(original, step).catch((error: unknown) => {
        console.warn("A chat image could not be made smaller", {
          message: error instanceof Error ? error.message : "Unknown error",
        })
        entry.fixed = true
        return undefined
      })
      if (copy && copy.byteLength < entry.size) {
        entry.copy = copy
        entry.size = copy.byteLength
      }
    })
    entries = entries.filter(({ gone }) => !gone)
  }

  // Originals are read only once they are sure to be sent.
  let room = MAX_TURN_IMAGE_BYTES
  const chosen = entries.filter(({ size }) => {
    if (size > MAX_SENT_IMAGE_BYTES || size > room) return false
    room -= size
    return true
  })
  const sent = new Map<Entry, { data: Uint8Array; mimeType: ChatImageMimeType }>()
  await eachFew(chosen, async (entry) => {
    const data = entry.copy ?? (await entry.source.read())
    if (!data) entry.gone = true
    // Read from the bytes: a file can be named as another type, which providers refuse.
    const mimeType = data && chatImageTypeOf(data)
    if (data && mimeType) sent.set(entry, { data, mimeType })
  })

  const fitted: FittedImages<Id> = { images: [], leftOut: [] }
  for (const entry of entries) {
    const { id, name } = entry.source
    const image = sent.get(entry)
    if (image)
      fitted.images.push({
        id,
        image: {
          type: "image",
          mimeType: image.mimeType,
          data: Buffer.from(image.data).toString("base64"),
          name,
        },
      })
    else if (!entry.gone) fitted.leftOut.push({ id, name })
  }
  return fitted
}

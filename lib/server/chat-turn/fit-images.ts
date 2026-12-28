/**
 * Makes a turn's images fit what every provider accepts in one request.
 *
 * Providers refuse a request that is too large, so a message with many big
 * screenshots can't be sent as it is. Images that fit are sent untouched. When
 * they don't, smaller copies of the largest are sent instead, no smaller than
 * the text in a screenshot needs to stay readable. The originals are only read.
 */

import type { Sharp, SharpOptions } from "sharp"

import { chatImageTypeOf } from "../chat-attachments.ts"
import type { ProviderImageAttachment } from "../providers/types.ts"

/**
 * Most image bytes one turn hands a provider, across all its images. Gemini and
 * Amazon Bedrock take 20 MB a request, in base64, which adds a third, and the
 * prompt shares it. Claude Code takes 32 MB and OpenAI 512 MB.
 */
export const MAX_TURN_IMAGE_BYTES = 14_000_000

/** Largest single image sent: Claude Code and Amazon Bedrock take 5 MB each, in base64. */
export const MAX_SENT_IMAGE_BYTES = 3_700_000

/** One size of copy to try. */
type CopySize = { readonly pixels: number; readonly quality: number }

/** At this size, 11 pt text in a full-screen Retina screenshot is still readable. */
const SMALLEST: CopySize = { pixels: 1_250_000, quality: 70 }

/**
 * The copies to try, largest first. No model loses detail to the first: Claude
 * looks at 3.75 million pixels of an image at most, and Codex sends 2.56 million.
 */
const COPIES: readonly CopySize[] = [
  { pixels: 3_750_000, quality: 85 },
  { pixels: 2_500_000, quality: 80 },
  SMALLEST,
]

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
  /** What to send for each image, in the order given, and whether it is a smaller copy. */
  images: { id: Id; image: ProviderImageAttachment; smaller: boolean }[]
  /** Images too damaged, or too many, to send. One whose file has gone is in neither list. */
  leftOut: { id: Id; name: string }[]
}

/** Opens an image; see `loadImageLibrary`. */
type OpenImage = (bytes: Uint8Array) => Sharp

/**
 * Loads the image library when it is first needed, so a computer it has no
 * build for can still chat. Images are then sent as they are, if they fit.
 */
async function loadImageLibrary(): Promise<OpenImage | undefined> {
  try {
    const { default: sharp } = await import("sharp")
    // Its default also refuses pictures that have harmless flaws but still decode.
    const options: SharpOptions = { failOn: "error" }
    return (bytes) => sharp(bytes, options)
  } catch (error) {
    console.warn("Chat images can't be made smaller on this computer", {
      message: error instanceof Error ? error.message : "Unknown error",
    })
    return undefined
  }
}

/** Makes a smaller WebP copy of an image, the right way up. An animation keeps its first frame. */
async function smallerCopy(
  open: OpenImage,
  bytes: Uint8Array,
  { pixels, quality }: CopySize
): Promise<Uint8Array> {
  const { autoOrient: size } = await open(bytes).metadata()
  const scale = Math.min(
    1,
    // By area, not by side, so a long scrolling screenshot stays readable.
    Math.sqrt(pixels / (size.width * size.height)),
    MAX_WEBP_SIDE / Math.max(size.width, size.height)
  )
  return open(bytes)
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

/** Whether a whole image can be read. One that was cut short starts like any other. */
async function decodes(open: OpenImage, bytes: Uint8Array): Promise<boolean> {
  return open(bytes)
    // Filled, not cropped to the middle, which would skip the end of a tall image.
    .resize(16, 16, { fit: "fill" })
    .raw()
    .toBuffer()
    .then(
      () => true,
      () => false
    )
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
 * @param signal - Stops the work between images when the turn ends early.
 * @throws When an original can't be read, or the signal's reason once it aborts.
 */
export async function fitImages<Id extends string>(
  sources: readonly ImageSource<Id>[],
  signal?: AbortSignal
): Promise<FittedImages<Id>> {
  type Entry = {
    source: ImageSource<Id>
    size: number
    /** What to send; the original until a smaller copy replaces it. */
    copy?: Uint8Array
    /** The last size of copy made or tried. */
    tried?: CopySize
    /** Set when it can't be sent: its file has gone, or it isn't a whole image. */
    problem?: "gone" | "damaged"
  }
  const open = sources.length ? await loadImageLibrary() : undefined
  const entries: Entry[] = sources.map((source) => ({ source, size: source.sizeBytes }))
  /** The images that can still be sent. */
  const usable = (): Entry[] => entries.filter(({ problem }) => !problem)

  /** Runs `work` on every entry, a few at a time. */
  const eachFew = async (
    items: readonly Entry[],
    work: (entry: Entry) => Promise<void>
  ): Promise<void> => {
    const queue = items.values()
    await Promise.all(
      Array.from({ length: IMAGES_AT_ONCE }, async () => {
        for (const entry of queue) {
          signal?.throwIfAborted()
          await work(entry)
        }
      })
    )
  }

  /**
   * Makes copies of the images over their share of the room that haven't been
   * tried at this size. Those that have can't give more, so what they take is
   * gone from the room the rest share.
   *
   * @returns Whether there were any.
   */
  const shrinkLargest = async (open: OpenImage, size: CopySize): Promise<boolean> => {
    const untried = usable().filter((entry) => entry.tried !== size)
    const taken = usable()
      .filter((entry) => entry.tried === size)
      .reduce((total, entry) => total + entry.size, 0)
    const share = Math.min(
      MAX_SENT_IMAGE_BYTES,
      fairShare(untried.map((entry) => entry.size), MAX_TURN_IMAGE_BYTES - taken)
    )
    const large = untried.filter((entry) => entry.size > share)
    await eachFew(large, async (entry) => {
      entry.tried = size
      const original = await entry.source.read()
      if (!original) {
        entry.problem = "gone"
        return
      }
      const copy = await smallerCopy(open, original, size).catch(() => undefined)
      if (!copy) entry.problem = "damaged"
      else if (copy.byteLength < entry.size) {
        entry.copy = copy
        entry.size = copy.byteLength
      }
    })
    return large.length > 0
  }

  if (open) {
    for (const size of COPIES) await shrinkLargest(open, size)
    // When the largest stay over their share, the next largest have to give way.
    while (await shrinkLargest(open, SMALLEST));
  }

  // Originals are read only once there is room for them.
  let room = MAX_TURN_IMAGE_BYTES
  const chosen = usable().filter(({ size }) => {
    if (size > MAX_SENT_IMAGE_BYTES || size > room) return false
    room -= size
    return true
  })
  const sent = new Map<Entry, ProviderImageAttachment>()
  await eachFew(chosen, async (entry) => {
    const data = entry.copy ?? (await entry.source.read())
    if (!data) {
      entry.problem = "gone"
      return
    }
    // Read from the bytes: a file can be named as another type, which providers refuse.
    const mimeType = chatImageTypeOf(data)
    // A provider can refuse the whole message over one damaged image.
    if (!mimeType || (!entry.copy && open && !(await decodes(open, data)))) return
    sent.set(entry, {
      type: "image",
      mimeType,
      data: Buffer.from(data).toString("base64"),
      name: entry.source.name,
    })
  })

  const fitted: FittedImages<Id> = { images: [], leftOut: [] }
  for (const entry of entries) {
    const { id, name } = entry.source
    const image = sent.get(entry)
    if (image) fitted.images.push({ id, image, smaller: Boolean(entry.copy) })
    else if (entry.problem !== "gone") fitted.leftOut.push({ id, name })
  }
  return fitted
}

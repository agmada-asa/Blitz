/**
 * Checks that a turn's images are made to fit one provider request. CI also
 * runs this on Windows and Linux, which use other builds of the image library.
 */
import assert from "node:assert/strict"
import test from "node:test"

import sharp from "sharp"

import {
  fitImages,
  MAX_SENT_IMAGE_BYTES,
  MAX_TURN_IMAGE_BYTES,
  type ImageSource,
} from "../lib/server/chat-turn/fit-images.ts"

/** An image of random dots, which compresses badly, so its file is as large as it can be. */
const noise = (width: number, height: number) => {
  const pixels = Buffer.alloc(width * height * 3)
  // A fixed generator, so every run gets the same picture.
  let state = 7
  for (let index = 0; index < pixels.length; index++) {
    state = (Math.imul(state, 1_103_515_245) + 12_345) | 0
    pixels[index] = state >>> 16
  }
  return sharp(pixels, { raw: { width, height, channels: 3 } })
}

/** A saved image, by default one named after its place in the message. */
const source = (id: string, bytes: Uint8Array | null, sizeBytes = bytes?.byteLength ?? 0): ImageSource => ({
  id,
  name: `${id}.png`,
  sizeBytes,
  read: async () => bytes,
})

const small = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#123456" } })
  .png()
  .toBuffer()
/** About 8 MB: twice what one image may be. */
const heavy = await noise(2000, 1300).png({ compressionLevel: 1 }).toBuffer()
/** Under the limit for one image, no larger than the smallest copy, and too noisy to compress well. */
const dense = await noise(1200, 1000).png({ compressionLevel: 1 }).toBuffer()

/** The bytes that would be sent for each image. */
const sentBytes = ({ images }: Awaited<ReturnType<typeof fitImages>>): Buffer[] =>
  images.map(({ image }) => Buffer.from(image.data, "base64"))

test("images that fit are sent as they are, whatever type they are named", async () => {
  const jpeg = await sharp(small).jpeg().toBuffer()
  const fitted = await fitImages([source("a", small), source("b", jpeg)])

  assert.deepEqual(sentBytes(fitted), [small, jpeg])
  assert.deepEqual(fitted.images.map(({ image }) => image.mimeType), ["image/png", "image/jpeg"])
  assert.deepEqual(fitted.leftOut, [])
})

test("a message far over the limit sends every image, only the large ones smaller", async () => {
  const sources = Array.from({ length: 9 }, (_, index) =>
    source(`q${index}`, index === 4 ? small : heavy)
  )
  const fitted = await fitImages(sources)

  assert.deepEqual(fitted.leftOut, [])
  assert.deepEqual(fitted.images.map(({ id }) => id), sources.map(({ id }) => id))
  const sent = sentBytes(fitted)
  assert.deepEqual(sent[4], small)
  assert.ok(sent.reduce((total, bytes) => total + bytes.byteLength, 0) <= MAX_TURN_IMAGE_BYTES)
  for (const [index, bytes] of sent.entries()) {
    assert.ok(bytes.byteLength <= MAX_SENT_IMAGE_BYTES)
    if (index === 4) continue
    const { format, width, height } = await sharp(bytes).metadata()
    assert.equal(format, "webp")
    // Never below what a full-screen screenshot's text needs.
    assert.ok(width * height >= 1_240_000, `${width}x${height}`)
  }
})

test("one image over the limit for an image is made smaller by itself", async () => {
  const fitted = await fitImages([source("photo", heavy), source("note", small)])

  const [photo, note] = sentBytes(fitted)
  assert.ok(photo.byteLength <= MAX_SENT_IMAGE_BYTES)
  assert.deepEqual(note, small)
})

test("a smaller copy keeps a long screenshot's shape and a photo the right way up", async () => {
  const long = await noise(700, 6000).png({ compressionLevel: 1 }).toBuffer()
  const sideways = await noise(2000, 1300)
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer()
  const [tall, turned] = await Promise.all(
    sentBytes(await fitImages([source("long", long), source("sideways", sideways)])).map((bytes) =>
      sharp(bytes).metadata()
    )
  )

  assert.ok(tall.width > 300 && Math.abs(tall.height / tall.width - 6000 / 700) < 0.05)
  assert.ok(turned.height > turned.width)
})

test("images that can't be shown are named, and one whose file has gone is not", async () => {
  const fitted = await fitImages([
    source("good", small),
    source("damaged", Buffer.from("not an image")),
    source("cut-short", heavy.subarray(0, 5_000_000)),
    // Small enough to send as it is, so nothing else would notice.
    source("cut-short-small", dense.subarray(0, dense.byteLength / 2)),
    source("gone", null, 100),
    source("gone-large", null, 9_000_000),
  ])

  assert.deepEqual(fitted.images.map(({ id }) => id), ["good"])
  assert.deepEqual(fitted.leftOut, [
    { id: "damaged", name: "damaged.png" },
    { id: "cut-short", name: "cut-short.png" },
    { id: "cut-short-small", name: "cut-short-small.png" },
  ])
})

test("a tall screenshot missing only its end is named, not sent as if whole", async () => {
  const tall = await noise(300, 1800).jpeg().toBuffer()
  const fitted = await fitImages([
    source("whole", tall),
    source("cut", tall.subarray(0, Math.floor(tall.byteLength * 0.9))),
  ])

  assert.deepEqual(fitted.images.map(({ id }) => id), ["whole"])
  assert.deepEqual(fitted.leftOut.map(({ id }) => id), ["cut"])
})

test("a large photo with harmless stray bytes is still sent", async () => {
  const photo = await noise(2000, 1300)
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer()
  assert.ok(photo.byteLength > MAX_SENT_IMAGE_BYTES)
  // Between two parts of the file, where decoders skip them.
  const flawed = Buffer.concat([photo.subarray(0, 2), Buffer.alloc(40, 7), photo.subarray(2)])
  await assert.rejects(sharp(flawed, { failOn: "warning" }).raw().toBuffer())

  const fitted = await fitImages([source("photo", flawed)])
  assert.deepEqual(fitted.images.map(({ id }) => id), ["photo"])
})

test("smaller images give way too when the largest can't shrink enough", async () => {
  // The dense ones stay near 0.8 MB at the smallest size. The light ones, under an
  // even share of the room at 0.44 MB, have to shrink for all of them to fit.
  const light = await noise(700, 200).png({ compressionLevel: 1 }).toBuffer()
  const sources = [
    ...Array.from({ length: 14 }, (_, index) => source(`dense${index}`, dense)),
    ...Array.from({ length: 14 }, (_, index) => source(`light${index}`, light)),
  ]
  const fitted = await fitImages(sources)

  assert.deepEqual(fitted.leftOut, [])
  assert.deepEqual(fitted.images.map(({ id }) => id), sources.map(({ id }) => id))
})

test("a turn that ends early stops the work", async () => {
  const stop = new AbortController()
  let reads = 0
  const sources = Array.from({ length: 12 }, (_, index) => ({
    ...source(`q${index}`, heavy),
    read: async () => {
      if (++reads === 2) stop.abort(new Error("Paused"))
      return heavy
    },
  }))

  await assert.rejects(fitImages(sources, stop.signal), /Paused/)
  // Only the few already under way.
  assert.ok(reads <= 4, `${reads}`)
})

test("when even small copies don't all fit, the first images are kept", async () => {
  const sources = Array.from({ length: 30 }, (_, index) => source(`p${index}`, dense))
  const fitted = await fitImages(sources)

  const ids = [...fitted.images, ...fitted.leftOut].map(({ id }) => id)
  assert.ok(fitted.leftOut.length > 0 && fitted.images.length > 0)
  assert.deepEqual(ids, sources.map(({ id }) => id))
})

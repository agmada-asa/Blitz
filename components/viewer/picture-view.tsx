"use client"

/** Shows a picture, fitted whole, which zooms the way a page does. */

import { useCallback, useMemo } from "react"

import { PageStageView } from "@/components/viewer/page-stage"
import { useFile, ViewerError } from "@/components/viewer/use-file"
import { ViewerFailed, ViewerLoading } from "@/components/viewer/viewer-notes"
import { extensionOf, PICTURE_TYPES } from "@/lib/source-viewers"

/** A picture that is ready to draw, at its own size. */
type Picture = { src: string; width: number; height: number; dispose: () => void }

/** The size given to a drawing that doesn't say its own. */
const DRAWING_SIZE = { width: 1200, height: 900 }

/** Reads a picture's bytes, to know its size before it is laid out. */
async function readPicture(bytes: Uint8Array, type: string): Promise<Picture> {
  const src = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const dispose = () => URL.revokeObjectURL(src)
  const image = new Image()
  image.src = src
  try {
    await image.decode()
  } catch {
    dispose()
    throw new ViewerError("This picture is damaged, or isn’t a kind Blitz can show.")
  }
  const size = image.naturalWidth && image.naturalHeight
    ? { width: image.naturalWidth, height: image.naturalHeight }
    : DRAWING_SIZE
  return { src, ...size, dispose }
}

/**
 * Renders the picture.
 * @param url The route serving it.
 * @param filename Its name, which is all there is to describe it with.
 */
export function PictureView({ url, filename }: { url: string; filename: string }) {
  const type = PICTURE_TYPES[extensionOf(filename)] ?? "image/png"
  const read = useCallback((bytes: Uint8Array) => readPicture(bytes, type), [type])
  const { value: picture, error, retry } = useFile(url, read)
  const aspects = useMemo(() => (picture ? [picture.height / picture.width] : []), [picture])
  const draw = useCallback(
    () =>
      picture ? (
        // eslint-disable-next-line @next/next/no-img-element -- an address made from the file itself, which next/image can't use.
        <img src={picture.src} alt={filename} draggable={false} className="viewer-picture" />
      ) : null,
    [picture, filename]
  )
  if (error) return <ViewerFailed message={error} onRetry={retry} />
  if (!picture) return <ViewerLoading />
  return (
    <PageStageView key={picture.src} aspects={aspects} kind="Picture" picture={picture.width}>
      {draw}
    </PageStageView>
  )
}

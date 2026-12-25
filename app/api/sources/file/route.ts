/** Serves one project source original through an ownership checked source ID. */

import { basename } from "node:path"
import type { ConvexHttpClient } from "convex/browser"
import { serverConvexClient } from "@/lib/server/convex"

import { api } from "@/convex/_generated/api"
import {
  type ByteRange,
  fileEtag,
  requestedRange,
} from "@/lib/server/byte-range"
import { streamProjectFile } from "@/lib/server/project-files"

/** Uses Node because the original source lives in the local project workspace. */
export const runtime = "nodejs"

/** Safe MIME types that can be previewed inline in a sandboxed context without download prompts. */
const INLINE_SAFE_MIME_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
])

/** Streams an original source file after resolving its project-owned key. */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const projectId = url.searchParams.get("projectId")
  const sourceId = url.searchParams.get("sourceId")
  if (!projectId || !sourceId)
    return Response.json(
      { error: "Project and source are required." },
      { status: 400 }
    )
  let convex: ConvexHttpClient
  try {
    convex = serverConvexClient()
  } catch {
    return Response.json({ error: "Sources are unavailable." }, { status: 503 })
  }
  try {
    const source = await convex.query(api.sources.getOriginalSource, {
      projectId: projectId as never,
      sourceId: sourceId as never,
    })
    if (!source)
      return Response.json(
        { error: "Original source file is unavailable." },
        { status: 404 }
      )

    // Sources created via direct paste or text input may only have persisted extracted text.
    if (!source.relativeKey) {
      if (!source.extractedText)
        return Response.json(
          { error: "Original source file is unavailable." },
          { status: 404 }
        )
      const textBytes = new TextEncoder().encode(source.extractedText)
      const mimeType =
        source.mimeType ||
        (source.kind === "markdown"
          ? "text/markdown; charset=utf-8"
          : "text/plain; charset=utf-8")
      const isInline =
        url.searchParams.get("inline") === "1" &&
        (INLINE_SAFE_MIME_TYPES.has(source.mimeType ?? "") ||
          source.kind === "markdown" ||
          source.kind === "text" ||
          source.kind === "paste")
      return new Response(textBytes, {
        headers: {
          "cache-control": "no-store",
          "content-type": mimeType,
          "content-disposition": `${isInline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(basename(source.filename))}`,
          "content-security-policy": "sandbox",
          "x-content-type-options": "nosniff",
          "content-length": String(textBytes.byteLength),
        },
      })
    }

    // Only PDFs are read in parts; every other original is sent whole.
    const isPdf = source.mimeType === "application/pdf"
    let etag = ""
    let range: ByteRange | "unsatisfiable" | null = null
    const file = await streamProjectFile(
      projectId,
      source.relativeKey,
      isPdf
        ? (info) => {
            etag = fileEtag(info)
            range = requestedRange(request.headers, { size: info.size, etag })
            return range === "unsatisfiable" ? null : range
          }
        : undefined
    )
    // The callback above ran, which TypeScript cannot follow.
    const part = range as ByteRange | "unsatisfiable" | null
    if (part === "unsatisfiable") {
      await file.body.cancel()
      return new Response(null, {
        status: 416,
        headers: {
          "cache-control": "no-store",
          "content-range": `bytes */${file.size}`,
        },
      })
    }
    const isInline =
      url.searchParams.get("inline") === "1" &&
      INLINE_SAFE_MIME_TYPES.has(source.mimeType ?? "")
    return new Response(file.body, {
      status: part ? 206 : 200,
      headers: {
        // Next compresses some responses, which would corrupt a partial one.
        "cache-control": part ? "no-store, no-transform" : "no-store",
        "content-type": source.mimeType || "application/octet-stream",
        "content-disposition": `${isInline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(basename(source.filename))}`,
        "content-security-policy": "sandbox",
        "x-content-type-options": "nosniff",
        "content-length": String(part ? part.end - part.start + 1 : file.size),
        // Next drops `content-length` from a streamed response, so the reader is
        // told the file's size separately.
        ...(isPdf
          ? {
              "accept-ranges": "bytes",
              etag,
              "x-file-size": String(file.size),
            }
          : {}),
        ...(part
          ? { "content-range": `bytes ${part.start}-${part.end}/${file.size}` }
          : {}),
      },
    })
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Source file is unavailable.",
      },
      { status: 404 }
    )
  }
}

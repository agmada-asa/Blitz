/** Downloads a `.blitz` file that was just made. */
import { createReadStream } from "node:fs"
import { Readable } from "node:stream"

import { madeShare } from "@/lib/server/share/export"
import { shareFailure } from "@/lib/server/share/request"

/** Uses Node.js because the file is on disk. */
export const runtime = "nodejs"

/** Streams the file with its own name. */
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const made = await madeShare((await context.params).token)
  if (!made) return shareFailure("This file isn't here any more. Share it again.", 404)
  return new Response(Readable.toWeb(createReadStream(made.path)) as ReadableStream<Uint8Array>, {
    headers: {
      "Cache-Control": "no-store",
      // Not a zip, or a phone's browser would rename it.
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(made.filename)}`,
      "Content-Length": String(made.size),
      "X-Content-Type-Options": "nosniff",
    },
  })
}

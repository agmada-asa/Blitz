/**
 * The result of `POST /api/sources/upload`, shared by the route, the Add
 * material dialog and the routes that replay a file through it. The MCP server
 * reads the same JSON from plain Node, so keep `mcp/blitz.mjs` in step.
 */

/**
 * Where an accepted upload stands. `pending` means another upload of the same
 * file is still reading it: wait for `preparation.sourceStates` before
 * offering Teach. `unsupported` is a saved original with no readable text.
 */
export type SourceUploadStatus = "ready" | "pending" | "unsupported"

/**
 * Maximum distinct sources per status query. Reading an unfinished text
 * source can also load a second copy of its text from its job. Small batches
 * leave room for both copies. The tool client mirrors this limit.
 */
export const MAX_STATUS_SOURCES = 16

/** JSON body of a successful upload response (HTTP 200, or 202 while pending). */
export type SourceUploadResult = {
  status: SourceUploadStatus
  sourceId: string
  /** The same file was already in the module, so its existing source was reused. */
  duplicate?: boolean
  /**
   * This upload made the source. A file that was in the module but had to be
   * read again is neither this nor a duplicate, so check this before undoing one.
   */
  created?: boolean
  /** The duplicate's unit after this upload: the requested unit unless it is a reference. */
  unitId?: string
  /** Too long to teach as one unit, so it backs up every unit instead. */
  reference?: boolean
  /** Why an unreadable file was kept as an original only. */
  extractionError?: string
  /** True while pending; kept for callers that read the older flag. */
  pending?: boolean
  /** True when unsupported; kept for callers that read the older flag. */
  unsupported?: boolean
}

/**
 * Status of an upload that reused a source already in the module. Its
 * ingestion job's saved status decides: queued or running means another
 * upload, or the recovery loop, is still reading it, whatever its lease says.
 */
export function duplicateUploadStatus(existing: {
  ingestionStatus?: "queued" | "running" | "completed" | "failed"
  unsupported?: boolean
}): SourceUploadStatus {
  if (existing.ingestionStatus === "queued" || existing.ingestionStatus === "running")
    return "pending"
  return existing.unsupported ? "unsupported" : "ready"
}

/**
 * Builds an accepted upload's response from the stored file's metadata and
 * its result: HTTP 202 while pending, else 200, never cached. The stored
 * file's own `duplicate` flag means only that the bytes were on disk already,
 * as on a retry, so the body reports a duplicate only when the source record
 * was reused. The older `pending` and `unsupported` flags mirror `status`.
 */
export function sourceUploadResponse(stored: object, result: SourceUploadResult): Response {
  return Response.json(
    {
      ...stored,
      ...result,
      duplicate: result.duplicate === true,
      ...(result.status === "pending" ? { pending: true } : {}),
      ...(result.status === "unsupported" ? { unsupported: true } : {}),
    },
    {
      status: result.status === "pending" ? 202 : 200,
      headers: { "Cache-Control": "no-store" },
    }
  )
}

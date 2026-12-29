/**
 * Finds where the searched words are said in recordings, for the search box.
 * The rest of search asks the database directly (`convex/search.ts`);
 * transcripts are files, which only the server can read.
 */

import { api } from "@/convex/_generated/api"
import { MAX_SEARCH_LENGTH, readSearch } from "@/lib/search"
import { serverConvexClient } from "@/lib/server/convex"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"
import { searchRecordings } from "@/lib/server/search-recordings"

/** Reading transcripts needs the Node runtime. */
export const runtime = "nodejs"

/**
 * Takes `{ text, projectId? }` and returns `{ recordings }`. Archived projects
 * are never searched, and a project that has gone has no recordings.
 */
export async function POST(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request))
    return Response.json({ error: "Open Blitz on this computer to search it." }, { status: 403 })
  const body = (await request.json().catch(() => null)) as { text?: unknown; projectId?: unknown } | null
  if (typeof body?.text !== "string" || body.text.length > MAX_SEARCH_LENGTH)
    return Response.json({ error: "That search can't be read." }, { status: 400 })
  if (body.projectId !== undefined && typeof body.projectId !== "string")
    return Response.json({ error: "That project can't be read." }, { status: 400 })
  if (!readSearch(body.text).terms.length) return Response.json({ recordings: [] })
  try {
    const projects = await serverConvexClient().query(api.projects.listProjects, {})
    const searched = projects.filter(
      ({ _id, archivedAt }) => !archivedAt && (!body.projectId || _id === body.projectId)
    )
    const recordings = await searchRecordings(
      body.text,
      searched.map(({ _id }) => _id)
    )
    return Response.json({ recordings }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("Recordings could not be searched", error)
    return Response.json({ error: "Recordings could not be searched." }, { status: 500 })
  }
}

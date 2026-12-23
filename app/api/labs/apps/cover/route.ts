/** Serves the picture an app lab is shown with on the Labs page. */
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { readLabCover } from "@/lib/server/labs/app-cover"
import { labFolderPath, readLabManifest } from "@/lib/server/labs/app-folders"
import { isLabRecordId, labError } from "@/lib/server/labs/request"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"

/** Uses Node.js because it reads the lab's folder. */
export const runtime = "nodejs"

/**
 * Returns the picture of `labId`. `v` is the version the page knows about,
 * which is kept by the browser for good, since a new picture has a new one.
 */
export async function GET(request: Request): Promise<Response> {
  if (!isTrustedBlitzOrigin(request)) return labError("Open Blitz to use labs", 403)
  const query = new URL(request.url).searchParams
  const labId = query.get("labId")
  if (!isLabRecordId(labId)) return labError("Choose a lab", 400)
  try {
    const lab = await serverConvexClient().query(api.labApps.get, { labId: labId as Id<"labs"> })
    if (!lab) return labError("This lab was deleted.", 404)
    const folder = await labFolderPath(lab.projectId, lab.folder)
    const cover = await readLabCover(folder, (await readLabManifest(folder))?.cover ?? null)
    if (!cover) return labError("This lab has no picture.", 404)
    return new Response(cover.bytes, {
      headers: {
        "Content-Type": cover.type,
        "Cache-Control": query.get("v") === cover.version ? "private, max-age=31536000, immutable" : "no-store",
        // An SVG opened as a page could run scripts as Blitz. This stops it doing anything but draw.
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
        "X-Content-Type-Options": "nosniff",
      },
    })
  } catch (error) {
    console.error("A lab's cover could not be read", error)
    return labError("The picture could not be read.", 503)
  }
}

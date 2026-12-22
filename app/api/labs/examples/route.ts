/** Serves an example lab to try, and adds one to a module so its progress is kept. */
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { serverConvexClient } from "@/lib/server/convex"
import { loadLabExample } from "@/lib/server/labs/examples"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js to read and compile the example. */
export const runtime = "nodejs"

/** Returns an example's script. */
export async function GET(request: Request): Promise<Response> {
  const example = await loadLabExample(new URL(request.url).searchParams.get("slug") ?? "").catch(() => null)
  return example ? Response.json({ compiled: example.compiled }) : labError("That example isn't here", 404)
}

/** Copies an example into a module as a lab of its own, which can then be changed like any other. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  const example = typeof body.slug === "string" ? await loadLabExample(body.slug).catch(() => null) : null
  if (!example || !isLabRecordId(body.projectId)) return labError("Choose an example", 400)
  try {
    const labId = await serverConvexClient().mutation(api.labs.addReady, {
      projectId: body.projectId as Id<"projects">,
      request: example.request,
      version: {
        title: example.title,
        summary: example.summary,
        code: example.code,
        compiled: example.compiled,
        madeAt: Date.now(),
      },
    })
    return Response.json({ labId })
  } catch {
    return labError("The example could not be added. Try again.", 503)
  }
}

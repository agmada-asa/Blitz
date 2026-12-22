/** Takes the report from a window that tried a draft out, and has the agent fix what it found. */
import { after } from "next/server"

import type { Id } from "@/convex/_generated/dataModel"
import { LAB_CHANNEL, parseLabMessage } from "@/lib/labs/protocol"
import { settleLabCheck } from "@/lib/server/labs/build"
import { isLabRecordId, labError, readLabRequest } from "@/lib/server/labs/request"

/** Uses Node.js because a repair starts a local provider process. */
export const runtime = "nodejs"
/** Allows a repair turn after the response. */
export const maxDuration = 1800

/** Settles the draft: it becomes the lab, goes back to be fixed, or the run gives up. */
export async function POST(request: Request): Promise<Response> {
  const body = await readLabRequest(request)
  if (body instanceof Response) return body
  const { labId, runId, repairs } = body
  // The report came out of the sandbox, so it goes through the same check as the frame's messages.
  const message = parseLabMessage({ channel: LAB_CHANNEL, type: "report", report: body.report })
  if (!isLabRecordId(labId) || typeof runId !== "string" || typeof repairs !== "number" || message?.type !== "report")
    return labError("The report was incomplete", 400)
  try {
    const repair = await settleLabCheck(labId as Id<"labs">, runId, repairs, message.report)
    if (repair) after(repair)
    return Response.json({ repairing: Boolean(repair) })
  } catch {
    return labError("The report could not be saved", 503)
  }
}

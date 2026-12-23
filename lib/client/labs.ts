/** Browser requests to the lab routes, each returning what to show when it fails. */

/** Result of a request: its data, or an error in words for the learner. */
export type LabResult<Data> = { data: Data; error?: undefined } | { data?: undefined; error: string }

/** Posts to a lab route. */
async function post<Data>(path: string, body: object, fallback: string): Promise<LabResult<Data>> {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = (await response.json().catch(() => null)) as (Data & { error?: string }) | null
    return response.ok && data ? { data } : { error: data?.error ?? fallback }
  } catch {
    return { error: fallback }
  }
}

/** Where an open lab is served, or why it didn't start. `offline` is set when Blitz itself couldn't be asked. */
export type OpenedLab = { port: number; key: string } | { error: string; log: string; offline?: boolean }

/** A saved file that goes with a request for a lab. */
export type LabFile = { documentId: string; label: string; mimeType?: string }

/**
 * Has an agent build a lab as an app, in a chat of its own.
 * @param options.unitId The unit to base it on, or nothing for the whole project.
 * @param options.projectIds Other projects the agent should read.
 * @param options.files Files the learner attached.
 */
export function createLabApp(
  projectId: string,
  request: string,
  options: { unitId?: string; projectIds?: string[]; files?: LabFile[] } = {}
) {
  const { unitId, projectIds = [], files = [] } = options
  return post<{ labId: string }>(
    "/api/labs/apps",
    {
      projectId,
      request,
      ...(unitId ? { unitId } : {}),
      projectIds,
      attachments: files.map((file) => ({ kind: "file", ...file })),
    },
    "The lab could not be started. Try again."
  )
}

/**
 * Opens a lab, starting it if need be.
 * @returns Where it is, or why it didn't start with the end of its output.
 */
export async function openLabApp(labId: string): Promise<OpenedLab> {
  try {
    const response = await fetch("/api/labs/apps/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ labId }),
    })
    const answer = (await response.json()) as { port?: number; key?: string; error?: string; log?: string }
    if (answer.port && answer.key) return { port: answer.port, key: answer.key }
    return { error: answer.error ?? "Blitz couldn't open it.", log: answer.log ?? "" }
  } catch {
    return { error: "Check that Blitz is still running, then try again.", log: "", offline: true }
  }
}

/** Has an agent change a lab, fix one that won't start, or make one again. `text` is the change, or what the lab printed. */
export function changeLabApp(labId: string, kind: "create" | "change" | "fix", text?: string) {
  return post<{ started: boolean }>(
    "/api/labs/apps/change",
    { labId, kind, ...(text ? { request: text } : {}) },
    "That could not be started. Try again."
  )
}

/** Agrees to run a lab that came in a `.blitz` file. */
export function acceptLabApp(labId: string) {
  return post<{ accepted: boolean }>("/api/labs/apps/accept", { labId }, "Blitz couldn't save that. Try again.")
}

/** Brings the Labs page up to date with the project's folder. */
export function syncLabApps(projectId: string) {
  return post<{ synced: boolean }>("/api/labs/apps/sync", { projectId }, "The Labs folder could not be read.")
}

/** Gives a lab a new name and description. */
export function editLabApp(labId: string, title: string, summary: string) {
  return post<{ saved: boolean }>(
    "/api/labs/apps/edit",
    { labId, title, summary },
    "The lab could not be saved. Try again."
  )
}

/** Stops a project's running labs before it is deleted. */
export function stopLabApps(projectId: string) {
  return post<{ stopped: boolean }>("/api/labs/apps/stop", { projectId }, "The labs could not be stopped.")
}

/** Stops a lab and any work on it, and deletes its folder. */
export function removeLabApp(labId: string) {
  return post<{ removed: boolean }>("/api/labs/apps/remove", { labId }, "The lab could not be deleted. Try again.")
}

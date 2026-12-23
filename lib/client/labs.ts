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

/** Asks for a change to a single-file lab, a fix, or a failed one again. */
export function runLab(labId: string, kind: "create" | "change" | "fix", request?: string) {
  return post<{ started: boolean }>(
    "/api/labs/run",
    { labId, kind, ...(request ? { request } : {}) },
    "That could not be started. Try again."
  )
}

/** Copies an example into a module. */
export function addExample(projectId: string, slug: string) {
  return post<{ labId: string }>("/api/labs/examples", { projectId, slug }, "The example could not be added. Try again.")
}

/** Where an open app lab is served, or why it didn't start. `offline` is set when Blitz itself couldn't be asked. */
export type OpenedLab = { port: number; key: string } | { error: string; log: string; offline?: boolean }

/** Has an agent build a lab as an app, in a chat of its own. */
export function createLabApp(projectId: string, request: string, unitId?: string) {
  return post<{ labId: string }>(
    "/api/labs/apps",
    { projectId, request, ...(unitId ? { unitId } : {}) },
    "The lab could not be started. Try again."
  )
}

/**
 * Opens an app lab, starting it if need be.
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

/** Has an agent change an app lab, fix one that won't start, or make one again. `text` is the change, or what the lab printed. */
export function changeLabApp(labId: string, kind: "create" | "change" | "fix", text?: string) {
  return post<{ started: boolean }>(
    "/api/labs/apps/change",
    { labId, kind, ...(text ? { request: text } : {}) },
    "That could not be started. Try again."
  )
}

/** Brings the Labs page up to date with the project's folder. */
export function syncLabApps(projectId: string) {
  return post<{ synced: boolean }>("/api/labs/apps/sync", { projectId }, "The Labs folder could not be read.")
}

/** Stops an app lab and deletes its folder. */
export function removeLabApp(labId: string) {
  return post<{ removed: boolean }>("/api/labs/apps/remove", { labId }, "The lab could not be deleted. Try again.")
}

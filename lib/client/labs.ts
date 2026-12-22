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

/** Asks for a new lab. */
export function createLab(projectId: string, request: string, unitId?: string) {
  return post<{ labId: string }>(
    "/api/labs",
    { projectId, request, ...(unitId ? { unitId } : {}) },
    "The lab could not be started. Try again."
  )
}

/** Asks for a change, a fix, or a failed lab again. */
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

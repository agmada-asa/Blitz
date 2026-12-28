/**
 * Uploads one file as a module source from the browser. Past papers, their mark
 * schemes and files attached to a mock exam all go through here, so each is
 * stored and read like any other source. The Add material dialog has its own,
 * which follows several files at once.
 */

import type { SourceUploadResult } from "@/lib/source-upload"

/** File types the upload route can read text from, as an input's `accept`. */
export const SOURCE_ACCEPT =
  ".pdf,.pptx,.docx,.txt,.vtt,.srt,.md,.markdown,.html,.htm,.csv,.json,.py,.ts,.tsx,.js,.jsx,.java,.c,.cpp,.h,.go,.rs,.sql,.sh"

/** Whether a file is one of the types in {@link SOURCE_ACCEPT}, for files dropped or pasted rather than chosen. */
export function isReadableSource(filename: string): boolean {
  const name = filename.toLowerCase()
  return SOURCE_ACCEPT.split(",").some((extension) => name.endsWith(extension))
}

/** Reads a JSON `error` from a failed response, with a fallback. */
export async function responseError(response: Response | null, fallback: string): Promise<string> {
  const payload = (await response?.json().catch(() => null)) as { error?: unknown } | null
  return typeof payload?.error === "string" ? payload.error : fallback
}

/**
 * Uploads one file to a module.
 * @param unitId The unit to file it under, or nothing to leave it in no unit. A
 *   file that is already one of the module's exam papers stays out of units.
 * @returns Where the upload stands. A file with no text Blitz can read is saved all the same.
 * @throws With a learner-facing message when the upload fails.
 */
export async function uploadSource(
  projectId: string,
  file: File,
  unitId?: string
): Promise<SourceUploadResult> {
  const response = await fetch("/api/sources/upload", {
    method: "POST",
    headers: {
      "x-blitz-project-id": projectId,
      ...(unitId ? { "x-blitz-unit-id": unitId, "x-blitz-keep-exam-files": "1" } : {}),
      "x-blitz-filename": encodeURIComponent(file.name),
      ...(file.type ? { "content-type": file.type } : {}),
    },
    body: file,
  }).catch(() => null)
  if (!response?.ok)
    throw new Error(await responseError(response, `${file.name} couldn't be uploaded. Try again.`))
  const result = (await response.json().catch(() => null)) as SourceUploadResult | null
  if (typeof result?.sourceId !== "string")
    throw new Error(`${file.name} couldn't be uploaded. Try again.`)
  return result
}

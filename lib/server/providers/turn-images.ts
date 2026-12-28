/**
 * Hands a turn's images to its engine in the form that provider can take.
 *
 * Claude Code and the ACP agents take them inside the request. The agent-engines
 * library limits one message to Codex to 8 MB, which a few large screenshots
 * pass, so Codex is given files to read instead, as its own CLI gives them.
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { TurnInput } from "agent-engines"

import type { AiProviderId } from "../../ai-model-settings.ts"
import type { ProviderImageAttachment } from "./types.ts"

/** Images as an engine takes them, beside a turn's text. */
export type TurnImages = NonNullable<Exclude<TurnInput, string>["images"]>

/**
 * Runs a turn with its images. Codex's are in a private temporary folder, which
 * is removed once the turn ends: by then Codex has them in its own history.
 *
 * @param run - Runs the turn with the images, none when it has none.
 * @throws When Codex's copies can't be saved, or whatever `run` throws.
 */
export async function withTurnImages<Result>(
  providerId: AiProviderId,
  attachments: readonly ProviderImageAttachment[],
  run: (images: TurnImages) => Promise<Result>
): Promise<Result> {
  if (providerId !== "codex" || !attachments.length)
    return run(
      attachments.map(({ mimeType, data }) => ({
        type: "base64" as const,
        mediaType: mimeType,
        data,
      }))
    )
  const folder = await mkdtemp(join(tmpdir(), "blitz-images-"))
  try {
    const images: TurnImages = []
    for (const [index, { mimeType, data }] of attachments.entries()) {
      const path = join(folder, `${index + 1}.${mimeType.slice("image/".length)}`)
      await writeFile(path, Buffer.from(data, "base64"))
      images.push({ type: "path", path })
    }
    return await run(images)
  } finally {
    await rm(folder, { recursive: true, force: true }).catch((error: unknown) =>
      console.warn("A turn's temporary images could not be removed", error)
    )
  }
}

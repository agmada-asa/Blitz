/** Reports local provider setup so pickers and save preflight can reject unavailable runtimes. */

import { PROVIDER_DEFINITIONS } from "@/lib/server/providers/registry"
import { changeProviderAuthentication } from "@/lib/server/providers/auth"
import { providerChecks } from "@/lib/server/providers/availability-checks"
import { isAiProviderId } from "@/lib/ai-model-settings"
import { PROVIDER_CHECK_HEADER } from "@/lib/provider-status"
import { isTrustedBlitzOrigin } from "@/lib/server/request-origin"

/** Runs executable checks on the local Node.js host. */
export const runtime = "nodejs"

/**
 * Reports configured providers and their catalogs without sending model
 * prompts. Answers from the shared checks: `?current=1` waits for a recent
 * one, and `?fresh=1` checks again, such as just after a sign-in.
 */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams
  const mode = query.has("fresh")
    ? "fresh"
    : query.has("current")
      ? "current"
      : "cached"
  const reads = await Promise.all(
    PROVIDER_DEFINITIONS.map(async (provider) => ({
      ...(await providerChecks().read(provider.providerId, mode)),
      provider,
    }))
  )
  const source =
    ["stale", "cached"].find((from) =>
      reads.some((read) => read.source === from)
    ) ?? "checked"
  return Response.json(
    reads.map(({ result, provider }) => ({
      ...result,
      capabilities: provider.capabilities,
    })),
    { headers: { "Cache-Control": "no-store", [PROVIDER_CHECK_HEADER]: source } }
  )
}

/** Starts a user-requested provider login or clears one provider's local credentials. */
export async function POST(request: Request) {
  if (!isTrustedBlitzOrigin(request))
    return Response.json(
      { error: "Provider changes must come from this Blitz app." },
      { status: 403 }
    )
  let input: unknown
  try {
    input = await request.json()
  } catch {
    return Response.json(
      { error: "The provider request was invalid." },
      { status: 400 }
    )
  }
  if (typeof input !== "object" || input === null)
    return Response.json(
      { error: "The provider request was invalid." },
      { status: 400 }
    )
  const body = input as Record<string, unknown>
  if (
    typeof body.providerId !== "string" ||
    !isAiProviderId(body.providerId) ||
    (body.action !== "connect" &&
      body.action !== "disconnect" &&
      body.action !== "install")
  )
    return Response.json(
      { error: "The provider request was invalid." },
      { status: 400 }
    )
  try {
    await changeProviderAuthentication({
      providerId: body.providerId,
      action: body.action,
      workspaceDirectory: process.cwd(),
      ...(typeof body.methodId === "string" ? { methodId: body.methodId } : {}),
      ...(typeof body.account === "string" ? { account: body.account } : {}),
    })
    return Response.json({ ok: true })
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "The provider could not complete the request.",
      },
      { status: 400 }
    )
  } finally {
    // Also after a failure, which may have changed part of the sign-in.
    providerChecks().clear(body.providerId)
  }
}

/** Validates browser origins across Blitz's localhost, desktop, and LAN entry points. */

/** Returns whether a hostname is one of the equivalent local loopback names. */
function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1"
  )
}

/** Parses an HTTP origin and returns undefined for malformed or unsupported values. */
function httpOrigin(value: string): URL | undefined {
  try {
    const url = new URL(value)
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password
    )
      return undefined
    return url
  } catch {
    return undefined
  }
}

/** Returns whether two origins name the same local server through loopback aliases. */
function isEquivalentLoopbackOrigin(left: URL, right: URL): boolean {
  return (
    left.protocol === right.protocol &&
    left.port === right.port &&
    isLoopbackHostname(left.hostname) &&
    isLoopbackHostname(right.hostname)
  )
}

/**
 * Turns away a request sent by another website, which a browser would
 * otherwise let through. Call it first in every route that changes something.
 * @returns The response to send, or null when the request may go on.
 */
export function refuseOtherSite(request: Request): Response | null {
  return isTrustedBlitzOrigin(request)
    ? null
    : Response.json(
        { error: "This request didn't come from Blitz." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      )
}

/**
 * Accepts the request origin when it matches the public host used to reach
 * Blitz. Browsers always name the origin of a cross-site write, so a request
 * without one came from the desktop app, the MCP server or the worker.
 */
export function isTrustedBlitzOrigin(request: Request): boolean {
  const origin = request.headers.get("origin")
  if (!origin) return true

  const originUrl = httpOrigin(origin)
  const requestUrl = httpOrigin(request.url)
  if (!originUrl || !requestUrl) return false
  if (
    originUrl.origin === requestUrl.origin ||
    isEquivalentLoopbackOrigin(originUrl, requestUrl)
  )
    return true

  const requestHost = request.headers.get("host")?.trim()
  const publicUrl = requestHost
    ? httpOrigin(`${requestUrl.protocol}//${requestHost}`)
    : undefined
  return Boolean(
    publicUrl &&
    (originUrl.origin === publicUrl.origin ||
      isEquivalentLoopbackOrigin(originUrl, publicUrl))
  )
}

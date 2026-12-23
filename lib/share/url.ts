/** Makes a course file's web address safe to send to somebody else. */

/** Sites whose pages are named in the query, and the one part of it that names them. */
const NAMED_IN_QUERY: Readonly<Record<string, string>> = {
  "www.youtube.com": "v",
  "youtube.com": "v",
  "m.youtube.com": "v",
}

/**
 * Leaves out what could let somebody in as the learner. A download link from a
 * university or a cloud drive often carries a token in its query, and an
 * address can hold a password. The page itself is still named without them.
 * @param address The address the file was added from.
 * @returns The address to share, or undefined when there is none worth sharing.
 */
export function shareUrl(address: string | null | undefined): string | undefined {
  if (!address) return undefined
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return undefined
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined
  const part = NAMED_IN_QUERY[url.hostname]
  const value = part ? url.searchParams.get(part) : null
  const shared = `${url.origin}${url.pathname}${part && value ? `?${part}=${encodeURIComponent(value)}` : ""}`
  return shared.length > 2_000 ? undefined : shared
}

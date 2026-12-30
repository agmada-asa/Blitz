/** Reads and compares Blitz's version numbers, such as `1.5.0`. */

/** Whether text is a finished version. A build such as `1.6.0-beta.1` isn't one. */
export function isVersion(text: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(text)
}

/**
 * Compares two versions.
 * @returns Below 0 when `a` is older, above 0 when it is newer, and 0 when they are the same or either isn't a version.
 */
export function compareVersions(a: string, b: string): number {
  if (!isVersion(a) || !isVersion(b)) return 0
  const right = b.split(".").map(Number)
  return (
    a
      .split(".")
      .map((part, index) => Number(part) - right[index])
      .find((step) => step !== 0) ?? 0
  )
}

/**
 * Compares two pieces of data by value, so a memoised component can skip a render
 * when its props were rebuilt but say the same thing. `components/chat/chat-messages.tsx`
 * uses it to leave unchanged messages alone while the learner types or a reply is written.
 */

/** Whether a value is an array or a plain object, which are compared by what they hold. */
function isData(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false
  const prototype = Object.getPrototypeOf(value)
  return Array.isArray(value) || prototype === Object.prototype || prototype === null
}

/**
 * Whether two values hold the same data.
 *
 * Arrays and plain objects are compared entry by entry, stopping early where they
 * are the same object. Everything else, functions included, must be identical, so a
 * callback that was made again always counts as a change and is never left stale.
 */
export function sameValue(first: unknown, second: unknown): boolean {
  if (Object.is(first, second)) return true
  if (!isData(first) || !isData(second)) return false
  if (Array.isArray(first) !== Array.isArray(second)) return false
  const keys = Object.keys(first)
  return (
    keys.length === Object.keys(second).length &&
    keys.every((key) => Object.hasOwn(second, key) && sameValue(first[key], second[key]))
  )
}

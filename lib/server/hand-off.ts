/**
 * Lets one job work ahead of another: a producer hands items over as it makes
 * them, and a consumer takes them in order at its own pace. Podcasts use it to
 * write the next section while the last one is being spoken.
 */

/**
 * Starts `produce` straight away and yields what it hands over.
 *
 * Nothing holds the producer back, so its items should be small. If it fails,
 * the items it had already handed over are still yielded, then its error is
 * thrown. Stopping early doesn't stop the producer: abort it separately.
 */
export function handOff<T>(
  produce: (handOver: (item: T) => void) => Promise<void>
): AsyncGenerator<T, void, undefined> {
  const items: T[] = []
  let outcome: { error?: unknown; failed: boolean } | undefined
  let wake: (() => void) | undefined

  /** Records how the producer ended. Caught here so a failure nobody is waiting for yet isn't unhandled. */
  const settle = (result: { error?: unknown; failed: boolean }) => {
    outcome = result
    wake?.()
  }
  produce((item) => {
    items.push(item)
    wake?.()
  }).then(
    () => settle({ failed: false }),
    (error: unknown) => settle({ failed: true, error })
  )

  return (async function* () {
    while (true) {
      if (items.length) {
        yield items.shift()!
        continue
      }
      if (outcome?.failed) throw outcome.error
      if (outcome) return
      await new Promise<void>((resolve) => {
        wake = resolve
      })
    }
  })()
}

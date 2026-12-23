/** Prepares installed local speech assets, and tidies up after shared files, when the Node server starts, without blocking requests. */

/** Starts background work only on the supported host runtime. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { warmSpeech } = await import("./lib/server/speech")
    void warmSpeech().catch((error: unknown) => {
      // A failed optional warmup leaves the speech route responsible for useful recovery errors.
      console.warn(
        "Local speech warmup failed:",
        error instanceof Error ? error.message : error
      )
    })
    const { tidyShares } = await import("./lib/server/share/startup")
    void tidyShares().catch((error: unknown) =>
      console.warn("Shared files could not be tidied up:", error instanceof Error ? error.message : error)
    )
  }
}

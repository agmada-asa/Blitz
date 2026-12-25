"use client"

/** Provides a recoverable fallback when a route or its data connection crashes. */

import Link from "next/link"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { isMissingFunctionError } from "@/lib/convex-errors"

/** Props supplied by Next.js to the route-level error boundary. */
type ErrorPageProps = {
  error: Error & { digest?: string }
  retry: () => void
}

/** Milliseconds between tries while an update finishes. */
const UPDATE_RETRY_MS = 1_000

/** How long to keep trying before offering the ordinary recovery screen. */
const UPDATE_WAIT_MS = 30_000

/** When this visit first met a database still being updated; each try shows the page afresh. */
let updateSince: number | undefined

/**
 * Renders a safe recovery screen without exposing internal error details.
 *
 * A page can open a moment before an update has given the database its new
 * functions. That passes by itself, so the page then tries again on its own for
 * up to `UPDATE_WAIT_MS` instead of asking the learner to.
 */
export default function ErrorPage({ error, retry }: ErrorPageProps) {
  // Only the kind of failure is read: query and server details stay out of the copy.
  const missing = isMissingFunctionError(error)
  const [waiting, setWaiting] = useState(missing)

  useEffect(() => {
    if (!missing) return
    const now = Date.now()
    // A wait that ended long ago belongs to an earlier update.
    if (updateSince === undefined || now - updateSince > 2 * UPDATE_WAIT_MS) updateSince = now
    const over = now - updateSince >= UPDATE_WAIT_MS
    const timer = setTimeout(() => (over ? setWaiting(false) : retry()), over ? 0 : UPDATE_RETRY_MS)
    return () => clearTimeout(timer)
  }, [missing, error, retry])

  if (waiting)
    return (
      <main className="mx-auto flex min-h-[60svh] w-full max-w-5xl flex-col items-center justify-center px-5 pb-28 text-center sm:px-8">
        <p role="status" className="text-muted-foreground">
          Finishing an update…
        </p>
      </main>
    )

  return (
    <main className="mx-auto flex min-h-[60svh] w-full max-w-5xl flex-col items-center justify-center px-5 pb-28 text-center sm:px-8">
      <div role="alert">
        <h1 className="font-heading text-3xl">This page couldn&apos;t load.</h1>
        <p className="mt-3 text-muted-foreground">
          Try again, or return to your project library.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Button onClick={retry} className="rounded-full">
            Try again
          </Button>
          <Button asChild variant="outline" className="rounded-full">
            <Link href="/">Back to projects</Link>
          </Button>
        </div>
      </div>
    </main>
  )
}

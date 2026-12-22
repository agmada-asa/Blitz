"use client"

/** An example lab, open to try. Nothing is saved until the learner adds it to their module. */
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { LabFrame } from "@/components/labs/lab-frame"
import { Button } from "@/components/ui/button"
import { ArrowLeftIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { addExample } from "@/lib/client/labs"
import type { LabExample } from "@/lib/labs/examples"

/** Renders the example with a way to keep it. */
export function ExampleView({ projectId, example }: { projectId: string; example: LabExample }) {
  const router = useRouter()
  const [compiled, setCompiled] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState("")
  const labs = `/projects/${encodeURIComponent(projectId)}/labs`

  useEffect(() => {
    let active = true
    fetch(`/api/labs/examples?slug=${encodeURIComponent(example.slug)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error("The example could not be read")
        const body = (await response.json()) as { compiled: string }
        if (active) setCompiled(body.compiled)
      })
      .catch(() => active && setError("This example could not be opened. Reload the page to try again."))
    return () => {
      active = false
    }
  }, [example.slug])

  /** Copies the example into the module and opens the copy. */
  async function add() {
    setAdding(true)
    const result = await addExample(projectId, example.slug)
    if (result.data) return router.push(`${labs}/${encodeURIComponent(result.data.labId)}`)
    setAdding(false)
    setError(result.error)
  }

  return (
    <main className="flex h-svh min-w-0 flex-col text-foreground">
      <header className="flex shrink-0 items-center gap-1 px-3 py-2 sm:px-6">
        <Button asChild variant="ghost" size="icon" className="size-10 shrink-0 rounded-full">
          <Link href={labs} aria-label="Back to labs">
            <ArrowLeftIcon aria-hidden="true" />
          </Link>
        </Button>
        <h1 className="min-w-0 flex-1 truncate font-heading text-base font-semibold sm:text-lg">{example.title}</h1>
        <Button
          variant="outline"
          className="min-h-10 shrink-0 rounded-full px-4"
          disabled={adding}
          onClick={() => void add()}
        >
          {adding ? "Adding…" : "Add to module"}
        </Button>
      </header>
      {error ? (
        <p role="alert" className="shrink-0 px-5 py-2 text-sm text-destructive sm:px-8">
          {error}
        </p>
      ) : null}
      <div className="min-h-0 flex-1">
        {compiled ? (
          <LabFrame
            compiled={compiled}
            title={example.title}
            onMessage={(message) => {
              if (message.type === "crash") setError("This example stopped working. Reload the page to try again.")
              if (message.type === "ask") setError("Add this example to your module to ask Blitz about it.")
            }}
            onLoadError={() => setError("This example could not be opened. Reload the page to try again.")}
          />
        ) : error ? null : (
          <div className="space-y-4 px-5 py-6 sm:px-8" aria-label="Loading lab">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
        )}
      </div>
    </main>
  )
}

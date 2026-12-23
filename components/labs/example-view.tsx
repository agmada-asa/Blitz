"use client"

/** An example lab, open to try. Nothing is saved until the learner adds it to their project. */
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { LabFrame } from "@/components/labs/lab-frame"
import { PageHeader } from "@/components/page-header"
import { projectHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { addExample } from "@/lib/client/labs"
import type { LabExample } from "@/lib/labs/examples"

/** Renders the example with a way to keep it. */
export function ExampleView({ projectId, example }: { projectId: string; example: LabExample }) {
  const router = useRouter()
  const [compiled, setCompiled] = useState<string>()
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState("")
  const labs = projectHref(projectId, "labs")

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

  /** Copies the example into the project and opens the copy. */
  async function add() {
    setAdding(true)
    const result = await addExample(projectId, example.slug)
    if (result.data) return router.push(`${labs}/${encodeURIComponent(result.data.labId)}`)
    setAdding(false)
    setError(result.error)
  }

  return (
    <div className="flex h-dvh min-w-0 flex-col text-foreground">
      <PageHeader
        back={{ href: labs, label: "Labs" }}
        title={example.title}
        titleAsHeading
        actions={
          <Button variant="brand" size="pill-sm" disabled={adding} onClick={() => void add()}>
            {adding ? "Adding…" : "Add to project"}
          </Button>
        }
      />
      {error ? (
        <p role="alert" className="shrink-0 px-5 py-2 text-[15px] text-destructive md:px-8">
          {error}
        </p>
      ) : null}
      <main className="min-h-0 flex-1">
        {compiled ? (
          <LabFrame
            compiled={compiled}
            title={example.title}
            onMessage={(message) => {
              if (message.type === "crash") setError("This example stopped working. Reload the page to try again.")
              if (message.type === "ask") setError("Add this example to your project to ask Blitz about it.")
            }}
            onLoadError={() => setError("This example could not be opened. Reload the page to try again.")}
          />
        ) : error ? null : (
          <div className="space-y-4 px-5 py-6 md:px-8" aria-busy="true" aria-label="Loading lab">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
        )}
      </main>
    </div>
  )
}

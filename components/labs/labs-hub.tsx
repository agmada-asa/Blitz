"use client"

/**
 * A module's Labs screen: ask for an interactive app, see the ones made so far
 * and how each is getting on, and open examples from other subjects.
 */
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import { useId, useState, type FormEvent } from "react"

import { LabRunStatus, labRunError } from "@/components/labs/lab-run-status"
import { PageContainer } from "@/components/page-container"
import { Button } from "@/components/ui/button"
import { ArrowLeftIcon } from "@/components/ui/icon"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { createLab, runLab } from "@/lib/client/labs"
import { LAB_EXAMPLES } from "@/lib/labs/examples"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/lab"

/** One lab as listed. */
type LabRow = NonNullable<FunctionReturnType<typeof api.labs.list>>["labs"][number]

/** Select value for a lab about the whole module. */
const WHOLE_MODULE = "module"

/** Renders the Labs screen for one module. */
export function LabsHub({ projectId }: { projectId: string }) {
  const id = projectId as Id<"projects">
  const data = useQuery(api.labs.list, { projectId: id })
  const base = `/projects/${encodeURIComponent(projectId)}`

  if (data === null)
    return (
      <PageContainer>
        <h1 className="font-heading text-2xl font-semibold">Project not found</h1>
        <Button asChild variant="outline" className="mt-5 min-h-11 rounded-full">
          <Link href="/">Back to projects</Link>
        </Button>
      </PageContainer>
    )

  return (
    <PageContainer className="text-foreground">
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2 min-h-9">
        <Link href={base}>
          <ArrowLeftIcon aria-hidden="true" /> {data?.projectTitle ?? "Project"}
        </Link>
      </Button>
      <h1 className="font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Labs</h1>

      <LabRequest projectId={id} />

      {data === undefined ? (
        <div className="mt-10 space-y-2" aria-label="Loading labs">
          <Skeleton className="h-16 w-full rounded-xl" />
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      ) : data.labs.length ? (
        <section aria-labelledby="your-labs" className="mt-10">
          <h2 id="your-labs" className="font-heading text-lg font-semibold">
            Your labs
          </h2>
          <ul className="mt-3 divide-y divide-border border-y border-border">
            {data.labs.map((lab) => (
              <LabListItem key={lab.id} lab={lab} href={`${base}/labs/${encodeURIComponent(String(lab.id))}`} />
            ))}
          </ul>
        </section>
      ) : null}

      {LAB_EXAMPLES.length ? (
        <section aria-labelledby="lab-examples" className="mt-12">
          <h2 id="lab-examples" className="font-heading text-lg font-semibold">
            Examples
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Blitz made each of these from the request shown. Open one to try it.
          </p>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {LAB_EXAMPLES.map((example) => (
              <li key={example.slug}>
                <Link
                  href={`${base}/labs/examples/${example.slug}`}
                  className="flex h-full flex-col rounded-xl border border-border bg-card p-4 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className="text-xs text-muted-foreground">{example.subject}</span>
                  <span className="mt-0.5 font-medium">{example.title}</span>
                  <span className="mt-2 text-sm text-muted-foreground">“{example.request}”</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </PageContainer>
  )
}

/** The box for asking for a lab, with the unit whose material it should use. */
function LabRequest({ projectId }: { projectId: Id<"projects"> }) {
  const id = useId()
  const units = useQuery(api.units.listForProject, { projectId })?.units ?? []
  const [request, setRequest] = useState("")
  const [unitId, setUnitId] = useState(WHOLE_MODULE)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")

  /** Starts the lab, and clears the box once it has started. */
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending || !request.trim()) return
    setSending(true)
    setError("")
    const result = await createLab(String(projectId), request, unitId === WHOLE_MODULE ? undefined : unitId)
    setSending(false)
    if (result.error) setError(result.error)
    else setRequest("")
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-6 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <Label htmlFor={`${id}-request`}>What should Blitz make?</Label>
      <Textarea
        id={`${id}-request`}
        value={request}
        maxLength={MAX_LAB_REQUEST_CHARACTERS}
        placeholder="A simulator, a game, a marked exercise, a tool: say what you want to practise or try out"
        onChange={(event) => setRequest(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit()
        }}
        className="mt-2 min-h-24"
      />
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {units.length ? (
          <div className="flex min-w-0 items-center gap-2">
            <Label htmlFor={`${id}-unit`} className="shrink-0 font-normal text-muted-foreground">
              Based on
            </Label>
            <Select value={unitId} onValueChange={setUnitId}>
              <SelectTrigger id={`${id}-unit`} className="min-h-10 min-w-0 flex-1 sm:max-w-80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={WHOLE_MODULE}>The whole module</SelectItem>
                {units.map((unit) => (
                  <SelectItem key={unit.id} value={String(unit.id)}>
                    {unit.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : (
          <span />
        )}
        <Button
          type="submit"
          disabled={sending || !request.trim()}
          className="min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85"
        >
          {sending ? "Starting…" : "Make lab"}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}

/** One lab: a link once there is something to open, and its progress or problem until then. */
function LabListItem({ lab, href }: { lab: LabRow; href: string }) {
  const remove = useMutation(api.labs.remove)
  const now = useMinuteClock()
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const failure = labRunError(lab.run, now)

  /** Runs a failed lab again with its original request. */
  async function retry() {
    setBusy(true)
    const result = await runLab(String(lab.id), "create")
    setBusy(false)
    setError(result.error ?? "")
  }

  if (lab.title)
    return (
      <li>
        <Link
          href={href}
          className="flex min-h-16 flex-wrap items-center justify-between gap-x-6 gap-y-1 px-1 py-3.5 transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="min-w-0 flex-1 basis-64">
            <span className="block font-medium break-words">{lab.title}</span>
            <span className="mt-0.5 block text-sm text-muted-foreground">{lab.summary}</span>
          </span>
          {lab.run && !failure ? (
            <LabRunStatus run={lab.run} />
          ) : lab.best ? (
            <span className="text-sm text-muted-foreground tabular-nums">
              Best {lab.best.score} of {lab.best.outOf}
            </span>
          ) : null}
        </Link>
      </li>
    )

  return (
    <li className="px-1 py-3.5">
      <p className="line-clamp-2 font-medium break-words">{lab.request}</p>
      {failure ? (
        <>
          <p role="alert" className="mt-1 text-sm text-destructive">
            {error || failure}
          </p>
          <div className="mt-2 flex gap-2">
            <Button variant="outline" className="min-h-10 rounded-full px-4" disabled={busy} onClick={() => void retry()}>
              Try again
            </Button>
            <Button
              variant="ghost"
              className="min-h-10 rounded-full px-4"
              onClick={() => void remove({ labId: lab.id })}
            >
              Delete
            </Button>
          </div>
        </>
      ) : lab.run ? (
        <div className="mt-1">
          <LabRunStatus run={lab.run} />
        </div>
      ) : null}
    </li>
  )
}

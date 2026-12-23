"use client"

/**
 * A project's Labs tab: ask for an interactive app, see the ones made so far
 * and how each is getting on, and open examples from other subjects.
 */
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import { useEffect, useId, useState, type FormEvent } from "react"

import { labAppProblem, LabAppWorking } from "@/components/labs/lab-app-status"
import { LabRunStatus, labRunError } from "@/components/labs/lab-run-status"
import { PageContainer, PageList, PageRow, PageTitle, SectionHeading } from "@/components/page-container"
import { useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { ProjectPage, projectHref, type ProjectUnit } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { LabAppState } from "@/convex/labApps"
import { LAB_WARNING, useLabConsent } from "@/hooks/use-lab-consent"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { createLabApp, runLab, syncLabApps } from "@/lib/client/labs"
import { LAB_EXAMPLES } from "@/lib/labs/examples"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/lab"

/** One lab as listed. */
type LabRow = NonNullable<FunctionReturnType<typeof api.labs.list>>["labs"][number]

/** Select value for a lab about the whole project. */
const WHOLE_PROJECT = "project"

/** Makes a row's link cover the whole row, so it can be pressed anywhere. */
const ROW_LINK =
  "after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"

/** A row that is one link, lit across its width when pointed at. */
const LINK_ROW = "relative transition-colors hover:bg-muted/40"

/** Renders a project's Labs tab. */
export function LabsHub({ projectId }: { projectId: string }) {
  const id = projectId as Id<"projects">
  const data = useQuery(api.labs.list, { projectId: id })
  // An unknown project has no units to read, so the second query waits for the first.
  const units = useQuery(api.units.listForProject, data ? { projectId: id } : "skip")?.units ?? []
  const labs = projectHref(projectId, "labs")
  const ask = useAskBlitz()

  // Labs made or deleted outside Blitz are noticed when the page opens or is come back to.
  useEffect(() => {
    /** Reads the folder. The list shows what changed; a failure leaves it as it was. */
    const sync = () => void syncLabApps(projectId)
    sync()
    window.addEventListener("focus", sync)
    return () => window.removeEventListener("focus", sync)
  }, [projectId])

  return (
    <ProjectPage projectId={projectId} tab="labs" ask={ask}>
      <PageContainer>
        <PageTitle>Labs</PageTitle>
        <LabRequest projectId={projectId} units={units} />

        {!data ? (
          <div className="mt-13 space-y-2" aria-busy="true" aria-label="Loading labs">
            <Skeleton className="h-16 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        ) : data.labs.length ? (
          <section aria-labelledby="your-labs">
            <SectionHeading id="your-labs">Your labs</SectionHeading>
            <PageList>
              {data.labs.map((lab) => {
                const href = `${labs}/${encodeURIComponent(String(lab.id))}`
                return lab.app ? (
                  <LabAppListItem key={lab.id} lab={lab} app={lab.app} href={href} />
                ) : (
                  <LabListItem key={lab.id} lab={lab} href={href} />
                )
              })}
            </PageList>
          </section>
        ) : null}

        {LAB_EXAMPLES.length ? (
          <section aria-labelledby="lab-examples">
            <SectionHeading id="lab-examples">Examples</SectionHeading>
            <p className="mb-2.5 text-base text-muted-foreground">
              Blitz made each of these from the request shown. Open one to try it.
            </p>
            <PageList>
              {LAB_EXAMPLES.map((example) => (
                <PageRow
                  key={example.slug}
                  className={LINK_ROW}
                  title={
                    <Link href={`${labs}/examples/${example.slug}`} className={ROW_LINK}>
                      {example.title}
                    </Link>
                  }
                  detail={`“${example.request}”`}
                  actions={<span className="text-[15px] text-muted-foreground max-md:hidden">{example.subject}</span>}
                />
              ))}
            </PageList>
          </section>
        ) : null}
      </PageContainer>
    </ProjectPage>
  )
}

/**
 * The box for asking for a lab, with the unit whose material it should use.
 * @param units The project's units, empty until they load.
 */
function LabRequest({ projectId, units }: { projectId: string; units: readonly ProjectUnit[] }) {
  const id = useId()
  const [request, setRequest] = useState("")
  const [unitId, setUnitId] = useState(WHOLE_PROJECT)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const consent = useLabConsent()
  const [warning, setWarning] = useState(false)

  /** Starts the lab, after the warning the first time. */
  function submit(event: FormEvent) {
    event.preventDefault()
    if (sending || !request.trim()) return
    if (consent.accepted) void make()
    else setWarning(true)
  }

  /** Has an agent start on the lab, and clears the box once it has. */
  async function make() {
    setSending(true)
    setError("")
    const result = await createLabApp(projectId, request, unitId === WHOLE_PROJECT ? undefined : unitId)
    setSending(false)
    if (result.error) setError(result.error)
    else setRequest("")
  }

  return (
    <form onSubmit={submit} className="mt-7 md:mt-8">
      <Label htmlFor={`${id}-request`} className="text-[15px]">
        What should Blitz make?
      </Label>
      <Textarea
        id={`${id}-request`}
        value={request}
        maxLength={MAX_LAB_REQUEST_CHARACTERS}
        placeholder="A simulator, a game, a marked exercise, a tool: say what you want to practise or try out"
        onChange={(event) => setRequest(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit()
        }}
        className="mt-2.5 min-h-28 rounded-xl px-3.5 py-3 text-base md:text-base"
      />
      <div className="mt-3.5 flex flex-col gap-3.5 md:flex-row md:items-center">
        {units.length ? (
          <div className="flex min-w-0 items-center gap-2.5 md:flex-1">
            <Label htmlFor={`${id}-unit`} className="shrink-0 text-[15px] font-normal text-muted-foreground">
              Based on
            </Label>
            <Select value={unitId} onValueChange={setUnitId}>
              <SelectTrigger
                id={`${id}-unit`}
                className="h-11 min-w-0 flex-1 rounded-xl px-3.5 text-base md:max-w-80"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={WHOLE_PROJECT}>The whole project</SelectItem>
                {units.map((unit) => (
                  <SelectItem key={unit.id} value={String(unit.id)}>
                    {unit.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <Button
          type="submit"
          variant="brand"
          size="pill"
          disabled={sending || !request.trim()}
          className="max-md:h-13 max-md:text-[17px] md:ml-auto"
        >
          {sending ? "Starting…" : "Make lab"}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-[15px] text-destructive">
          {error}
        </p>
      ) : null}
      <Dialog open={warning} onOpenChange={setWarning}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Labs are real apps</DialogTitle>
            <DialogDescription>{LAB_WARNING}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => setWarning(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              className="h-11"
              onClick={() => {
                consent.accept()
                setWarning(false)
                void make()
              }}
            >
              Make lab
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  )
}

/** One app lab: a link to it, with how the work on it stands. */
function LabAppListItem({ lab, app, href }: { lab: LabRow; app: LabAppState; href: string }) {
  const problem = lab.title ? null : labAppProblem(app)
  return (
    <PageRow
      className={LINK_ROW}
      title={
        <Link href={href} className={ROW_LINK}>
          <span className="line-clamp-2">{lab.title ?? lab.request}</span>
        </Link>
      }
      detail={problem ? <span className="text-destructive">{problem}</span> : lab.summary}
      actions={app.workingSince !== null ? <LabAppWorking since={app.workingSince} ready={Boolean(lab.title)} /> : null}
    />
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
      <PageRow
        className={LINK_ROW}
        title={
          <Link href={href} className={ROW_LINK}>
            {lab.title}
          </Link>
        }
        detail={lab.summary}
        actions={
          lab.run && !failure ? (
            <LabRunStatus run={lab.run} />
          ) : lab.best ? (
            <span className="text-[15px] text-muted-foreground tabular-nums">
              Best {lab.best.score} of {lab.best.outOf}
            </span>
          ) : null
        }
      />
    )

  return (
    <PageRow
      title={<span className="line-clamp-2">{lab.request}</span>}
      detail={!failure && lab.run ? <LabRunStatus run={lab.run} /> : null}
    >
      {failure ? (
        <>
          <p role="alert" className="mt-1 text-[15px] text-destructive">
            {error || failure}
          </p>
          <div className="mt-2.5 flex gap-2">
            <Button variant="secondary" size="pill-sm" disabled={busy} onClick={() => void retry()}>
              Try again
            </Button>
            <Button variant="ghost" size="pill-sm" onClick={() => void remove({ labId: lab.id })}>
              Delete
            </Button>
          </div>
        </>
      ) : null}
    </PageRow>
  )
}

"use client"

/**
 * One lab on the Labs page: its cover, with its title and how it is getting on
 * underneath. The whole tile opens the lab, once there is something to open.
 */
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import { useState, type ReactNode } from "react"

import { labAppProblem, LabAppWorking } from "@/components/labs/lab-app-status"
import { LabCover } from "@/components/labs/lab-cover"
import { LabRunStatus, labRunError } from "@/components/labs/lab-run-status"
import { Button } from "@/components/ui/button"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { LoadingIcon } from "@/components/ui/icon"
import { api } from "@/convex/_generated/api"
import type { LabAppState } from "@/convex/labApps"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { runLab } from "@/lib/client/labs"

/** One lab as listed. */
export type LabRow = NonNullable<FunctionReturnType<typeof api.labs.list>>["labs"][number]

/** Lays out a tile. With `href`, pressing anywhere on it goes there. */
function Tile({
  picture,
  title,
  href,
  children,
}: {
  picture: ReactNode
  title: string
  href?: string
  /** What goes under the title. */
  children?: ReactNode
}) {
  return (
    <li className="group relative min-w-0">
      <div className="grid aspect-square place-items-center overflow-hidden rounded-2xl bg-muted ring-1 ring-border transition-shadow group-has-[a:focus-visible]:ring-2 group-has-[a:focus-visible]:ring-ring group-has-[a:hover]:ring-2 group-has-[a:hover]:ring-brand md:aspect-[16/10]">
        {picture}
      </div>
      <h3 className="mt-2.5 text-[15px] leading-snug font-semibold break-words md:mt-3 md:text-[17px]">
        {href ? (
          <Link href={href} className="line-clamp-2 outline-none after:absolute after:inset-0">
            {title}
          </Link>
        ) : (
          <span className="line-clamp-2">{title}</span>
        )}
      </h3>
      <div className="mt-0.5 text-sm leading-snug break-words text-muted-foreground md:text-[15px]">{children}</div>
    </li>
  )
}

/** The unit a lab is about, or what it does when it isn't about one. */
function About({ lab }: { lab: LabRow }) {
  return <p className="line-clamp-2">{lab.unitTitle ?? lab.summary}</p>
}

/** Renders a lab of either kind. */
export function LabTile({ lab, href }: { lab: LabRow; href: string }) {
  return lab.app ? <AppTile lab={lab} app={lab.app} href={href} /> : <SingleFileTile lab={lab} href={href} />
}

/** An app lab. Its page has the request and the chat until it is ready, so it always opens. */
function AppTile({ lab, app, href }: { lab: LabRow; app: LabAppState; href: string }) {
  if (lab.title)
    return (
      <Tile picture={<LabCover labId={lab.id} title={lab.title} cover={lab.cover} />} title={lab.title} href={href}>
        {app.workingSince !== null ? <LabAppWorking since={app.workingSince} ready /> : <About lab={lab} />}
      </Tile>
    )
  if (app.workingSince === null)
    return (
      <Tile picture={<LabCover labId={lab.id} title={lab.request} cover={null} />} title={lab.request} href={href}>
        <p className="line-clamp-4 text-destructive">{labAppProblem(app)}</p>
      </Tile>
    )
  return (
    <Tile
      picture={<LoadingIcon aria-hidden="true" className="size-6 animate-spin text-brand motion-reduce:animate-none" />}
      title={lab.request}
      href={href}
    >
      <p role="status">
        Making it… <ElapsedTime since={app.workingSince} />
      </p>
    </Tile>
  )
}

/** A single-file lab: an example added to the project, or one made before labs were apps. */
function SingleFileTile({ lab, href }: { lab: LabRow; href: string }) {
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
      <Tile picture={<LabCover labId={lab.id} title={lab.title} cover={null} />} title={lab.title} href={href}>
        {lab.run && !failure ? (
          <LabRunStatus run={lab.run} />
        ) : lab.best ? (
          <p className="tabular-nums">
            Best {lab.best.score} of {lab.best.outOf}
          </p>
        ) : (
          <About lab={lab} />
        )}
      </Tile>
    )

  return (
    <Tile picture={<LabCover labId={lab.id} title={lab.request} cover={null} />} title={lab.request}>
      {failure ? (
        <>
          <p role="alert" className="text-destructive">
            {error || failure}
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button variant="secondary" size="pill-sm" disabled={busy} onClick={() => void retry()}>
              Try again
            </Button>
            <Button variant="ghost" size="pill-sm" onClick={() => void remove({ labId: lab.id })}>
              Delete
            </Button>
          </div>
        </>
      ) : lab.run ? (
        <LabRunStatus run={lab.run} />
      ) : null}
    </Tile>
  )
}

"use client"

/**
 * One lab on the Labs page: its cover, with its title and how it is getting on
 * underneath. Until it has a cover, the agent's latest steps are there instead.
 * The whole tile opens the lab, apart from its ⋯ menu.
 */
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import type { ReactNode } from "react"

import { LabActions } from "@/components/labs/lab-actions"
import { labAppProblem, LabAppWorking } from "@/components/labs/lab-app-status"
import { LabCover } from "@/components/labs/lab-cover"
import { LabTrail } from "@/components/labs/lab-trail"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import type { api } from "@/convex/_generated/api"
import { LAB_NOT_OPENING } from "@/lib/labs/app"

/** One lab as listed. */
export type LabRow = NonNullable<FunctionReturnType<typeof api.labs.list>>["labs"][number]

/** Lays out a tile. Pressing anywhere on it goes to `href`. */
function Tile({
  picture,
  title,
  href,
  actions,
  children,
}: {
  picture: ReactNode
  title: string
  href: string
  /** The lab's menu, beside its title. */
  actions: ReactNode
  /** What goes under the title. */
  children?: ReactNode
}) {
  return (
    <li className="group relative min-w-0">
      <div className="grid aspect-square place-items-center overflow-hidden rounded-2xl bg-muted ring-1 ring-border transition-shadow group-has-[a:focus-visible]:ring-2 group-has-[a:focus-visible]:ring-ring group-has-[a:hover]:ring-2 group-has-[a:hover]:ring-brand md:aspect-[16/10]">
        {picture}
      </div>
      <div className="mt-2.5 flex items-start gap-1 md:mt-3">
        <h3 className="min-w-0 flex-1 text-[15px] leading-snug font-semibold break-words md:text-[17px]">
          <Link href={href} className="line-clamp-2 outline-none after:absolute after:inset-0">
            {title}
          </Link>
        </h3>
        {actions}
      </div>
      <div className="mt-0.5 text-sm leading-snug break-words text-muted-foreground md:text-[15px]">{children}</div>
    </li>
  )
}

/** What a lab does, or the unit it is about when it doesn't say. */
function About({ lab }: { lab: LabRow }) {
  return <p className="line-clamp-2">{lab.summary || lab.unitTitle}</p>
}

/** What goes under a finished lab's title. */
function Status({ lab }: { lab: LabRow }) {
  if (lab.app.workingSince !== null) return <LabAppWorking since={lab.app.workingSince} ready />
  if (lab.app.error === LAB_NOT_OPENING) return <p className="text-destructive">{LAB_NOT_OPENING}</p>
  return <About lab={lab} />
}

/** Renders a lab. Its page has the request and the chat until it is ready, so it always opens. */
export function LabTile({ projectId, lab, href }: { projectId: string; lab: LabRow; href: string }) {
  const { app } = lab
  // The margins line its dots up with the title's first line without pushing down the text below.
  // It sits above the link that covers the tile.
  const actions = (
    <LabActions
      projectId={projectId}
      lab={lab}
      working={app.workingSince !== null}
      className="relative z-10 -mt-2 -mr-1.5 -mb-3 shrink-0"
    />
  )
  if (lab.title)
    return (
      <Tile
        picture={<LabCover labId={lab.id} title={lab.title} cover={lab.cover} />}
        title={lab.title}
        href={href}
        actions={actions}
      >
        <Status lab={lab} />
      </Tile>
    )
  if (app.workingSince === null)
    return (
      <Tile
        picture={<LabCover labId={lab.id} title={lab.request} cover={null} />}
        title={lab.request}
        href={href}
        actions={actions}
      >
        <p className="line-clamp-4 text-destructive">{labAppProblem(app)}</p>
      </Tile>
    )
  return (
    <Tile
      picture={<LabTrail steps={lab.steps} />}
      title={lab.request}
      href={href}
      actions={actions}
    >
      <p role="status">
        Making it… <ElapsedTime since={app.workingSince} />
      </p>
    </Tile>
  )
}

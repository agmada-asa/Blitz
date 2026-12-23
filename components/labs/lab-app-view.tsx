"use client"

/**
 * One lab, open: the shared page header over the app, which fills the screen.
 *
 * The app keeps the learner's work in its own folder, so this page saves
 * nothing. It can ask Blitz about what is on screen, have the lab changed or
 * fixed in the chat that made it, and delete it.
 */
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"

import { LabAppFrame, type LabAppHandle } from "@/components/labs/lab-app-frame"
import { chatHref, labAppProblem, LabAppWorking, LabChatLink } from "@/components/labs/lab-app-status"
import { ChangeDialog } from "@/components/labs/lab-change"
import { useLabWarning } from "@/components/labs/lab-warning"
import { EmptyPage } from "@/components/page-container"
import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { LAB_WARNING, useLabConsent } from "@/hooks/use-lab-consent"
import { useLabsSync } from "@/hooks/use-labs-sync"
import { labContext } from "@/lib/ask-blitz"
import { changeLabApp, removeLabApp } from "@/lib/client/labs"
import { LAB_NOT_OPENING } from "@/lib/labs/app"

/** One lab as its page reads it. */
type Lab = NonNullable<FunctionReturnType<typeof api.labs.get>>

/** Renders a lab's page, or what stands in for it while it loads and once it has been deleted. */
export function LabScreen({ projectId, labId }: { projectId: string; labId: string }) {
  const lab = useQuery(api.labs.get, { labId: labId as Id<"labs"> })
  if (lab) return <LabAppView projectId={projectId} labId={labId} lab={lab} />
  if (lab === undefined) return <LabLoading projectId={projectId} />
  return (
    <main>
      <EmptyPage title="This lab was deleted">
        <Button asChild variant="secondary" size="pill">
          <Link href={projectHref(projectId, "labs")}>Back to Labs</Link>
        </Button>
      </EmptyPage>
    </main>
  )
}

/** Holds the page's shape while the lab is read. */
function LabLoading({ projectId }: { projectId: string }) {
  const ask = useAskBlitz()
  const header = (
    <PageHeader
      back={{ href: projectHref(projectId, "labs"), label: "Labs" }}
      title={<span aria-hidden="true">&nbsp;</span>}
      titleAsHeading
    />
  )
  return (
    <AskBlitzLayout ask={ask} header={header} fill>
      <main className="space-y-4 px-5 py-6 md:px-8" aria-busy="true" aria-label="Loading lab">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </main>
    </AskBlitzLayout>
  )
}

/** Renders one lab. */
function LabAppView({ projectId, labId, lab }: { projectId: string; labId: string; lab: Lab }) {
  const { app } = lab
  const router = useRouter()
  const ask = useAskBlitz()
  const frame = useRef<LabAppHandle>(null)
  const askButton = useRef<HTMLButtonElement>(null)
  const [dialog, setDialog] = useState<"change" | "delete" | null>(null)
  const [error, setError] = useState("")
  const [deleting, setDeleting] = useState(false)
  /** Whether work has been asked for and the server hasn't answered. The ref also stops a second press before this shows. */
  const [asking, setAsking] = useState(false)
  const asked = useRef(false)
  const consent = useLabConsent()
  const warning = useLabWarning()
  const dismissError = useMutation(api.labApps.dismissError)
  const labs = projectHref(projectId, "labs")
  const { title } = lab
  // Deleting holds the lab the same way work does, and says so in its dialog.
  const working = !deleting && (asking || app.workingSince !== null)
  // Below, the lab is being opened again, and what goes wrong with that is shown there.
  const problem = error || (app.error === LAB_NOT_OPENING ? null : app.error)
  useLabsSync(projectId, working)

  /** Opens a chat about the lab, with what is on its screen attached. */
  async function askAbout(question?: string) {
    const trigger = askButton.current
    if (!title || !trigger) return
    const screen = (await frame.current?.describe()) ?? ""
    // A chat keeps the screen it started with, so asking from a different one starts another.
    const key = `lab:${labId}:${screen}`
    ask.ask(
      {
        key,
        passage: {
          id: key,
          projectId: lab.projectId,
          projectTitle: lab.projectTitle,
          title: `Lab: ${title}`,
          text: labContext({ title, summary: lab.summary ?? "", screen }),
          prompt: question,
        },
      },
      trigger
    )
  }

  /** Has an agent work on the lab, and shows why if it couldn't start. */
  async function work(kind: "create" | "change" | "fix", text?: string): Promise<boolean> {
    if (asked.current) return false
    asked.current = true
    setAsking(true)
    setError("")
    const result = await changeLabApp(labId, kind, text)
    asked.current = false
    setAsking(false)
    setError(result.error ?? "")
    return !result.error
  }

  /** Puts away what went wrong. */
  function dismiss() {
    setError("")
    void dismissError({ labId: lab.id }).catch(() => undefined)
  }

  /** Deletes the lab and goes back to the list. It stays open with the reason when it can't be. */
  async function remove() {
    setDeleting(true)
    const result = await removeLabApp(labId)
    setDeleting(false)
    setDialog(null)
    if (result.error) setError(result.error)
    else router.replace(labs)
  }

  const header = (
    <PageHeader
      back={{ href: labs, label: "Labs" }}
      title={title ?? "New lab"}
      titleAsHeading
      actions={
        <>
          {title ? (
            <AskBlitzButton
              ref={askButton}
              open={ask.open !== null}
              onClick={() => (ask.open ? ask.close() : void askAbout())}
            />
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-pill"
                className="text-xl leading-none text-muted-foreground"
                aria-label="Lab actions"
              >
                ⋯
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {title ? (
                <DropdownMenuItem disabled={working} onSelect={() => setDialog("change")}>
                  Change this lab
                </DropdownMenuItem>
              ) : null}
              {app.chatId ? (
                <DropdownMenuItem asChild>
                  <Link href={chatHref(app.chatId)}>Open its chat</Link>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={working}
                className="text-destructive data-[highlighted]:text-destructive"
                onSelect={() => setDialog("delete")}
              >
                Delete lab
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  )

  return (
    <AskBlitzLayout ask={ask} header={header} fill>
      <main className="flex h-full min-w-0 flex-col text-foreground">
        {title && (working || problem) ? (
          <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-5 py-2 md:px-8">
            {working ? (
              <>
                <LabAppWorking since={app.workingSince} ready />
                <span className="flex-1 text-[15px] text-muted-foreground max-md:hidden">
                  You can keep using it. The new version opens when it is ready.
                </span>
              </>
            ) : (
              <p role="alert" className="min-w-0 flex-1 text-[15px] text-destructive max-md:basis-full">
                {problem}
              </p>
            )}
            {app.chatId ? <LabChatLink chatId={app.chatId} /> : null}
            {working ? null : (
              <Button variant="ghost" size="pill-sm" onClick={dismiss}>
                Dismiss
              </Button>
            )}
          </div>
        ) : null}

        {/* The lab fills this. A long request, or the output of one that didn't start, scrolls. */}
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {title ? (
            <LabAppFrame
              key={app.revision}
              ref={frame}
              labId={labId}
              title={title}
              fixing={working}
              onAsk={(question) => void askAbout(question)}
              onFix={(log) => warning.ask("Fix it", () => void work("fix", log))}
            />
          ) : (
            <div className="mx-auto max-w-[784px] px-5 pt-7 pb-12 md:px-8 md:pt-13">
              <p className="text-lg leading-relaxed">{lab.request}</p>
              <div className="mt-4 space-y-4">
                {working ? (
                  <>
                    <LabAppWorking since={app.workingSince} ready={false} />
                    <p className="text-[15px] text-muted-foreground">
                      This can take a while. You can leave this page, or open its chat to watch and steer it.
                    </p>
                  </>
                ) : (
                  <p role="alert" className="text-[15px] text-destructive">
                    {error || labAppProblem(app)}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {app.chatId ? <LabChatLink chatId={app.chatId} /> : null}
                  {working ? null : (
                    <Button
                      variant="ghost"
                      size="pill-sm"
                      onClick={() => warning.ask("Make lab", () => void work("create"))}
                    >
                      Try again
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <ChangeDialog
          open={dialog === "change"}
          description={`${
            consent.accepted
              ? "Blitz works on it in the lab's chat, with full access to your computer."
              : `Blitz works on it in the lab's chat. ${LAB_WARNING}`
          } What you've done in it is kept.`}
          onOpenChange={(open) => setDialog(open ? "change" : null)}
          onChange={(request) => {
            consent.accept()
            return work("change", request)
          }}
        />
        {warning.dialog}
        <Dialog open={dialog === "delete"} onOpenChange={(open) => setDialog(open ? "delete" : null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Delete this lab?</DialogTitle>
              <DialogDescription>
                Its folder and everything you&apos;ve done in it are deleted. This can&apos;t be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" className="h-11" onClick={() => setDialog(null)}>
                Cancel
              </Button>
              <Button variant="destructive" className="h-11" disabled={deleting} onClick={() => void remove()}>
                {deleting ? "Deleting…" : "Delete lab"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </AskBlitzLayout>
  )
}
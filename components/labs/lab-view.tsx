"use client"

/**
 * One lab, open: a slim bar over the lab itself, which fills the screen.
 *
 * This page is the lab's memory. The frame starts fresh every time, so what
 * the learner has done is read before it opens and saved here as it changes.
 * From here they can also ask Blitz about what is on screen, have the lab
 * changed, go back a version, or start over.
 */
import { ConvexHttpClient } from "convex/browser"
import { useConvex, useMutation, useQuery } from "convex/react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"

import { LabFrame, type LabFrameHandle, type LabStart } from "@/components/labs/lab-frame"
import { LabRunStatus, labRunError } from "@/components/labs/lab-run-status"
import { PageContainer } from "@/components/page-container"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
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
import { ArrowLeftIcon, ChatIcon } from "@/components/ui/icon"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { labContext } from "@/lib/ask-blitz"
import { runLab } from "@/lib/client/labs"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/lab"
import { withSavedValue, type LabMessage, type LabScore } from "@/lib/labs/protocol"

/** How long to gather changes before saving them. A lab that never stops changing is still saved this often. */
const SAVE_DELAY_MS = 400

/**
 * Reads a lab's progress each time its frame starts, and saves what the lab
 * changes.
 *
 * A lab is used on one page at a time. Starting it here takes it from any other
 * page, which stops saving and shows where it went (`elsewhere`), so a copy left
 * open on a computer can't write over what is done on a phone.
 * @param restart Starts the frame again. Called when the learner comes back to
 *   this page and the lab has been used somewhere else since.
 */
function useLabProgress(labId: Id<"labs">, restart: () => void) {
  const convex = useConvex()
  const [page] = useState(() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`)
  const usedOn = useQuery(api.labs.usedOn, { labId })
  /** Whether the lab has started here, so another page having it means it was taken. */
  const [started, setStarted] = useState(false)
  const open = useMutation(api.labs.openProgress)
  const save = useMutation(api.labs.saveProgress)
  const record = useMutation(api.labs.recordAttempt)
  const startOver = useMutation(api.labs.startOver)
  /** Everything saved, as this page knows it. */
  const saved = useRef<Record<string, unknown>>({})
  /** Changes not stored yet. */
  const waiting = useRef<Record<string, unknown>>({})
  const timer = useRef<number | undefined>(undefined)
  /** Settles once everything sent so far has been stored or refused. */
  const settled = useRef<Promise<unknown>>(Promise.resolve())

  /** Runs after every write already sent has settled, and holds the next start until this one has too. */
  const track = useCallback((write: Promise<unknown>, failure: string) => {
    settled.current = Promise.all([
      settled.current,
      write.catch((error: unknown) => console.error(failure, error)),
    ])
  }, [])

  /** Saves now, if anything is waiting. Changes that couldn't be saved go with the next ones. */
  const flush = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    const changed = waiting.current
    if (!Object.keys(changed).length) return
    waiting.current = {}
    track(
      save({ labId, page, changed: JSON.stringify(changed) }).catch((error: unknown) => {
        waiting.current = { ...changed, ...waiting.current }
        throw error
      }),
      "Lab progress could not be saved"
    )
  }, [labId, page, save, track])

  /**
   * Returns what a frame starts from. The page may have been open for an hour
   * when a changed version arrives, so this is read as each frame starts, once
   * the last frame's work is stored. Anything that couldn't be is put on top.
   */
  const begin = useCallback(async (): Promise<LabStart> => {
    flush()
    await settled.current
    const progress = await open({ labId, page })
    saved.current = { ...(JSON.parse(progress.saved) as Record<string, unknown>), ...waiting.current }
    setStarted(true)
    return { saved: saved.current, attempts: progress.attempts }
  }, [flush, labId, open, page])

  /** Starts the lab here again, taking it from wherever it is being used. */
  const resume = useCallback(() => {
    setStarted(false)
    restart()
  }, [restart])

  /** Forgets what is saved, along with anything still waiting to be. */
  const clear = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
    waiting.current = {}
    saved.current = {}
    track(startOver({ labId, page }), "The lab could not be started over")
  }, [labId, page, startOver, track])

  /** Keeps a score, so a version arriving straight after starts with it. */
  const score = useCallback(
    (attempt: LabScore) => track(record({ labId, ...attempt }), "A lab's score could not be saved"),
    [labId, record, track]
  )

  useEffect(() => {
    if (!started) return
    let active = true
    /**
     * Carries on here when the learner comes back. The live connection of a
     * phone waking up can be dead for up to a minute without knowing it, and
     * would answer from what it last heard, so this asks with its own request.
     */
    async function returned() {
      if (document.hidden) return
      const now = await new ConvexHttpClient(convex.url).query(api.labs.usedOn, { labId }).catch(() => page)
      if (active && now !== page) resume()
    }
    document.addEventListener("visibilitychange", returned)
    window.addEventListener("focus", returned)
    return () => {
      active = false
      document.removeEventListener("visibilitychange", returned)
      window.removeEventListener("focus", returned)
    }
  }, [convex, labId, page, resume, started])

  /** Takes one value from the lab, and saves it with any others shortly after. */
  const keep = useCallback(
    (key: string, value: unknown) => {
      const next = withSavedValue(saved.current, key, value)
      if (!next) return console.warn("A lab tried to save more than Blitz keeps", { key })
      saved.current = next
      waiting.current = { ...waiting.current, [key]: value }
      timer.current ??= window.setTimeout(flush, SAVE_DELAY_MS)
    },
    [flush]
  )

  useEffect(() => {
    window.addEventListener("pagehide", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      flush()
    }
  }, [flush])

  /** Whether another page has the lab now. */
  const elsewhere = started && usedOn !== undefined && usedOn !== page
  return { begin, keep, score, clear, resume, elsewhere }
}

/** Renders one lab. */
export function LabView({ projectId, labId }: { projectId: string; labId: string }) {
  const id = labId as Id<"labs">
  const router = useRouter()
  const lab = useQuery(api.labs.get, { labId: id })
  /** Goes up each time the lab should start again. */
  const [round, setRound] = useState(0)
  const progress = useLabProgress(
    id,
    useCallback(() => setRound((value) => value + 1), [])
  )
  const undo = useMutation(api.labs.undo)
  const remove = useMutation(api.labs.remove)
  const dismiss = useMutation(api.labs.dismissRun)
  const now = useMinuteClock()
  const ask = useAskBlitz()
  const frame = useRef<LabFrameHandle>(null)
  const askButton = useRef<HTMLButtonElement>(null)
  const lastScore = useRef<string>(undefined)
  /** What stopped the lab, by the version and round it happened in. */
  const [crash, setCrash] = useState<{ key: string; message: string }>()
  const [dialog, setDialog] = useState<"change" | "delete" | null>(null)
  const [error, setError] = useState("")
  const labs = `/projects/${encodeURIComponent(projectId)}/labs`

  if (lab === null)
    return (
      <PageContainer>
        <h1 className="font-heading text-2xl font-semibold">This lab was deleted</h1>
        <Button asChild variant="outline" className="mt-5 min-h-11 rounded-full">
          <Link href={labs}>Back to labs</Link>
        </Button>
      </PageContainer>
    )

  const frameKey = `${lab?.current?.id}:${round}`
  const crashed = crash?.key === frameKey ? crash.message : null
  const failure = labRunError(lab?.run ?? null, now)
  const running = Boolean(lab?.run && !failure)

  /** Opens a chat about the lab, with what is on its screen attached. */
  async function askAbout(question?: string) {
    if (!lab?.current || !askButton.current) return
    const trigger = askButton.current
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
          title: `Lab: ${lab.current.title}`,
          text: labContext({ ...lab.current, screen, lastScore: lastScore.current }),
          prompt: question,
        },
      },
      trigger
    )
  }

  /** Does what the lab asked for. */
  function receive(message: LabMessage) {
    if (message.type === "save") progress.keep(message.key, message.value)
    else if (message.type === "score") {
      lastScore.current = `${message.attempt.score} of ${message.attempt.outOf}`
      progress.score(message.attempt)
    } else if (message.type === "ask") void askAbout(message.question)
    else if (message.type === "crash") setCrash({ key: frameKey, message: message.message })
  }

  /** Starts the lab again from what is saved, or from nothing. */
  function restart(fresh: boolean) {
    if (fresh) progress.clear()
    progress.resume()
  }

  /** Starts a run and shows why if it couldn't. */
  async function run(kind: "create" | "change" | "fix", request?: string) {
    const result = await runLab(labId, kind, request)
    setError(result.error ?? "")
    return !result.error
  }

  const page = (
    <main className="flex h-svh min-w-0 flex-col text-foreground lg:h-full">
      <header className="flex shrink-0 items-center gap-1 px-3 py-2 sm:px-6">
        <Button asChild variant="ghost" size="icon" className="size-10 shrink-0 rounded-full">
          <Link href={labs} aria-label="Back to labs">
            <ArrowLeftIcon aria-hidden="true" />
          </Link>
        </Button>
        <h1 className="min-w-0 flex-1 truncate font-heading text-base font-semibold sm:text-lg">
          {lab?.current?.title ?? (lab ? "New lab" : "")}
        </h1>
        {lab?.current ? (
          <>
            <Button
              ref={askButton}
              variant="ghost"
              className="min-h-10 shrink-0 rounded-full px-3"
              onClick={() => void askAbout()}
            >
              <ChatIcon aria-hidden="true" /> Ask Blitz
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-10 shrink-0 rounded-full" aria-label="Lab actions">
                  <span aria-hidden="true" className="text-xl leading-none">
                    ⋯
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={running} onSelect={() => setDialog("change")}>
                  Change this lab
                </DropdownMenuItem>
                {lab.canUndo ? (
                  <DropdownMenuItem disabled={running} onSelect={() => void undo({ labId: id })}>
                    Undo last change
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuItem onSelect={() => restart(true)}>Start over</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive data-[highlighted]:text-destructive"
                  onSelect={() => setDialog("delete")}
                >
                  Delete lab
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : null}
      </header>

      {lab?.current && (running || failure || error) ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-y border-border px-5 py-2 sm:px-8">
          {running && lab.run ? (
            <>
              <LabRunStatus run={lab.run} />
              <span className="text-sm text-muted-foreground">You can keep using this version.</span>
            </>
          ) : (
            <>
              <p role="alert" className="min-w-0 flex-1 text-sm text-destructive">
                {error || failure}
              </p>
              {lab.run && failure ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-9 rounded-full px-4"
                  onClick={() => lab.run && void run(lab.run.kind, lab.run.request)}
                >
                  Try again
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="min-h-9"
                onClick={() => {
                  setError("")
                  if (lab.run) void dismiss({ labId: id, runId: lab.run.id })
                }}
              >
                Dismiss
              </Button>
            </>
          )}
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1">
        {lab?.current && progress.elsewhere ? (
          <div className="mx-auto max-w-xl px-5 py-10 sm:px-8">
            <h2 className="font-heading text-xl font-semibold">You opened this lab somewhere else</h2>
            <p className="mt-2 text-muted-foreground">This page will pick up from where you got to.</p>
            <Button className="mt-5 min-h-11 rounded-full px-5" onClick={progress.resume}>
              Carry on here
            </Button>
          </div>
        ) : lab?.current ? (
          <>
            <LabFrame
              key={frameKey}
              ref={frame}
              compiled={lab.current.compiled}
              title={lab.current.title}
              begin={progress.begin}
              onMessage={receive}
              onLoadError={() => setCrash({ key: frameKey, message: "" })}
            />
            {crashed !== null ? (
              <CrashScreen
                message={crashed}
                fixing={running}
                onReload={() => restart(false)}
                onStartOver={() => restart(true)}
                onFix={() => void run("fix", `It stopped while being used: ${crashed}`)}
              />
            ) : null}
          </>
        ) : lab ? (
          <div className="mx-auto max-w-2xl px-5 py-10 sm:px-8">
            <p className="text-lg">{lab.request}</p>
            <div className="mt-4">
              {lab.run && !failure ? (
                <LabRunStatus run={lab.run} />
              ) : (
                <>
                  <p role="alert" className="text-sm text-destructive">
                    {error || failure}
                  </p>
                  <Button className="mt-3 min-h-11 rounded-full px-5" onClick={() => void run("create")}>
                    Try again
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4 px-5 py-6 sm:px-8" aria-label="Loading lab">
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-64 w-full rounded-xl" />
          </div>
        )}
      </div>

      <ChangeDialog
        open={dialog === "change"}
        onOpenChange={(open) => setDialog(open ? "change" : null)}
        onChange={(request) => run("change", request)}
      />
      <Dialog open={dialog === "delete"} onOpenChange={(open) => setDialog(open ? "delete" : null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this lab?</DialogTitle>
            <DialogDescription>Your progress and scores in it are deleted too. This can&apos;t be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" className="h-11" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              className="h-11"
              onClick={() => {
                router.replace(labs)
                void remove({ labId: id })
              }}
            >
              Delete lab
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )

  return <AskBlitzLayout ask={ask}>{page}</AskBlitzLayout>
}

/** Covers a lab whose code stopped, with ways to carry on. An empty message means it never loaded. */
function CrashScreen({
  message,
  fixing,
  onReload,
  onStartOver,
  onFix,
}: {
  message: string
  fixing: boolean
  onReload: () => void
  onStartOver: () => void
  onFix: () => void
}) {
  return (
    <div className="absolute inset-0 overflow-y-auto bg-background px-5 py-10 sm:px-8">
      <div className="mx-auto max-w-xl">
        <h2 className="font-heading text-xl font-semibold">{message ? "This lab stopped working" : "This lab didn't load"}</h2>
        <p className="mt-2 text-muted-foreground">
          {message
            ? "Your progress is saved. Open it again, or have Blitz find and fix the fault."
            : "Check that Blitz is still running, then open it again."}
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button className="min-h-11 rounded-full px-5" onClick={onReload}>
            Open again
          </Button>
          {message ? (
            <>
              <Button variant="outline" className="min-h-11 rounded-full px-5" disabled={fixing} onClick={onFix}>
                {fixing ? "Fixing…" : "Fix it"}
              </Button>
              <Button variant="ghost" className="min-h-11 rounded-full px-5" onClick={onStartOver}>
                Clear progress and start over
              </Button>
            </>
          ) : null}
        </div>
        {message ? <p className="mt-6 font-mono text-xs break-words text-muted-foreground">{message}</p> : null}
      </div>
    </div>
  )
}

/** Asks what to change about a lab. */
function ChangeDialog({
  open,
  onOpenChange,
  onChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Starts the change; resolves to whether it did. */
  onChange: (request: string) => Promise<boolean>
}) {
  const [request, setRequest] = useState("")
  const [sending, setSending] = useState(false)

  /** Sends the change and closes. What was typed stays if it couldn't start. */
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending || !request.trim()) return
    setSending(true)
    const started = await onChange(request)
    setSending(false)
    if (started) setRequest("")
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change this lab</DialogTitle>
          <DialogDescription>Your progress and scores are kept, and you can undo the change.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="lab-change">What should be different?</Label>
            <Textarea
              id="lab-change"
              value={request}
              maxLength={MAX_LAB_REQUEST_CHARACTERS}
              placeholder="Make it harder, add another round, use a different text"
              onChange={(event) => setRequest(event.target.value)}
              className="min-h-24"
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" className="h-11" disabled={sending || !request.trim()}>
              {sending ? "Starting…" : "Change lab"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

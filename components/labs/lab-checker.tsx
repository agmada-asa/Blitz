"use client"

/**
 * Tries out new labs unseen before a learner gets them.
 *
 * It sits in the app shell, so whichever Blitz window is open picks up a draft
 * and runs it in the same sandbox it will be used in, at the size of a phone:
 * it has to open, fit, pass its own checks and survive its buttons being
 * pressed. The report goes to the server, which keeps the draft or has the
 * agent fix it. The kit's `checkLab` does the looking.
 *
 * A window claims a draft before running it. That keeps two windows off the
 * same one, and counts the starts, so a draft that freezes Blitz isn't run
 * again on every reload.
 */
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { usePathname } from "next/navigation"
import { Component, useEffect, useRef, useState } from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { LabFrame } from "@/components/labs/lab-frame"
import { api } from "@/convex/_generated/api"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { labCheckFree } from "@/lib/labs/lab"
import type { LabCheckReport } from "@/lib/labs/protocol"

/** Longest a draft may take to report; its own checks and presses fit well inside this. */
const CHECK_TIMEOUT_MS = 60_000
/** Wait before sending a report again, or loading the kit again, when Blitz's server didn't answer. */
const RETRY_MS = 5_000
/** Times either is tried, which is long enough for an update to restart the server. */
const MAX_RETRIES = 24
/** Wait before looking for drafts again after the data can't be read. */
const RECOVER_MS = 30_000

/** One draft waiting to be tried out. */
type Draft = FunctionReturnType<typeof api.labs.toCheck>[number]

/** Returns this window's ID, which it keeps when it reloads. */
function windowId(): string {
  const key = "blitz.lab-checker"
  // Not `crypto.randomUUID`, which a phone opening Blitz over plain HTTP doesn't have.
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  try {
    const kept = sessionStorage.getItem(key)
    if (!kept) sessionStorage.setItem(key, id)
    return kept ?? id
  } catch {
    // Without storage, a reload counts as another window.
    return id
  }
}

/** Sends a report, trying again while the server is away. Returns whether it was taken. */
async function sendReport(draft: Draft, report: LabCheckReport): Promise<boolean> {
  const { labId, runId, repairs } = draft
  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    if (attempt) await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS))
    const response = await fetch("/api/labs/checked", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ labId, runId, repairs, report }),
    }).catch(() => null)
    if (response?.ok) return true
    // Refused rather than missed, so sending the same again won't help.
    if (response && response.status < 500) return false
  }
  return false
}

/** Tries out one draft and reports once. */
function DraftCheck({ draft, onDone }: { draft: Draft; onDone: () => void }) {
  const sent = useRef(false)
  const [reporting, setReporting] = useState(false)
  /** Times the kit couldn't be loaded, which isn't the lab's fault. */
  const [missed, setMissed] = useState(0)
  const notify = useBackgroundNotice()
  const pathname = usePathname()

  /** Sends the report, once, and says the lab is ready unless the learner is already looking at it. */
  async function report(result: LabCheckReport) {
    if (sent.current) return
    sent.current = true
    setReporting(true)
    const taken = await sendReport(draft, result)
    latest.current.finish(taken && !result.problems.length)
  }

  /** Lets the next draft be tried out, after saying when this one is ready to open. */
  function finish(ready: boolean) {
    const labs = `/projects/${draft.projectId}/labs`
    if (ready && pathname !== labs && pathname !== `${labs}/${draft.labId}`)
      notify(`${draft.title} is ready.`, `${labs}/${draft.labId}`, "Open lab", `lab:${draft.labId}`)
    onDone()
  }

  const latest = useRef({ report, finish })
  useEffect(() => {
    latest.current = { report, finish }
  })

  useEffect(() => {
    const timer = window.setInterval(() => {
      // A background window runs slowly, which isn't the lab's fault.
      if (document.hidden) return
      window.clearInterval(timer)
      void latest.current.report({
        problems: ["It never finished opening. Look for work that never ends."],
        passed: 0,
      })
    }, CHECK_TIMEOUT_MS)
    return () => window.clearInterval(timer)
  }, [missed])

  /** Loads the kit again shortly, or leaves the draft for later. */
  function loadAgain() {
    window.setTimeout(() => {
      if (missed + 1 < MAX_RETRIES) setMissed(missed + 1)
      else latest.current.finish(false)
    }, RETRY_MS)
  }

  if (reporting) return null
  return (
    // Kept inside the window, since browsers slow down frames that are out of view.
    <div aria-hidden="true" inert className="pointer-events-none fixed right-0 bottom-0 -z-10 h-[740px] w-[360px] opacity-0">
      <LabFrame
        key={missed}
        compiled={draft.compiled}
        title="Trying out a lab"
        mode="check"
        onMessage={(message) => {
          if (message.type === "report") void report(message.report)
        }}
        onLoadError={loadAgain}
      />
    </div>
  )
}

/** Tries out waiting drafts one at a time, each in one window. */
function DraftQueue() {
  const drafts = useQuery(api.labs.toCheck)
  const claim = useMutation(api.labs.claimCheck)
  const now = useMinuteClock()
  const [by] = useState(windowId)
  const [draft, setDraft] = useState<Draft>()
  const [claiming, setClaiming] = useState(false)

  useEffect(() => {
    if (draft || claiming) return
    const next = drafts?.find((candidate) => labCheckFree(candidate.check, by, now))
    if (!next) return
    // The claim is outside React, and holds this off until it is answered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setClaiming(true)
    const { labId, runId, repairs } = next
    claim({ labId, runId, repairs, by }).then(
      (claimed) => {
        if (claimed) setDraft(next)
        setClaiming(false)
      },
      () => window.setTimeout(() => setClaiming(false), RETRY_MS)
    )
  }, [by, claim, claiming, draft, drafts, now])

  return draft ? (
    <DraftCheck key={`${draft.runId}:${draft.repairs}`} draft={draft} onDone={() => setDraft(undefined)} />
  ) : null
}

/**
 * Keeps a failure to read drafts away from the rest of Blitz, which this sits
 * beside on every page. An update can open a window before the database has the
 * functions it needs, so it looks again a little later.
 */
export class LabChecker extends Component<object, { failed: boolean }> {
  state = { failed: false }
  /** The wait before looking again. */
  timer: number | undefined

  /** Stops looking for now. */
  static getDerivedStateFromError() {
    return { failed: true }
  }

  /** Plans to look again. */
  componentDidCatch(error: unknown) {
    console.warn("Labs can't be tried out yet", error)
    window.clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.setState({ failed: false }), RECOVER_MS)
  }

  /** Drops the wait with the page. */
  componentWillUnmount() {
    window.clearTimeout(this.timer)
  }

  /** Renders the queue unless it has just failed. */
  render() {
    return this.state.failed ? null : <DraftQueue />
  }
}

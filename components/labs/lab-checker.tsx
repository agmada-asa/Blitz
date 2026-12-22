"use client"

/**
 * Tries out new labs unseen before a learner gets them.
 *
 * It sits in the app shell, so whichever Blitz window is open picks up a draft
 * and runs it in the same sandbox it will be used in, at the size of a phone:
 * it has to open, fit, pass its own checks and survive its buttons being
 * pressed. The report goes to the server, which keeps the draft or has the
 * agent fix it. The kit's `checkLab` does the looking.
 */
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { LabFrame } from "@/components/labs/lab-frame"
import { api } from "@/convex/_generated/api"
import type { LabCheckReport } from "@/lib/labs/protocol"

/** Longest a draft may take to report; its own checks and presses fit well inside this. */
const CHECK_TIMEOUT_MS = 60_000

/** One draft waiting to be tried out. */
type Draft = FunctionReturnType<typeof api.labs.toCheck>[number]

/** Tries out one draft and reports once. */
function DraftCheck({ draft }: { draft: Draft }) {
  const sent = useRef(false)
  const [done, setDone] = useState(false)
  const notify = useBackgroundNotice()
  const pathname = usePathname()

  /**
   * Sends the report, once, and says the lab is ready unless the learner is
   * already looking at it. If it can't be saved, the next window to open tries again.
   */
  function report(result: LabCheckReport) {
    if (sent.current) return
    sent.current = true
    setDone(true)
    const { labId, projectId, runId, repairs, title } = draft
    const labs = `/projects/${projectId}/labs`
    void fetch("/api/labs/checked", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ labId, runId, repairs, report: result }),
    })
      .then((response) => {
        if (response.ok && !result.problems.length && pathname !== labs && pathname !== `${labs}/${labId}`)
          notify(`${title} is ready.`, `${labs}/${labId}`, "Open lab", `lab:${labId}`)
      })
      .catch(() => undefined)
  }
  const latest = useRef(report)
  useEffect(() => {
    latest.current = report
  })

  useEffect(() => {
    const timer = window.setInterval(() => {
      // A background window runs slowly, which isn't the lab's fault.
      if (document.hidden) return
      window.clearInterval(timer)
      latest.current({ problems: ["It never finished opening. Look for work that never ends."], passed: 0 })
    }, CHECK_TIMEOUT_MS)
    return () => window.clearInterval(timer)
  }, [])

  if (done) return null
  return (
    // Kept inside the window, since browsers slow down frames that are out of view.
    <div aria-hidden="true" inert className="pointer-events-none fixed right-0 bottom-0 -z-10 h-[740px] w-[360px] opacity-0">
      <LabFrame
        compiled={draft.compiled}
        title="Trying out a lab"
        mode="check"
        onMessage={(message) => {
          if (message.type === "report") report(message.report)
        }}
      />
    </div>
  )
}

/** Tries out waiting drafts, one at a time. */
export function LabChecker() {
  const drafts = useQuery(api.labs.toCheck)
  const draft = drafts?.[0]
  return draft ? <DraftCheck key={`${draft.runId}:${draft.repairs}`} draft={draft} /> : null
}

"use client"

/**
 * Updating a lesson from files that arrived after it was planned: whether an
 * update is running, starting one, and clearing the message of one that
 * failed. `teach-update-notice.tsx` shows it and `teach-session.tsx` places it.
 */

import { useCallback, useState } from "react"
import { useMutation } from "convex/react"

import type { LoadedUnit } from "@/components/learn/use-lesson-progress"
import { api } from "@/convex/_generated/api"
import { startTeachUpdate } from "@/lib/client/teach-update"
import { isTeachUpdateRunning } from "@/lib/teach-updates"

/**
 * Follows and controls a lesson's update. Its messages last as long as the
 * unit's page is open.
 * @param unit The unit whose lesson it is.
 * @param now The current time, for noticing an update that stopped reporting.
 */
export function useLessonUpdate(unit: LoadedUnit, now: number) {
  const lessonUpdate = unit.teach?.update ?? null
  const updating = isTeachUpdateRunning(lessonUpdate?.run, now)
  const [startingUpdate, setStartingUpdate] = useState(false)
  const [updateStartError, setUpdateStartError] = useState<string | null>(null)

  /** Starts updating the lesson from its new files; progress arrives from Convex. */
  const updateLesson = useCallback(async () => {
    setStartingUpdate(true)
    setUpdateStartError(null)
    setUpdateStartError(await startTeachUpdate(String(unit.id)))
    setStartingUpdate(false)
  }, [unit.id])

  const dismissTeachUpdate = useMutation(api.teachUpdates.dismissFailure)
  const [dismissingUpdate, setDismissingUpdate] = useState(false)

  /**
   * Clears the update error: one that only this page saw (the update could
   * not start) and any failed update saved on the lesson. If clearing the
   * saved one fails, its error stays and says so.
   */
  const dismissUpdateError = useCallback(async () => {
    setUpdateStartError(null)
    const run = lessonUpdate?.run
    if (run?.status !== "failed") return
    setDismissingUpdate(true)
    try {
      await dismissTeachUpdate({ unitId: unit.id, startedAt: run.startedAt })
    } catch {
      setUpdateStartError("This message could not be dismissed. Try again.")
    } finally {
      setDismissingUpdate(false)
    }
  }, [dismissTeachUpdate, lessonUpdate?.run, unit.id])

  return {
    lessonUpdate,
    updating,
    startingUpdate,
    updateStartError,
    updateLesson,
    dismissingUpdate,
    dismissUpdateError,
  }
}

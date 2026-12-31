/**
 * Remembers what the Today panel last showed, in this browser, so the Library
 * can draw it at once while the live figures load (`hooks/use-today.ts`).
 *
 * The two query answers are saved rather than the finished summary, because
 * the summary is only right for the day it was made. Joining them again with
 * the current time moves the days on, so a panel saved last night opens this
 * morning with today's date, an empty bar for today and the streak as it stands.
 */

import { summarizeToday, type DayHistory, type TodayActivity } from "../progress.ts"
import { localStore } from "./browser-storage.ts"

/** Local storage key for the last answers. Bump the suffix when their shape changes. */
export const LAST_TODAY_KEY = "blitz_last_today_v1"

/** The lesson to continue, as far as this checks it; the rest is as the query gave it. */
type SavedResume = { sectionIds: string[]; taughtSectionIds: string[] }

/** What is saved: both answers, and the timezone their days were counted in. */
type SavedToday<Resume> = {
  history: DayHistory
  live: TodayActivity<Resume>
  tzOffsetMinutes: number
}

/** Saves the answers behind the summary on screen. Does nothing lasting where storage is blocked. */
export function saveLastToday<Resume extends SavedResume | null>(saved: SavedToday<Resume>): void {
  localStore.setItem(LAST_TODAY_KEY, JSON.stringify(saved))
}

/** Reads the saved answers as stored, which stay equal between reads until they change. */
export function readLastToday(): string | null {
  return localStore.getItem(LAST_TODAY_KEY)
}

/** Whether a stored value has every part the summary and the panel read. */
function isSavedToday(value: unknown): value is SavedToday<SavedResume | null> {
  const saved = value as Partial<SavedToday<SavedResume | null>> | null
  const live = saved?.live
  return (
    Array.isArray(saved?.history?.days) &&
    Array.isArray(live?.answers) &&
    Array.isArray(live.milestones) &&
    typeof live.goal === "number" &&
    typeof live.dueConcepts === "number" &&
    (live.resume === null ||
      (Array.isArray(live.resume?.sectionIds) && Array.isArray(live.resume.taughtSectionIds)))
  )
}

/**
 * Builds the summary for `now` from saved answers.
 * @param raw What `readLastToday` returned.
 * @param tzOffsetMinutes The browser's `Date#getTimezoneOffset()`.
 * @returns Undefined when nothing usable is saved, or it was saved in another
 *   timezone or later than `now`, whose days wouldn't line up.
 */
export function lastTodaySummary<Resume extends SavedResume | null>(
  raw: string | null,
  tzOffsetMinutes: number,
  now: number
): ReturnType<typeof summarizeToday<Resume>> | undefined {
  if (!raw) return undefined
  try {
    const saved: unknown = JSON.parse(raw)
    if (!isSavedToday(saved) || saved.tzOffsetMinutes !== tzOffsetMinutes) return undefined
    const summary = summarizeToday(saved.history, saved.live as TodayActivity<Resume>, tzOffsetMinutes, now)
    return saved.history.days.some(([day]) => day > summary.today) ? undefined : summary
  } catch {
    return undefined
  }
}

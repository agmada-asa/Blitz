/**
 * Checks the figures the Library opens with before the database answers: they
 * match the summary they were saved from, follow the calendar since, and are
 * left out when they can't be trusted.
 */

import assert from "node:assert/strict"
import test from "node:test"

import { lastTodaySummary, readLastToday, saveLastToday } from "../lib/client/last-today.ts"
import { localDayStart, summarizeToday, type DayHistory } from "../lib/progress.ts"

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
/** British Summer Time, so local days don't start at midnight UTC. */
const TZ = -60
const NOON = Date.UTC(2026, 6, 15, 12)

/** Three days' study before 15 July, and one right answer on the day. */
const history: DayHistory = {
  days: [
    ["2026-07-12", 40],
    ["2026-07-13", 60],
    ["2026-07-14", 80],
  ],
  carry: { run: 4, at: NOON - DAY },
}
const live = {
  answers: [{ occurredAt: NOON, correct: true }],
  milestones: [{ kind: "section" as const, occurredAt: NOON }],
  goal: 50,
  reminderHour: 18,
  resume: { unitTitle: "Routing", sectionIds: ["a", "b"], taughtSectionIds: ["a"] },
  dueConcepts: 3,
}
const saved = JSON.stringify({ history, live, tzOffsetMinutes: TZ })

test("saved answers give back the summary they were saved from", () => {
  saveLastToday({ history, live, tzOffsetMinutes: TZ })
  assert.deepEqual(lastTodaySummary(readLastToday(), TZ, NOON), summarizeToday(history, live, TZ, NOON))
})

test("on a later day they count as earlier study, not today's", () => {
  const today = summarizeToday(history, live, TZ, NOON)
  const justAfterMidnight = localDayStart(NOON, TZ) + DAY
  const next = lastTodaySummary(saved, TZ, justAfterMidnight)
  assert.ok(next)
  assert.equal(next.today, "2026-07-16")
  assert.equal(next.todayXp, 0)
  assert.equal(next.answeredToday, 0)
  assert.equal(next.streak.current, today.streak.current)
  assert.equal(next.streak.todayStudied, false)
  assert.deepEqual(next.week.at(-2), { day: "2026-07-15", xp: today.todayXp })

  // After a break too long to forgive, the streak is gone rather than remembered.
  assert.equal(lastTodaySummary(saved, TZ, NOON + 10 * DAY)?.streak.current, 0)
})

test("answers that can't be trusted are left out", () => {
  const without = (part: object) => JSON.stringify({ history, live: { ...live, ...part }, tzOffsetMinutes: TZ })
  const cases: Record<string, string | null> = {
    "nothing saved": null,
    "broken JSON": saved.slice(0, -5),
    "not an object": "null",
    "no answers": without({ answers: undefined }),
    "a lesson without its sections": without({ resume: { unitTitle: "Routing" } }),
    "no history": JSON.stringify({ live, tzOffsetMinutes: TZ }),
  }
  for (const [name, raw] of Object.entries(cases)) assert.equal(lastTodaySummary(raw, TZ, NOON), undefined, name)
  assert.equal(lastTodaySummary(saved, 0, NOON), undefined, "another timezone")
  assert.equal(lastTodaySummary(saved, TZ, NOON - 5 * DAY), undefined, "a clock since put back")
})

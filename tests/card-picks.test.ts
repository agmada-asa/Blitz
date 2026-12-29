/** Checks how pressing units changes which of a project's cards are chosen. */

import assert from "node:assert/strict"
import test from "node:test"

import { livePick, pickedUnits, pickLabel, samePick, togglePick, type CardPick } from "../lib/card-picks.ts"

const UNITS = ["a", "b", "c"].map((id) => ({ id, title: `Unit ${id}` }))
/** The IDs a choice covers. */
const ids = (pick: CardPick, units = UNITS): string => pickedUnits(pick, units).map(({ id }) => id).join("")

test("from the whole project, a unit means just that one, and more presses add to it", () => {
  let pick = togglePick("all", "b", UNITS)
  assert.equal(ids(pick), "b")
  assert.equal(pickLabel(pick, UNITS), "Unit b")
  pick = togglePick(pick, "a", UNITS)
  assert.equal(ids(pick), "ab")
  assert.equal(pickLabel(pick, UNITS), "2 units")
  pick = togglePick(pick, "b", UNITS)
  assert.equal(ids(pick), "a")
})

test("choosing nothing, or every unit, is the whole project", () => {
  assert.equal(togglePick(togglePick("all", "b", UNITS), "b", UNITS), "all")
  assert.equal(togglePick(new Set(["a", "b"]), "c", UNITS), "all")
  assert.equal(togglePick("all", "a", UNITS.slice(0, 1)), "all")
  assert.equal(pickLabel("all", UNITS), "Whole project")
})

test("units that have gone drop out, and the whole project stands in when none is left", () => {
  const left = UNITS.slice(0, 2)
  assert.equal(ids(new Set(["b", "c"]), left), "b")
  assert.equal(pickLabel(new Set(["b", "c"]), left), "Unit b")
  assert.equal(ids(new Set(["c"]), left), "ab")
  assert.equal(pickLabel(new Set(["c"]), left), "Whole project")
  assert.equal(livePick(new Set(["c"]), left), "all")
  const partly: CardPick = new Set(["b", "c"])
  assert.equal(livePick(partly, left), partly)
  // One that has gone doesn't count towards having chosen them all.
  assert.equal(ids(togglePick(new Set(["c"]), "a", left), left), "a")
})

test("choices are the same when they name the same units", () => {
  assert.ok(samePick("all", "all"))
  assert.ok(samePick(new Set(["a", "b"]), new Set(["b", "a"])))
  assert.ok(!samePick("all", new Set(["a"])))
  assert.ok(!samePick(new Set(["a"]), new Set(["b"])))
})

/**
 * Which of a project's cards the learner has chosen to go through: all of them,
 * or those of one or more units. A choice that would leave nothing, or that
 * names every unit there is, is the whole project.
 */

/** Everything, or the units chosen by ID. */
export type CardPick = "all" | ReadonlySet<string>

/** What the choice needs to know about a unit. */
type PickableUnit = { id: string; title: string }

/**
 * Works out the choice after a unit is pressed. From the whole project it means
 * just that unit; more presses add units or take them out.
 * @param units The units that have cards.
 */
export function togglePick(pick: CardPick, id: string, units: readonly PickableUnit[]): CardPick {
  const next = new Set(pick === "all" ? [] : pick)
  if (!next.delete(id)) next.add(id)
  const left = units.filter((unit) => next.has(unit.id))
  return !left.length || left.length === units.length ? "all" : new Set(left.map((unit) => unit.id))
}

/**
 * The choice as it stands now: the whole project once every unit in it has
 * gone, such as one deleted in another window.
 * @param units The units that have cards.
 */
export function livePick(pick: CardPick, units: readonly PickableUnit[]): CardPick {
  return pick !== "all" && units.some((unit) => pick.has(unit.id)) ? pick : "all"
}

/**
 * Finds the units a choice covers, in the project's order. Units that have gone
 * since, or lost their cards, drop out, and the whole project stands in when
 * none is left.
 * @param units The units that have cards.
 */
export function pickedUnits<Unit extends PickableUnit>(pick: CardPick, units: readonly Unit[]): Unit[] {
  const found = pick === "all" ? [] : units.filter((unit) => pick.has(unit.id))
  return found.length ? found : [...units]
}

/** Names a choice in a few words, such as "Whole project", a unit's title or "3 units". */
export function pickLabel(pick: CardPick, units: readonly PickableUnit[]): string {
  const found = pick === "all" ? [] : units.filter((unit) => pick.has(unit.id))
  if (!found.length) return "Whole project"
  return found.length === 1 ? found[0]!.title : `${found.length} units`
}

/** Whether two choices are the same. */
export function samePick(first: CardPick, second: CardPick): boolean {
  if (first === "all" || second === "all") return first === second
  return first.size === second.size && [...first].every((id) => second.has(id))
}

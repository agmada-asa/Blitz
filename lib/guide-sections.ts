/**
 * Splits the learner's guide (`BLITZ.md`) into its sections, so search can find
 * and show one of them, and names each for an address. The guide's page finds
 * a section again by the same name.
 */

import type { GuideSection } from "./search-entries.ts"

/**
 * Turns the guide's headings into their names in an address, such as
 * `xp-and-your-streak`. The summary and the details can have one of the same
 * name, so a later one is numbered.
 *
 * @param headings Every heading of the guide, in order.
 */
export function guideSectionIds(headings: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return headings.map((heading) => {
    const id = heading
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
    const count = (seen.get(id) ?? 0) + 1
    seen.set(id, count)
    return count > 1 ? `${id}-${count}` : id
  })
}

/**
 * Lists the guide's sections in order.
 *
 * @param guide The Markdown without its title.
 * @returns Each heading with the text up to the next one, leaving out a heading with nothing under it.
 */
export function guideSections(guide: string): GuideSection[] {
  const sections: Omit<GuideSection, "id">[] = []
  let fenced = false
  for (const line of guide.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced
    const heading = fenced ? null : /^#{2,3}\s+(.+?)\s*#*\s*$/.exec(line)
    if (heading) sections.push({ title: heading[1].replace(/[*`_]/g, ""), text: "" })
    else if (sections.length) sections[sections.length - 1].text += `${line}\n`
  }
  const ids = guideSectionIds(sections.map(({ title }) => title))
  return sections
    .map(({ title, text }, index) => ({ id: ids[index], title, text: text.trim() }))
    .filter(({ text }) => text)
}

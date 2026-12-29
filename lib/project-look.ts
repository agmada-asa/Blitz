/**
 * How a project looks: one of eight colours and an icon on it, or the first
 * letters of its name when it has no icon. Projects get both on their own, a
 * colour that few others use and an icon matched from words in the name, and
 * the learner can change either from the project's menu. Plain data and
 * functions, so Convex can assign looks and the app can draw them from one list.
 */

/** The colours a project can have, in the order the picker shows them. Each is a `--project-<name>` token. */
export const PROJECT_COLOURS = [
  "blue",
  "orange",
  "green",
  "violet",
  "yellow",
  "pink",
  "teal",
  "indigo",
] as const

/** One of `PROJECT_COLOURS`. */
export type ProjectColour = (typeof PROJECT_COLOURS)[number]

/**
 * One icon a project can have.
 * @property key What is stored on the project.
 * @property label Its accessible name in the picker.
 * @property words Words in a name or lesson plan that choose it, as a case-insensitive regular expression.
 */
export type ProjectIconOption = { key: string; label: string; words: string }

/** The icons, by subject, in the order the picker shows them. Every subject has eight. */
export const PROJECT_ICON_GROUPS: {
  name: string
  icons: ProjectIconOption[]
}[] = [
  {
    name: "Computing",
    icons: [
      {
        key: "code",
        label: "Code",
        words: String.raw`\bcode|coding|programming|software|\bswe\b|web dev|python|typescript|javascript|\brust\b`,
      },
      {
        key: "terminal",
        label: "Terminal",
        words: String.raw`- c$|\bin c\b|\bc programming|unix|linux|shell|operating system`,
      },
      {
        key: "cube",
        label: "Objects",
        words: String.raw`c\+\+|\bjava\b|object.oriented|graphics|\b3d\b`,
      },
      {
        key: "tree",
        label: "Tree",
        words: String.raw`\bdsa\b|algorithm|data structure`,
      },
      {
        key: "chip",
        label: "Processor",
        words: String.raw`processor|computer architecture|microarch|embedded|\bcpu\b`,
      },
      {
        key: "network",
        label: "Neural network",
        words: String.raw`\bai\b|\bml\b|artificial intel|machine learning|deep learning|neural net`,
      },
      {
        key: "database",
        label: "Database",
        words: String.raw`database|\bsql\b|data engineering|big data`,
      },
      {
        key: "shield",
        label: "Shield",
        words: String.raw`security|cyber|cryptograph`,
      },
    ],
  },
  {
    name: "Maths",
    icons: [
      {
        key: "calculator",
        label: "Calculator",
        words: String.raw`math|algebra|arithmetic|accounting`,
      },
      {
        key: "sigma",
        label: "Sum",
        words: String.raw`calculus|analysis|discrete`,
      },
      {
        key: "function",
        label: "Function",
        words: String.raw`haskell|functional|function`,
      },
      { key: "shapes", label: "Shapes", words: String.raw`geometry|topology` },
      {
        key: "chart",
        label: "Chart",
        words: String.raw`statistic|data science|econometric`,
      },
      {
        key: "dice",
        label: "Dice",
        words: String.raw`probabilit|stochastic|game theory`,
      },
      {
        key: "infinity",
        label: "Infinity",
        words: String.raw`set theory|number theory|infinit`,
      },
      {
        key: "puzzle",
        label: "Puzzle",
        // A whole word start even after a prefix, or "Biological" would be bio + logic.
        words: String.raw`\blogic|puzzle|reasoning`,
      },
    ],
  },
  {
    name: "Science",
    icons: [
      {
        key: "atom",
        label: "Atom",
        words: String.raw`physics|quantum|nuclear|materials? science`,
      },
      { key: "flask", label: "Flask", words: String.raw`chemi` },
      { key: "dna", label: "DNA", words: String.raw`biolog|genetic|genom` },
      {
        key: "microscope",
        label: "Microscope",
        words: String.raw`microbio|patholog|\blab\b`,
      },
      {
        key: "brain",
        label: "Brain",
        words: String.raw`psycholog|neurosci|cognitive|philosoph`,
      },
      {
        key: "stethoscope",
        label: "Stethoscope",
        words: String.raw`medicine|medical|anatomy|nursing|physiolog|health`,
      },
      {
        key: "plant",
        label: "Plant",
        words: String.raw`plants?\b|ecolog|environment|botany|agricult`,
      },
      {
        key: "telescope",
        label: "Telescope",
        words: String.raw`astro|cosmolog|planet|outer space|space science|spaceflight|spacecraft|space exploration`,
      },
    ],
  },
  {
    name: "Engineering",
    icons: [
      {
        key: "wrench",
        label: "Wrench",
        words: String.raw`mechanic|engineering`,
      },
      {
        key: "flash",
        label: "Electricity",
        words: String.raw`electric|electronic|circuit|energy|power\b|power systems`,
      },
      {
        key: "robot",
        label: "Robot",
        words: String.raw`robot|automation|control system`,
      },
      {
        key: "bridge",
        label: "Bridge",
        words: String.raw`civil|structural|bridge`,
      },
      {
        key: "building",
        label: "Building",
        words: String.raw`architecture|urban|construction`,
      },
      {
        key: "ruler",
        label: "Ruler",
        words: String.raw`drawing|\bcad\b|product design`,
      },
      {
        key: "rocket",
        label: "Rocket",
        words: String.raw`aerospace|rocket|startup|entrepreneur`,
      },
      {
        key: "car",
        label: "Car",
        words: String.raw`driving|vehicle|automotive|theory test`,
      },
    ],
  },
  {
    name: "Humanities",
    icons: [
      {
        key: "book",
        label: "Book",
        words: String.raw`reading|literature|book|\benglish\b`,
      },
      {
        key: "quill",
        label: "Writing",
        words: String.raw`writing|essay|dissertation|thesis|poetry`,
      },
      {
        key: "translate",
        label: "Language",
        words: String.raw`language|linguist|spanish|french|german|japanese|mandarin|arabic|italian`,
      },
      {
        key: "scales",
        label: "Scales",
        words: String.raw`\blaw\b|legal|ethic|contract|\btort`,
      },
      {
        key: "castle",
        label: "Castle",
        words: String.raw`histor|medieval|archaeolog`,
      },
      {
        key: "globe",
        label: "Globe",
        words: String.raw`geograph|international|politic|global|internet|\bnetworks?\b|networking`,
      },
      {
        key: "people",
        label: "People",
        words: String.raw`sociolog|anthropolog|social|education|human resources`,
      },
      {
        key: "theatre",
        label: "Theatre",
        words: String.raw`drama|theatre|acting\b|classics`,
      },
    ],
  },
  {
    name: "Business and arts",
    icons: [
      {
        key: "bank",
        label: "Bank",
        words: String.raw`econom|banking|government`,
      },
      {
        key: "coins",
        label: "Coins",
        words: String.raw`financ|invest|money|trading`,
      },
      {
        key: "briefcase",
        label: "Briefcase",
        words: String.raw`business|management|career|interview`,
      },
      {
        key: "megaphone",
        label: "Megaphone",
        words: String.raw`marketing|advertis|communication|media\b`,
      },
      {
        key: "paint",
        label: "Paint",
        words: String.raw`\barts?\b|design|paint|illustrat`,
      },
      {
        key: "music",
        label: "Music",
        words: String.raw`music|audio|piano|guitar|sound`,
      },
      { key: "camera", label: "Camera", words: String.raw`photo` },
      { key: "film", label: "Film", words: String.raw`film|cinema|video` },
    ],
  },
]

/** Every icon, by key. */
const ICONS_BY_KEY = new Map(
  PROJECT_ICON_GROUPS.flatMap((group) => group.icons).map((option) => [
    option.key,
    option,
  ])
)

/**
 * Icons tried before the rest, narrow subjects before broad ones, so that
 * "SWE Readings" is a book rather than code and "Functional programming" a function.
 */
const TRIED_FIRST = [
  "book",
  "quill",
  "function",
  "cube",
  "chip",
  "code",
  "terminal",
  "tree",
  "network",
  "database",
  "shield",
  "dice",
  "chart",
  "microscope",
  "brain",
  "infinity",
  "shapes",
  "scales",
  "castle",
  "robot",
  "flash",
  "bridge",
  "rocket",
  "telescope",
  "coins",
  "bank",
]

/**
 * Every icon with its words compiled, in the order they are tried. Each word must start a word in
 * the text, so "interacting" doesn't count as acting or "implants" as plant, except after a
 * prefix subjects are often built with, so "Macroeconomics" and "Biochemistry" still match.
 */
const MATCHERS = [...ICONS_BY_KEY.values()]
  .map((option) => ({
    key: option.key,
    pattern: new RegExp(
      String.raw`(?<![\p{L}\p{N}])(?:(?:micro|macro|bio|neuro|geo|socio|electro|astro|multi)-?)?(?:${option.words})`,
      "iu"
    ),
  }))
  .sort((a, b) => rank(a.key) - rank(b.key))

/** Where an icon comes in `TRIED_FIRST`, with the rest after it in list order. */
function rank(key: string): number {
  const at = TRIED_FIRST.indexOf(key)
  return at < 0 ? TRIED_FIRST.length : at
}

/** Whether a stored value is one of the icons. */
export function isProjectIcon(value: unknown): value is string {
  return typeof value === "string" && ICONS_BY_KEY.has(value)
}

/** Whether a stored value is one of the colours. */
export function isProjectColour(value: unknown): value is ProjectColour {
  return (PROJECT_COLOURS as readonly unknown[]).includes(value)
}

/**
 * Picks the icon for some text, such as a project's name or the titles of its first lesson plan.
 * @returns The icon's key, or undefined when no subject's words appear in it.
 */
export function iconForText(text: string): string | undefined {
  return MATCHERS.find((matcher) => matcher.pattern.test(text))?.key
}

/**
 * Picks the colour fewest projects have, so none repeats until all eight are taken.
 * Ties go to the earlier colour in `PROJECT_COLOURS`.
 * @param taken The colours other projects have now, with repeats.
 */
export function leastUsedColour(
  taken: readonly (string | undefined)[]
): ProjectColour {
  const counts = new Map<string, number>()
  for (const colour of taken)
    if (colour) counts.set(colour, (counts.get(colour) ?? 0) + 1)
  let best: ProjectColour = PROJECT_COLOURS[0]
  for (const colour of PROJECT_COLOURS)
    if ((counts.get(colour) ?? 0) < (counts.get(best) ?? 0)) best = colour
  return best
}

/**
 * The colour a project shows before one is saved, picked from its id so it stays the same
 * between visits. Projects made before looks existed are given a saved one when the Library opens.
 */
export function fallbackColour(id: string): ProjectColour {
  let hash = 0
  for (const character of id) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return PROJECT_COLOURS[Math.abs(hash) % PROJECT_COLOURS.length]
}

/**
 * The letters a project without an icon shows: a short course code or acronym at the end of its
 * name when there is one ("Part 3 - CS" gives "CS"), otherwise the capitals of its last part, or
 * its first letter. At most three letters.
 */
export function projectLetters(title: string): string {
  const last =
    title
      .trim()
      .split(/: | - /)
      .pop()
      ?.trim() ?? ""
  if (!last) return ""
  const end = last.split(/\s+/).pop() ?? ""
  if (/^[A-Z]{2,3}$/.test(end)) return end
  if (last.length <= 3) return last.toUpperCase()
  const words = last.split(/\s+/)
  if (words.length > 1) {
    const capitals = words
      .filter((word) => /^\p{Lu}/u.test(word))
      .map((word) => word[0])
      .join("")
      .slice(0, 3)
    if (capitals.length > 1) return capitals
  }
  return last[0].toUpperCase()
}

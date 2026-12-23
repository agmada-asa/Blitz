/**
 * What the computer running Blitz can do with speech, and how its setup is going. The server works it
 * out (`lib/server/speech-setup.ts`) and pages use it to show only the controls that can work.
 */

/** The parts of setting speech up, in order. */
export type SpeechSetupStage = "software" | "voices" | "recognition"

/** Everything a page needs to decide what to show. It describes the computer running Blitz, not the device showing it. */
export type SpeechStatus = {
  /** Whether it can speak: read aloud, podcasts and audiobooks. */
  speak: boolean
  /** Whether it can hear: dictation, Talk and voice lessons. */
  listen: boolean
  /** Whether what it can do is installed. */
  setup: "missing" | "installing" | "ready"
  /** What's being installed, while it is. */
  stage?: SpeechSetupStage
  /** Why the last setup stopped early, in words for the learner. */
  error?: string
}

/** Whether the computer running Blitz has the lifelike voices, which download once one is chosen. */
export type LifelikeStatus = {
  state: "missing" | "downloading" | "ready"
  /** Why the last download stopped, in words for the learner. */
  error?: string
}

/** One line of the speech package's `requirements.txt`: exactly a version, or any below one. */
type Requirement = { name: string; exactly?: string; below?: string; appleSilicon: boolean }

/** Spells a Python package's name one way, since `mlx_audio` and `mlx-audio` are the same package. */
function packageKey(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-")
}

/** Reads the packages a `requirements.txt` asks for. Its only conditions are for Apple silicon Macs. */
function parseRequirements(text: string): Requirement[] {
  return text.split("\n").flatMap((line) => {
    const match = /^([\w.-]+)(?:\[[^\]]*\])?\s*(?:==\s*([^\s;]+)|<\s*([\d.]+))?/.exec(line.trim())
    return match
      ? [{
          name: packageKey(match[1]),
          exactly: match[2],
          below: match[3],
          appleSilicon: line.includes(";"),
        }]
      : []
  })
}

/** Whether version `one` comes before `other`, comparing their numbers in turn. */
function isBelow(one: string, other: string): boolean {
  const [left, right] = [one, other].map((version) => version.split(".").map((part) => Number.parseInt(part, 10) || 0))
  for (let place = 0; place < Math.max(left.length, right.length); place++) {
    const difference = (left[place] ?? 0) - (right[place] ?? 0)
    if (difference) return difference < 0
  }
  return false
}

/**
 * Whether a Python environment holds every speech package, at the version asked for. One made for an
 * older Blitz, or whose install stopped part way, doesn't.
 *
 * @param requirements The speech package's `requirements.txt`.
 * @param installed The names in the environment's `site-packages` folder.
 * @param appleSilicon Whether the packages only Apple silicon Macs use are needed.
 */
export function hasSpeechPackages(
  requirements: string,
  installed: readonly string[],
  appleSilicon: boolean
): boolean {
  const versions = new Map(
    installed.flatMap((entry) => {
      const match = /^(.+)-([^-]+)\.dist-info$/.exec(entry)
      return match ? [[packageKey(match[1]), match[2]] as const] : []
    })
  )
  return parseRequirements(requirements)
    .filter((needed) => appleSilicon || !needed.appleSilicon)
    .every(({ name, exactly, below }) => {
      const version = versions.get(name)
      if (!version) return false
      return (!exactly || version === exactly) && (!below || isBelow(version, below))
    })
}

/**
 * A project's icon on its colour, or the first letters of its name when it has
 * no icon: the mark that tells projects apart in the Library, on a project's
 * page and in the chat list. Which keys exist, and how projects get them, is in
 * `lib/project-look.ts`; this file only draws them.
 */

import {
  Atom01Icon,
  BankIcon,
  BookOpen01Icon,
  Brain01Icon,
  BridgeIcon,
  Briefcase01Icon,
  Building03Icon,
  Calculator01Icon,
  Camera01Icon,
  Car01Icon,
  Castle01Icon,
  Chart01Icon,
  Coins01Icon,
  ComputerTerminal01Icon,
  CpuIcon,
  CubeIcon,
  DatabaseIcon,
  DiceIcon,
  DnaIcon,
  Film01Icon,
  FlashIcon,
  FlaskConicalIcon,
  FunctionIcon,
  GeometricShapes01Icon,
  GlobeIcon,
  HierarchyIcon,
  Infinity01Icon,
  JusticeScale01Icon,
  MaskTheater01Icon,
  Megaphone01Icon,
  MicroscopeIcon,
  MusicNote01Icon,
  NeuralNetworkIcon,
  PaintBoardIcon,
  Plant01Icon,
  PuzzleIcon,
  QuillWrite01Icon,
  Robot01Icon,
  Rocket01Icon,
  RulerIcon,
  Shield01Icon,
  SigmaIcon,
  SourceCodeIcon,
  StethoscopeIcon,
  Telescope01Icon,
  TranslateIcon,
  UserGroupIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"

import {
  fallbackColour,
  isProjectColour,
  projectLetters,
  type ProjectColour,
} from "@/lib/project-look"
import { cn } from "@/lib/utils"

/** The drawing for each icon key in `lib/project-look.ts`. */
export const PROJECT_ICON_SVGS: Record<string, IconSvgElement> = {
  code: SourceCodeIcon,
  terminal: ComputerTerminal01Icon,
  cube: CubeIcon,
  tree: HierarchyIcon,
  chip: CpuIcon,
  network: NeuralNetworkIcon,
  database: DatabaseIcon,
  shield: Shield01Icon,
  calculator: Calculator01Icon,
  sigma: SigmaIcon,
  function: FunctionIcon,
  shapes: GeometricShapes01Icon,
  chart: Chart01Icon,
  dice: DiceIcon,
  infinity: Infinity01Icon,
  puzzle: PuzzleIcon,
  atom: Atom01Icon,
  flask: FlaskConicalIcon,
  dna: DnaIcon,
  microscope: MicroscopeIcon,
  brain: Brain01Icon,
  stethoscope: StethoscopeIcon,
  plant: Plant01Icon,
  telescope: Telescope01Icon,
  wrench: Wrench01Icon,
  flash: FlashIcon,
  robot: Robot01Icon,
  bridge: BridgeIcon,
  building: Building03Icon,
  ruler: RulerIcon,
  rocket: Rocket01Icon,
  car: Car01Icon,
  book: BookOpen01Icon,
  quill: QuillWrite01Icon,
  translate: TranslateIcon,
  scales: JusticeScale01Icon,
  castle: Castle01Icon,
  globe: GlobeIcon,
  people: UserGroupIcon,
  theatre: MaskTheater01Icon,
  bank: BankIcon,
  coins: Coins01Icon,
  briefcase: Briefcase01Icon,
  megaphone: Megaphone01Icon,
  paint: PaintBoardIcon,
  music: MusicNote01Icon,
  camera: Camera01Icon,
  film: Film01Icon,
}

/** What a project's mark needs: its id and name, and the colour and icon it has saved, if any. */
export type ProjectLook = {
  _id: string
  title: string
  colour?: string
  icon?: string
}

/**
 * The tile's sizes: in chat headings and the chat header, in chat rows, on Library cards and in
 * the New project window, and beside a project page's title and on the Continue card, where it is
 * the large size on a computer and the Library card's size on a phone.
 */
const SIZES = {
  sm: { box: "size-6 rounded-[7px] text-[10px]", glyph: "size-3.5" },
  md: { box: "size-9 rounded-[10px] text-[13px]", glyph: "size-[19px]" },
  lg: { box: "size-10 rounded-[11px] text-sm", glyph: "size-[21px]" },
  xl: {
    box: "size-10 rounded-[11px] text-sm md:size-14 md:rounded-2xl md:text-xl",
    glyph: "size-[21px] md:size-[29px]",
  },
} as const

/** The colour a project shows: its saved one, or one picked from its id until it has one. */
export function projectColour(project: ProjectLook): ProjectColour {
  return isProjectColour(project.colour)
    ? project.colour
    : fallbackColour(project._id)
}

/**
 * The tile's background and ink for a colour: a soft wash of it, with the glyph in a stronger
 * mix that stays readable on the wash in light and dark.
 */
export function projectTileStyle(colour: ProjectColour): React.CSSProperties {
  return {
    backgroundColor: `color-mix(in oklab, var(--project-${colour}) 22%, transparent)`,
    color: `color-mix(in oklab, var(--project-${colour}) 72%, var(--foreground))`,
  }
}

/**
 * Draws a project's mark. It is decorative: the project's name is always beside it.
 * @param project The project, with whatever look it has saved.
 * @param size One of `SIZES`.
 */
export function ProjectIcon({
  project,
  size,
  className,
}: {
  project: ProjectLook
  size: keyof typeof SIZES
  className?: string
}) {
  const { box, glyph } = SIZES[size]
  const svg = project.icon ? PROJECT_ICON_SVGS[project.icon] : undefined
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center font-semibold select-none",
        box,
        className
      )}
      style={projectTileStyle(projectColour(project))}
    >
      {svg ? (
        <HugeiconsIcon icon={svg} strokeWidth={1.8} className={glyph} />
      ) : (
        projectLetters(project.title)
      )}
    </span>
  )
}

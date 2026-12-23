"use client"

/**
 * The picture that stands for a lab on the Labs page: art its agent drew, an
 * icon on a colour, or a picture of the lab. `lib/labs/cover.ts` has the
 * choices; this draws them.
 */
import {
  Atom01Icon,
  BalanceScaleIcon,
  BankIcon,
  BookOpen01Icon,
  Brain01Icon,
  Calculator01Icon,
  Castle01Icon,
  Chart03Icon,
  Clock01Icon,
  CloudAngledRainIcon,
  Coins01Icon,
  CpuIcon,
  Database01Icon,
  DiceFaces05Icon,
  Dna01Icon,
  Factory01Icon,
  FavouriteIcon,
  FunctionIcon,
  GameController01Icon,
  GlobeIcon,
  HierarchyIcon,
  Key01Icon,
  Leaf01Icon,
  Magnet01Icon,
  MapsIcon,
  Medicine01Icon,
  MicroscopeIcon,
  MusicNote01Icon,
  Orbit01Icon,
  PaintBoardIcon,
  PuzzleIcon,
  QuillWrite01Icon,
  Robot01Icon,
  Rocket01Icon,
  Shield01Icon,
  SourceCodeIcon,
  Store01Icon,
  Target01Icon,
  TerminalIcon,
  TestTube01Icon,
  TranslateIcon,
  Tree01Icon,
  Triangle01Icon,
  WaveIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type HugeiconsIconProps } from "@hugeicons/react"
import { useState } from "react"

import { defaultLabCover, isLabColor, isLabIcon, LAB_COLORS, type LabIcon } from "@/lib/labs/cover"
import { cn } from "@/lib/utils"

/** The glyph for each cover icon. */
const GLYPHS: Record<LabIcon, HugeiconsIconProps["icon"]> = {
  database: Database01Icon,
  network: HierarchyIcon,
  terminal: TerminalIcon,
  code: SourceCodeIcon,
  chip: CpuIcon,
  robot: Robot01Icon,
  tree: Tree01Icon,
  shield: Shield01Icon,
  key: Key01Icon,
  dna: Dna01Icon,
  atom: Atom01Icon,
  flask: TestTube01Icon,
  microscope: MicroscopeIcon,
  heart: FavouriteIcon,
  brain: Brain01Icon,
  medicine: Medicine01Icon,
  leaf: Leaf01Icon,
  weather: CloudAngledRainIcon,
  planet: Orbit01Icon,
  magnet: Magnet01Icon,
  wave: WaveIcon,
  rocket: Rocket01Icon,
  calculator: Calculator01Icon,
  function: FunctionIcon,
  shapes: Triangle01Icon,
  dice: DiceFaces05Icon,
  chart: Chart03Icon,
  money: Coins01Icon,
  shop: Store01Icon,
  factory: Factory01Icon,
  law: BalanceScaleIcon,
  bank: BankIcon,
  castle: Castle01Icon,
  map: MapsIcon,
  globe: GlobeIcon,
  language: TranslateIcon,
  book: BookOpen01Icon,
  quill: QuillWrite01Icon,
  music: MusicNote01Icon,
  paint: PaintBoardIcon,
  clock: Clock01Icon,
  target: Target01Icon,
  game: GameController01Icon,
  puzzle: PuzzleIcon,
}

/** A cover as Convex returns it, whose icon and colour names could be from another version of Blitz. */
type SavedCover =
  | { kind: "art" | "preview"; version: string }
  | { kind: "icon"; icon: string; color: string; background: string }

/** An icon in the middle of a colour. */
function IconCover({ title, cover }: { title: string; cover: SavedCover | null }) {
  const chosen =
    cover?.kind === "icon" && isLabIcon(cover.icon) && isLabColor(cover.color) && isLabColor(cover.background)
      ? { icon: cover.icon, color: cover.color, background: cover.background }
      : defaultLabCover(title)
  return (
    <span
      className="grid size-full place-items-center"
      style={{ backgroundColor: LAB_COLORS[chosen.background].deep, color: LAB_COLORS[chosen.color].light }}
    >
      <HugeiconsIcon icon={GLYPHS[chosen.icon]} strokeWidth={1.5} className="size-[42%] max-w-24" />
    </span>
  )
}

/**
 * Fills its box with a lab's cover. It only decorates, since the title is
 * always beside it. A picture that won't load is replaced by an icon.
 */
export function LabCover({ labId, title, cover }: { labId: string; title: string; cover: SavedCover | null }) {
  const [broken, setBroken] = useState("")
  if (!cover || cover.kind === "icon" || broken === cover.version) return <IconCover title={title} cover={cover} />
  return (
    // eslint-disable-next-line @next/next/no-img-element -- the server already has it at the right size, and Next's optimiser refuses SVG.
    <img
      src={`/api/labs/apps/cover?labId=${encodeURIComponent(labId)}&v=${encodeURIComponent(cover.version)}`}
      alt=""
      draggable={false}
      loading="lazy"
      onError={() => setBroken(cover.version)}
      className={cn("size-full object-cover", cover.kind === "preview" && "object-top-left")}
    />
  )
}

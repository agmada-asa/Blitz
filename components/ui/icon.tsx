/** Adapts the selected Hugeicons glyphs to a consistent React component API. */

import {
  Add01Icon,
  AiSparklesIcon,
  ArrowDown01Icon,
  ArrowUpDownIcon,
  Search01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  ArrowUpRight01Icon,
  ArrowExpand01Icon,
  Cancel01Icon,
  DragDropVerticalIcon,
  Chat01Icon,
  CheckmarkCircle02Icon,
  CheckIcon as CheckmarkIcon,
  ComputerIcon,
  File01Icon,
  Folder01Icon,
  HeadphonesIcon as HeadphonesGlyph,
  LabsIcon as LabsGlyph,
  Layers01Icon,
  Link02Icon,
  Loading03Icon,
  Moon02Icon,
  PlayIcon as PlayGlyph,
  PlusIcon as PlusGlyph,
  Refresh04Icon as Refresh04Glyph,
  RotateLeft01Icon,
  Sun03Icon,
  SnowflakeIcon as SnowflakeGlyph,
  ZapIcon as ZapGlyph,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type HugeiconsIconProps } from "@hugeicons/react"

/** Props accepted by each bound icon except the already-selected glyph. */
type IconProps = Omit<HugeiconsIconProps, "icon">

/** Binds one Hugeicons glyph to a reusable component that forwards display props. */
const makeIcon = (icon: HugeiconsIconProps["icon"]) =>
  /** Renders the bound glyph with caller-supplied accessible and visual props. */
  function Icon(props: IconProps) {
    return <HugeiconsIcon icon={icon} {...props} />
  }

/** Add action glyph. */
export const AddIcon = makeIcon(Add01Icon)
/** Downward direction glyph. */
export const ArrowDownIcon = makeIcon(ArrowDown01Icon)
/** Upward direction glyph. */
export const ArrowUpIcon = makeIcon(ArrowUp01Icon)
/** Drag handle glyph for reorderable rows. */
export const DragHandleIcon = makeIcon(DragDropVerticalIcon)
/** Forward direction glyph. */
export const ArrowRightIcon = makeIcon(ArrowRight01Icon)
/** Back navigation glyph. */
export const ArrowLeftIcon = makeIcon(ArrowLeft01Icon)
/** External or forward navigation glyph. */
export const ArrowUpRightIcon = makeIcon(ArrowUpRight01Icon)
/** Cancel and close glyph. */
export const CancelIcon = makeIcon(Cancel01Icon)
/** Chat conversation glyph. */
export const ChatIcon = makeIcon(Chat01Icon)
/** Completed item glyph. */
export const CheckCircleIcon = makeIcon(CheckmarkCircle02Icon)
/** Confirmation glyph. */
export const CheckIcon = makeIcon(CheckmarkIcon)
/** System theme glyph. */
export const ComputerIconComponent = makeIcon(ComputerIcon)
/** Source file glyph. */
export const FileIcon = makeIcon(File01Icon)
/** Open a figure at a larger size. */
export const ExpandIcon = makeIcon(ArrowExpand01Icon)
/** Project folder glyph. */
export const FolderIcon = makeIcon(Folder01Icon)
/** Headphones glyph for listening and podcasts. */
export const HeadphonesIcon = makeIcon(HeadphonesGlyph)
/** Labs glyph, for interactive apps made for a module. */
export const LabIcon = makeIcon(LabsGlyph)
/** Source collection glyph. */
export const LayersIcon = makeIcon(Layers01Icon)
/** Connection card glyph. */
export const LinkIcon = makeIcon(Link02Icon)
/** Indeterminate progress glyph. */
export const LoadingIcon = makeIcon(Loading03Icon)
/** Dark theme glyph. */
export const MoonIcon = makeIcon(Moon02Icon)
/** Context attachment and plus glyph. */
export const PlusIcon = makeIcon(PlusGlyph)
/** Card flip and circular refresh glyph. */
export const Refresh04Icon = makeIcon(Refresh04Glyph)
/** Card flip and circular refresh glyph alias. */
export const RefreshIcon = Refresh04Icon
/** Retry glyph. */
export const RotateLeftIcon = makeIcon(RotateLeft01Icon)
/** Generation glyph. */
export const SparklesIcon = makeIcon(AiSparklesIcon)
/** Light theme glyph. */
export const SunIcon = makeIcon(Sun03Icon)
/** Snowflake for streak freezes. */
export const SnowflakeIcon = makeIcon(SnowflakeGlyph)
/** Play a recording. */
export const PlayIcon = makeIcon(PlayGlyph)
/** Search field glyph. */
export const SearchIcon = makeIcon(Search01Icon)
/** Sort order glyph. */
export const SortIcon = makeIcon(ArrowUpDownIcon)

/** Blitz brand and energy glyph. */
export const ZapIcon = makeIcon(ZapGlyph)

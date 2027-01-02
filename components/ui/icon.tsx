/** Adapts the selected Hugeicons glyphs to a consistent React component API. */

import {
  Add01Icon,
  Archive02Icon,
  ArrowDown01Icon,
  Search01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowUp01Icon,
  ArrowUpRight01Icon,
  ArrowExpand01Icon,
  BookOpen01Icon,
  Cancel01Icon,
  Cards01Icon,
  Delete02Icon,
  Download01Icon,
  DragDropVerticalIcon,
  CheckmarkCircle02Icon,
  CheckIcon as CheckmarkIcon,
  File01Icon,
  Files01Icon,
  Folder01Icon,
  FolderOpenIcon,
  GridViewIcon,
  HeadphonesIcon as HeadphonesGlyph,
  InformationCircleIcon,
  Layers01Icon,
  LeftToRightListBulletIcon,
  Link02Icon,
  Loading03Icon,
  MinusSignIcon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  PlayIcon as PlayGlyph,
  PlusIcon as PlusGlyph,
  Refresh01Icon,
  Refresh04Icon as Refresh04Glyph,
  RotateLeft01Icon,
  Share08Icon,
  SnowflakeIcon as SnowflakeGlyph,
  Target02Icon,
  TestTube01Icon,
  Unarchive03Icon,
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
/** Opens what is in a panel on a page of its own. */
export const ArrowUpRightIcon = makeIcon(ArrowUpRight01Icon)
/** Drag handle glyph for reorderable rows. */
export const DragHandleIcon = makeIcon(DragDropVerticalIcon)
/** Forward direction glyph. */
export const ArrowRightIcon = makeIcon(ArrowRight01Icon)
/** Back navigation glyph. */
export const ArrowLeftIcon = makeIcon(ArrowLeft01Icon)
/** Cancel and close glyph. */
export const CancelIcon = makeIcon(Cancel01Icon)
/** Completed item glyph. */
export const CheckCircleIcon = makeIcon(CheckmarkCircle02Icon)
/** Confirmation glyph. */
export const CheckIcon = makeIcon(CheckmarkIcon)
/** Source file glyph. */
export const FileIcon = makeIcon(File01Icon)
/** Open a figure at a larger size. */
export const ExpandIcon = makeIcon(ArrowExpand01Icon)
/** Project folder glyph. */
export const FolderIcon = makeIcon(Folder01Icon)
/** Headphones glyph for listening and podcasts. */
export const HeadphonesIcon = makeIcon(HeadphonesGlyph)
/** Source collection glyph. */
export const LayersIcon = makeIcon(Layers01Icon)
/** Connection card glyph. */
export const LinkIcon = makeIcon(Link02Icon)
/** Indeterminate progress glyph. */
export const LoadingIcon = makeIcon(Loading03Icon)
/** Context attachment and plus glyph. */
export const PlusIcon = makeIcon(PlusGlyph)
/** Card flip and circular refresh glyph. */
export const RefreshIcon = makeIcon(Refresh04Glyph)
/** Retry glyph. */
export const RotateLeftIcon = makeIcon(RotateLeft01Icon)
/** Snowflake for streak freezes. */
export const SnowflakeIcon = makeIcon(SnowflakeGlyph)
/** Play a recording. */
export const PlayIcon = makeIcon(PlayGlyph)
/** Search field glyph. */
export const SearchIcon = makeIcon(Search01Icon)
/** A project's units, in order. */
export const UnitsIcon = makeIcon(LeftToRightListBulletIcon)
/** A unit's lesson. */
export const LessonIcon = makeIcon(BookOpen01Icon)
/** Practice questions. */
export const PracticeIcon = makeIcon(Target02Icon)
/** Study cards. */
export const CardsIcon = makeIcon(Cards01Icon)
/** Labs. */
export const LabsIcon = makeIcon(TestTube01Icon)
/** A project's sources. */
export const SourcesIcon = makeIcon(Files01Icon)
/** Blitz brand and energy glyph. */
export const ZapIcon = makeIcon(ZapGlyph)
/** The three dots of every button that opens a menu of actions. */
export const MoreIcon = makeIcon(MoreHorizontalIcon)
/** Rename or edit. */
export const EditIcon = makeIcon(PencilEdit02Icon)
/** Share with someone else. */
export const ShareIcon = makeIcon(Share08Icon)
/** Save a copy to this device. */
export const DownloadIcon = makeIcon(Download01Icon)
/** Put away without deleting. */
export const ArchiveIcon = makeIcon(Archive02Icon)
/** Bring back from the archive. */
export const UnarchiveIcon = makeIcon(Unarchive03Icon)
/** Delete or remove. */
export const DeleteIcon = makeIcon(Delete02Icon)
/** Do again from the start, or bring up to date. */
export const RestartIcon = makeIcon(Refresh01Icon)
/** Every page of a document at once. */
export const AllPagesIcon = makeIcon(GridViewIcon)
/** Less of something, such as a smaller size. */
export const MinusIcon = makeIcon(MinusSignIcon)
/** What something is, such as a file's type and size. */
export const InfoIcon = makeIcon(InformationCircleIcon)
/** Show a file where it is kept. */
export const ShowInFolderIcon = makeIcon(FolderOpenIcon)

"use client"

/**
 * Lets the learner choose Blitz's theme, accent colour, navigation and panels,
 * and whether project icons show. Settings shows the choices as a section,
 * and the walkthrough shows the same rows over two steps.
 */

import { SendIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTheme } from "next-themes"
import { useSyncExternalStore, type ComponentType, type CSSProperties, type ReactNode } from "react"

import { ACCENT_OPTIONS, useAccent } from "@/components/accent-provider"
import { BlitzLogo } from "@/components/blitz-logo"
import { SlidingPill } from "@/components/motion/sliding-pill"
import { NAVIGATION_STYLES, setNavigationStyle, useNavigationStyle } from "@/components/navigation-style"
import { SectionHeading } from "@/components/page-container"
import { PANEL_STYLES, setPanelStyle, usePanelStyle } from "@/components/panel-style"
import {
  setIconsShown,
  useIconsShown,
  type IconPlace,
} from "@/components/projects/icon-visibility"
import { ProjectIcon, type ProjectLook } from "@/components/projects/project-icon"
import { SettingList, SettingRow } from "@/components/settings/setting-row"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { fadeWindow } from "@/lib/client/fade-window"
import { isWide, subscribeWide } from "@/lib/client/wide-window"
import type { NavigationStyle } from "@/lib/navigation-style"
import type { PanelStyle } from "@/lib/panel-style"
import { cn } from "@/lib/utils"

/** Themes offered, named as `next-themes` stores them. */
const THEMES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const

/** A theme the learner can choose. */
type ThemeValue = (typeof THEMES)[number]["value"]

/** Renders the choices as a section of Settings. */
export function AppearanceSettings() {
  return (
    <section aria-labelledby="appearance-heading">
      <SectionHeading id="appearance-heading">Appearance</SectionHeading>
      <AppearanceChoices />
    </section>
  )
}

/**
 * Renders the choice of whether project icons show in a place, as a picture of each. The saved
 * choice is only known in the browser, so icons are marked as on until then, which is the default.
 * @param Preview Draws the place with or without its icons.
 */
function IconChoice({
  place,
  title,
  Preview,
}: {
  place: IconPlace
  title: string
  Preview: ComponentType<{ icons: boolean }>
}) {
  const shown = useIconsShown(place)
  return (
    <SettingRow title={title} stack>
      <div role="group" aria-label={title} className="flex gap-3">
        <PictureChoice label="On" selected={shown} onSelect={() => setIconsShown(place, true)}>
          <Preview icons />
        </PictureChoice>
        <PictureChoice label="Off" selected={!shown} onSelect={() => setIconsShown(place, false)}>
          <Preview icons={false} />
        </PictureChoice>
      </div>
    </SettingRow>
  )
}

/** A made-up project for the card preview, so it looks the same before the learner has any. */
const PREVIEW_PROJECT: ProjectLook = {
  _id: "preview-card",
  title: "Organic Chemistry",
  colour: "green",
  icon: "flask",
}

/** Made-up chats for the chat list preview, with names short enough to show whole beside an icon. */
const PREVIEW_CHATS: { title: string; project: ProjectLook }[] = [
  { title: "Benzene rings", project: { _id: "preview-1", title: "Chemistry", colour: "green", icon: "flask" } },
  { title: "Magna Carta", project: { _id: "preview-2", title: "History", colour: "orange", icon: "castle" } },
]

/** Draws a small Library card, with its icon or without. */
function ProjectCardPreview({ icons }: { icons: boolean }) {
  const project = PREVIEW_PROJECT
  return (
    <span className="flex h-full flex-col justify-between p-3">
      <span className="flex items-center gap-2 text-[13px] leading-[1.2] font-medium text-foreground">
        {icons ? <ProjectIcon project={project} size="md" /> : null}
        <span className="min-w-0">{project.title}</span>
      </span>
      <span className="flex gap-1">
        <span className="h-1 flex-1 rounded-full bg-brand" />
        <span className="h-1 flex-1 rounded-full bg-muted" />
        <span className="h-1 flex-1 rounded-full bg-muted" />
      </span>
    </span>
  )
}

/** Draws two rows of the chat list, with their icons or without. */
function ChatRowsPreview({ icons }: { icons: boolean }) {
  return (
    <span className="flex h-full flex-col justify-center gap-2.5 px-3">
      {PREVIEW_CHATS.map(({ title, project }) => (
        <span key={project._id} className="flex items-center gap-2">
          {icons ? <ProjectIcon project={project} size="sm" /> : null}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[11px] leading-3.5 font-medium text-foreground">{title}</span>
            <span className="block truncate text-[10px] leading-3 font-normal text-muted-foreground">
              {project.title}
            </span>
          </span>
        </span>
      ))}
    </span>
  )
}

/**
 * Renders one choice as a picture of how Blitz looks with it, over its name.
 * @param selected Whether this is the learner's current choice, which outlines the picture.
 * @param children The picture. It is decorative: the label names the choice.
 */
function PictureChoice({
  label,
  selected,
  onSelect,
  children,
}: {
  label: string
  selected: boolean
  onSelect: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "group min-w-0 flex-1 cursor-pointer rounded-2xl text-center text-[15px] font-medium outline-none sm:w-36 sm:flex-none",
        selected ? "text-foreground" : "text-muted-foreground hover:text-foreground"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative block h-22 overflow-hidden rounded-2xl border border-border bg-background text-left transition-[border-color,box-shadow] duration-250 group-focus-visible:ring-2 group-focus-visible:ring-ring",
          selected && "border-brand ring-1 ring-brand"
        )}
      >
        {children}
      </span>
      <span className="mt-1.5 block">{label}</span>
    </button>
  )
}

/** Draws a small window with its navigation in one style, as a picture for that choice. */
function NavigationPreview({ style }: { style: NavigationStyle }) {
  /** What is in the window's corner: its buttons in the Mac app, and the logo everywhere else. */
  const corner = (
    <>
      <span className="hidden gap-0.75 window-buttons:flex">
        <span className="size-1.25 rounded-full bg-muted-foreground/60" />
        <span className="size-1.25 rounded-full bg-muted-foreground/60" />
        <span className="size-1.25 rounded-full bg-muted-foreground/60" />
      </span>
      <BlitzLogo size={11} className="window-buttons:hidden" />
    </>
  )
  /** The page's own words, which both styles have. */
  const lines = (
    <>
      <span className="block h-1.5 w-14 rounded-full bg-foreground/70" />
      <span className="block h-1 w-full rounded-full bg-muted-foreground/30" />
      <span className="block h-1 w-4/5 rounded-full bg-muted-foreground/30" />
    </>
  )
  if (style === "sidebar")
    return (
      <>
        <span className="absolute top-2 left-2 grid h-3.75 w-5.25 place-items-center">{corner}</span>
        <span className="absolute top-6.5 left-2 flex w-5.25 flex-col items-center gap-1 rounded-full py-1.25 floating">
          <span className="grid size-3 place-items-center rounded-full bg-brand/20">
            <span className="size-1.25 rounded-full bg-brand" />
          </span>
          <span className="size-1.25 rounded-full bg-muted-foreground/60" />
          <span className="size-1.25 rounded-full bg-muted-foreground/60" />
          <span className="size-1.25 rounded-full bg-muted-foreground/60" />
        </span>
        <span className="absolute top-2 right-2.5 left-10 h-3.75 overflow-hidden rounded-full floating">
          <span className="absolute bottom-0 left-1.5 h-0.5 w-1/2 bg-brand" />
        </span>
        <span className="absolute top-9 right-6 left-13 space-y-1.5">{lines}</span>
      </>
    )
  return (
    <>
      <span className="absolute inset-x-0 top-0 h-5 border-b-2 border-muted">
        <span className="absolute -bottom-0.5 left-0 h-0.5 w-1/2 bg-brand" />
      </span>
      <span className="absolute top-9 right-2 left-19 space-y-1.5">{lines}</span>
      <span className="absolute top-1.5 left-1.5 flex w-15 flex-col gap-1.5 rounded-lg bg-popover p-1.75 shadow-md ring-1 ring-(--floating-line)">
        <span className="mb-0.5 flex h-1.25 items-center">{corner}</span>
        {["w-7", "w-5", "w-8", "w-6"].map((width, index) => (
          <span key={width} className="flex items-center gap-1.25">
            <span className={cn("size-1.5 rounded-full", index ? "bg-muted-foreground/60" : "bg-brand")} />
            <span className={cn("h-1 rounded-full", width, index ? "bg-muted-foreground/40" : "bg-brand")} />
          </span>
        ))}
      </span>
    </>
  )
}

/**
 * Which of the choices to show: all of them, one of the walkthrough's two steps of them, or only the
 * navigation and panels, for the What's new tour.
 */
type AppearancePart = "all" | "look" | "window" | "details"

/**
 * Renders a row for each choice. Each applies and is saved as soon as it is
 * pressed. The saved theme is only known in the browser, so none is marked before then.
 * @param part The walkthrough shows how the whole window looks first, then its details.
 */
export function AppearanceChoices({ part = "all" }: { part?: AppearancePart }) {
  return (
    <SettingList>
      {part === "all" || part === "look" ? <ColourChoices /> : null}
      {part === "details" ? null : <WindowChoices />}
      {part === "all" || part === "details" ? <DetailChoices /> : null}
    </SettingList>
  )
}

/** Renders the choices of colour: the theme and the accent colour. */
function ColourChoices() {
  const { accent, setAccent } = useAccent()
  const { theme, setTheme } = useTheme()
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  )

  return (
    <>
      <SettingRow title="Theme" stack>
        <SegmentedControl
          label="Theme"
          options={THEMES}
          value={(mounted ? theme : "") as ThemeValue}
          onChange={(next) => fadeWindow(() => setTheme(next))}
        />
      </SettingRow>
      <SettingRow title="Accent colour" stack>
        <div role="group" aria-label="Accent colour" className="flex gap-2 py-1 min-[360px]:gap-3.5 sm:gap-3">
          {ACCENT_OPTIONS.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-label={option.label}
              aria-pressed={accent === option.id}
              title={option.label}
              onClick={() => fadeWindow(() => setAccent(option.id))}
              className="relative size-7.5 cursor-pointer rounded-full outline-none after:absolute after:-inset-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-3 focus-visible:ring-offset-background"
              style={{ backgroundColor: option.swatch }}
            >
              {accent === option.id ? (
                <span className="absolute -inset-1.25" style={{ "--swatch": option.swatch } as CSSProperties}>
                  <SlidingPill group="accent" className="z-0 border-2 border-(--swatch) bg-transparent" />
                </span>
              ) : null}
            </button>
          ))}
        </div>
      </SettingRow>
    </>
  )
}

/** Renders the choices of what is around the page: the navigation and the panels. */
function WindowChoices() {
  const panels = usePanelStyle()
  const navigation = useNavigationStyle()
  const wide = useSyncExternalStore(subscribeWide, isWide, () => true)

  return (
    <>
      {/* A phone has its bar at the bottom whichever is chosen. */}
      {wide ? (
        <SettingRow title="Navigation" stack>
          <div role="group" aria-label="Navigation" className="flex gap-3">
            {NAVIGATION_STYLES.map((option) => (
              <PictureChoice
                key={option.value}
                label={option.label}
                selected={navigation === option.value}
                onSelect={() => fadeWindow(() => setNavigationStyle(option.value))}
              >
                <NavigationPreview style={option.value} />
              </PictureChoice>
            ))}
          </div>
        </SettingRow>
      ) : null}
      <SettingRow title="Panels" stack>
        <div role="group" aria-label="Panels" className="flex gap-3">
          {PANEL_STYLES.map((option) => (
            <PictureChoice
              key={option.value}
              label={option.label}
              selected={panels === option.value}
              onSelect={() => fadeWindow(() => setPanelStyle(option.value))}
            >
              <PanelPreview style={option.value} header={wide && navigation === "sidebar"} />
            </PictureChoice>
          ))}
        </div>
      </SettingRow>
    </>
  )
}

/** Renders the choices about single parts of a page: where project icons show. */
function DetailChoices() {
  return (
    <>
      <IconChoice place="projects" title="Project icons" Preview={ProjectCardPreview} />
      <IconChoice place="chats" title="Icons in chats" Preview={ChatRowsPreview} />
    </>
  )
}

/** The lines of a page for the panels' previews: how far down each is and how wide, some of them behind a panel. */
const PREVIEW_LINES = [
  { place: "top-4 w-16", colour: "bg-foreground/75" },
  { place: "top-9 w-26", colour: "bg-muted-foreground/45" },
  { place: "top-14 w-20", colour: "bg-foreground/75" },
  { place: "top-16.5 w-14", colour: "bg-brand" },
]

/**
 * Draws a small chat with its header and message box over the page's lines, as
 * a picture for one of the choices.
 * @param style The panels to show, drawn with the real ones' classes.
 * @param header Whether this learner's header is a panel too, as it is with the sidebar.
 */
function PanelPreview({ style, header }: { style: PanelStyle; header: boolean }) {
  return (
    <span data-panels={style} className="absolute inset-0">
      {PREVIEW_LINES.map(({ place, colour }) => (
        <span key={place} className={cn("absolute left-4 h-1.25 rounded-full", place, colour)} />
      ))}
      {header ? <span className="absolute inset-x-2 top-2 h-5 rounded-full floating" /> : null}
      <span className="message-box absolute inset-x-2 bottom-2 flex h-8 items-center justify-end rounded-xl px-1.5">
        <span className="grid size-5 place-items-center rounded-full bg-brand text-brand-foreground">
          <HugeiconsIcon icon={SendIcon} size={11} strokeWidth={2} />
        </span>
      </span>
    </span>
  )
}

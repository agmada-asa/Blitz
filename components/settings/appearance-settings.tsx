"use client"

/**
 * Lets the learner choose Blitz's theme, accent colour and message box, and
 * whether project icons show. Settings shows the choices as a section, and the
 * walkthrough shows the same rows in a step, without the icon choices.
 */

import { SendIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTheme } from "next-themes"
import { useSyncExternalStore, type ComponentType, type CSSProperties, type ReactNode } from "react"

import { ACCENT_OPTIONS, useAccent } from "@/components/accent-provider"
import {
  MESSAGE_BOX_FILL,
  MESSAGE_BOX_STYLES,
  setMessageBoxStyle,
  useMessageBoxStyle,
  type MessageBoxStyle,
} from "@/components/chat/message-box-style"
import { SlidingPill } from "@/components/motion/sliding-pill"
import { SectionHeading } from "@/components/page-container"
import {
  setIconsShown,
  useIconsShown,
  type IconPlace,
} from "@/components/projects/icon-visibility"
import { ProjectIcon, type ProjectLook } from "@/components/projects/project-icon"
import { SettingList, SettingRow } from "@/components/settings/setting-row"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { fadeWindow } from "@/lib/client/fade-window"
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
      <SettingList className="border-t border-border">
        <IconChoice place="projects" title="Project icons" Preview={ProjectCardPreview} />
        <IconChoice place="chats" title="Icons in chats" Preview={ChatRowsPreview} />
      </SettingList>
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

/**
 * Renders a row for each choice. Each applies and is saved as soon as it is
 * pressed. The saved theme is only known in the browser, so none is marked before then.
 */
export function AppearanceChoices() {
  const { accent, setAccent } = useAccent()
  const { theme, setTheme } = useTheme()
  const messageBox = useMessageBoxStyle()
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false
  )

  return (
    <SettingList>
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
      <SettingRow title="Message box" stack>
        <div role="group" aria-label="Message box" className="flex gap-3">
          {MESSAGE_BOX_STYLES.map((option) => (
            <PictureChoice
              key={option.value}
              label={option.label}
              selected={messageBox === option.value}
              onSelect={() => setMessageBoxStyle(option.value)}
            >
              <MessageBoxPreview style={option.value} />
            </PictureChoice>
          ))}
        </div>
      </SettingRow>
    </SettingList>
  )
}

/** Words of a reply for the previews, long enough to run under the box. */
const PREVIEW_TEXT =
  "Both sides have to prove two things: that they can send, and that they can receive. Two messages only prove that for one of them."

/**
 * Draws a small message box over a reply, as a picture for one of the choices.
 * @param style The fill to show, drawn with the real box's classes.
 */
function MessageBoxPreview({ style }: { style: MessageBoxStyle }) {
  return (
    <>
      {/* Four lines: two above the box and two behind it, with none below, as in a chat. */}
      <span className="mx-3 mt-2 block h-16 overflow-hidden text-[11px] leading-4 font-normal text-foreground">
        {PREVIEW_TEXT}
      </span>
      <span
        className={cn(
          "absolute inset-x-2 bottom-2 flex h-9.5 items-center justify-end rounded-xl px-2",
          MESSAGE_BOX_FILL[style]
        )}
      >
        <span className="grid size-6 place-items-center rounded-full bg-brand text-brand-foreground">
          <HugeiconsIcon icon={SendIcon} size={12} strokeWidth={2} />
        </span>
      </span>
    </>
  )
}

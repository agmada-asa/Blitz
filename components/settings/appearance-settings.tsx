"use client"

/**
 * Lets the learner choose Blitz's theme, accent colour and message box, and
 * whether project icons show. Settings shows the choices as a section, and the
 * walkthrough shows the same rows in a step, without the icon switches.
 */

import { SendIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useTheme } from "next-themes"
import { useSyncExternalStore } from "react"

import { ACCENT_OPTIONS, useAccent } from "@/components/accent-provider"
import {
  MESSAGE_BOX_FILL,
  MESSAGE_BOX_STYLES,
  setMessageBoxStyle,
  useMessageBoxStyle,
  type MessageBoxStyle,
} from "@/components/chat/message-box-style"
import { SectionHeading } from "@/components/page-container"
import {
  setIconsShown,
  useIconsShown,
  type IconPlace,
} from "@/components/projects/icon-visibility"
import { SettingList, SettingRow } from "@/components/settings/setting-row"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { Switch } from "@/components/ui/switch"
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
        <IconSwitch place="projects" title="Project icons" detail="On the Library and project pages." />
        <IconSwitch place="chats" title="Icons in chats" detail="Beside chats in the list and the chat’s title." />
      </SettingList>
    </section>
  )
}

/**
 * Renders one switch for whether project icons show in a place. The saved choice is only known
 * in the browser, so the switch shows icons on until then, which is the default.
 */
function IconSwitch({ place, title, detail }: { place: IconPlace; title: string; detail: string }) {
  const shown = useIconsShown(place)
  const id = `${place}-icons`
  return (
    <SettingRow title={title} detail={detail} htmlFor={id}>
      <Switch id={id} checked={shown} onCheckedChange={(next) => setIconsShown(place, next)} />
    </SettingRow>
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
          onChange={setTheme}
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
              onClick={() => setAccent(option.id)}
              className={cn(
                "relative size-7.5 cursor-pointer rounded-full outline-none after:absolute after:-inset-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-3 focus-visible:ring-offset-background",
                accent === option.id && "ring-2 ring-(--swatch) ring-offset-3 ring-offset-background"
              )}
              style={{ backgroundColor: option.swatch, "--swatch": option.swatch } as React.CSSProperties}
            />
          ))}
        </div>
      </SettingRow>
      <SettingRow title="Message box" stack>
        <div role="group" aria-label="Message box" className="flex gap-3">
          {MESSAGE_BOX_STYLES.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={messageBox === option.value}
              onClick={() => setMessageBoxStyle(option.value)}
              className={cn(
                "group min-w-0 flex-1 cursor-pointer rounded-2xl text-center text-[15px] font-medium outline-none sm:w-36 sm:flex-none",
                messageBox === option.value ? "text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
            >
              <MessageBoxPreview style={option.value} selected={messageBox === option.value} />
              <span className="mt-1.5 block">{option.label}</span>
            </button>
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
 * @param selected Whether this is the learner's current choice, which outlines it.
 */
function MessageBoxPreview({ style, selected }: { style: MessageBoxStyle; selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block h-22 overflow-hidden rounded-2xl border border-border bg-background px-3 pt-2 text-left group-focus-visible:ring-2 group-focus-visible:ring-ring",
        selected && "border-brand ring-1 ring-brand"
      )}
    >
      {/* Four lines: two above the box and two behind it, with none below, as in a chat. */}
      <span className="block h-16 overflow-hidden text-[11px] leading-4 font-normal text-foreground">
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
    </span>
  )
}

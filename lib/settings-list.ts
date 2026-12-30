/**
 * Every setting by name, for search: where each one is, and other words people
 * use for it. The settings themselves are in `components/settings/`. A title
 * here must be the one on its row, since the row is found by it, both to show
 * the setting inside search and to go to it on the Settings page.
 */

import type { SearchEntry } from "./search.ts"

/** The tabs of Settings that have settings on them. */
export type SettingsTab = "general" | "audio" | "ai"

/** What a setting needs before it is offered. */
type Needs = "speech" | "desktop-links" | "updates" | "beta" | "wide-window"

/** One setting. */
export type SettingItem = {
  /** Its name in an address. */
  id: string
  title: string
  tab: SettingsTab
  /** The ID of its heading, for a setting that has a section to itself instead of a row. */
  headingId?: string
  keywords: string
  /** Where it only applies to some copies of Blitz, or some browsers. */
  needs?: Needs
}

/** The settings, in the order Settings shows them. */
export const SETTINGS_LIST: readonly SettingItem[] = [
  { id: "daily-goal", title: "Daily goal", tab: "general", headingId: "daily-goal-heading", keywords: "xp target streak" },
  { id: "daily-reminder", title: "Daily reminder", tab: "general", keywords: "notification alert time" },
  { id: "theme", title: "Theme", tab: "general", keywords: "dark light mode appearance colours night" },
  { id: "accent-colour", title: "Accent colour", tab: "general", keywords: "color appearance theme" },
  {
    id: "navigation",
    title: "Navigation",
    tab: "general",
    keywords: "sidebar logo menu window layout title bar appearance",
    needs: "wide-window",
  },
  {
    id: "panels",
    title: "Panels",
    tab: "general",
    keywords: "solid glass transparent message box composer header sidebar chat appearance",
  },
  { id: "project-icons", title: "Project icons", tab: "general", keywords: "pictures library appearance" },
  { id: "icons-in-chats", title: "Icons in chats", tab: "general", keywords: "pictures appearance" },
  {
    id: "open-links-in-the-app",
    title: "Open links in the app",
    tab: "general",
    keywords: "desktop mac browser",
    needs: "desktop-links",
  },
  {
    id: "updates",
    title: "Updates",
    tab: "general",
    headingId: "updates-heading",
    keywords: "version new release",
    needs: "updates",
  },
  { id: "beta-updates", title: "Beta updates", tab: "general", keywords: "version early new features", needs: "beta" },
  {
    id: "podcast-hosts",
    title: "Podcast hosts",
    tab: "audio",
    headingId: "podcast-hosts-heading",
    keywords: "voices speakers sound",
    needs: "speech",
  },
  { id: "narrator", title: "Narrator", tab: "audio", keywords: "voice audiobook read aloud sound", needs: "speech" },
  {
    id: "ai-agents",
    title: "AI agents",
    tab: "ai",
    headingId: "ai-agents-heading",
    // Its spending limits are only there while signed in with an API key.
    keywords: "provider account sign in connect codex claude opencode antigravity spending limit cost money api key",
  },
  { id: "lessons-and-chat", title: "Lessons and chat", tab: "ai", keywords: "model reasoning effort teach" },
  { id: "practice-questions", title: "Practice questions", tab: "ai", keywords: "model reasoning cards exams" },
  { id: "labs", title: "Labs", tab: "ai", keywords: "model reasoning" },
  { id: "finding-sources", title: "Finding sources", tab: "ai", keywords: "model reasoning research web" },
  {
    id: "new-chats-start-with",
    title: "New chats start with",
    tab: "ai",
    keywords: "access permissions files approval",
  },
]

/** What this copy of Blitz, and this browser, have. */
export type SettingsHere = Record<Needs, boolean>

/** Each tab's name, as Settings shows it. */
const TAB_NAMES: Record<SettingsTab, string> = { general: "General", audio: "Audio", ai: "AI" }

/** Finds a setting by its name in an address. */
export function settingById(id: string | null | undefined): SettingItem | undefined {
  return SETTINGS_LIST.find((setting) => setting.id === id)
}

/** The address that opens Settings at one of them. */
export function settingHref({ id, tab }: SettingItem): string {
  return tab === "general" ? `/settings?setting=${id}` : `/settings?tab=${tab}&setting=${id}`
}

/** Lists the settings there are here, for search. */
export function settingEntries(here: SettingsHere): SearchEntry[] {
  return SETTINGS_LIST.filter(({ needs }) => !needs || here[needs]).map(({ id, title, tab, keywords }) => ({
    key: `setting:${id}`,
    kind: "setting",
    title,
    where: TAB_NAMES[tab],
    keywords,
    at: 0,
    target: { type: "setting", id },
  }))
}

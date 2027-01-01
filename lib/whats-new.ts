/**
 * What each released version of Blitz shows in its What's new tour, and which
 * tours a learner still has to see. `components/whats-new.tsx` draws them.
 *
 * Write a version's tour before publishing it: the tour ships inside the
 * version, and `scripts/package-mac.mjs --publish` stops without one. People on
 * Beta updates run it early, but see its tour only once that version is out.
 * Everything else that changed goes in `site/releases.md`.
 */

import { compareVersions, isVersion } from "./version.ts"

/** Where a step's button takes the learner. */
export type TourAction =
  /** Opens search over the page. */
  | { type: "search" }
  /** Opens a tab of the project they last studied, and lights up the part marked `data-tour={light}`. */
  | { type: "project"; tab: "units" | "practice" | "cards"; light?: string }
  /** Opens Icon and colour for that project, and comes back to the tour when it closes. */
  | { type: "project-look" }
  /** Opens a new chat. With a `draft`, it is in that project, with the draft in the message box for the learner to send. */
  | { type: "chat"; draft?: string }
  /** Opens Settings at one setting, by its ID in `lib/settings-list.ts`. */
  | { type: "setting"; id: string }

/** One new feature. */
export type TourStep = {
  /** What the learner can do now, not the feature's name alone. */
  title: string
  /** One short sentence. */
  body: string
  /** `public/whats-new/<image>-light.webp` and `-dark.webp`, both 1200 × 750, from a test host's sample module. */
  image?: { name: string; alt: string }
  /** Settings that work inside the tour, for a feature that is a choice. */
  control?: "window"
  /** Left out on a phone or in a narrow window, which don't have the feature. */
  wideOnly?: true
  /** The button that lets them use it, and what to do once they are there. */
  try?: { label: string; action: TourAction; hint?: string }
}

/** One version's tour. */
export type ReleaseTour = {
  /** The version, such as `1.5.0`. */
  version: string
  /** Its few most useful features, best first. Empty for a version of fixes, which shows nothing. */
  steps: readonly TourStep[]
}

/** Every version's tour, newest first. */
export const RELEASE_TOURS: readonly ReleaseTour[] = [
  {
    version: "1.8.0",
    steps: [
      {
        title: "Read replies from the start",
        body: "Your message goes to the top and its reply is written below, so the page stays still while you read.",
        image: { name: "reply-start", alt: "A question at the top of a chat, with its reply being written below it" },
        try: {
          label: "Open Chat",
          action: { type: "chat" },
          hint: "Ask something. To follow the reply as it’s written, press the arrow above the message box.",
        },
      },
      {
        title: "Keep your chats beside a source",
        body: "Open a citation and your list of chats stays where it is, as long as the window has room for both.",
        image: { name: "chat-and-source", alt: "The list of chats, a chat and the source it cites, side by side" },
        wideOnly: true,
        try: {
          label: "Try it in Chat",
          action: { type: "chat" },
          hint: "Open a chat about your material, then press a citation in a reply.",
        },
      },
    ],
  },
  {
    version: "1.7.0",
    steps: [
      {
        title: "Sit exams with diagrams and graphs",
        body: "Mock exams and past papers can now show them, and your written answers can have lists, bold and code.",
        image: { name: "exam-figure", alt: "An exam question with a diagram of a network, and a written answer below it" },
        try: {
          label: "Make a mock exam",
          action: { type: "project", tab: "practice", light: "mock-exam" },
          hint: "Describe the exam you want, and Blitz writes it.",
        },
      },
      {
        title: "Go through an exam with Blitz",
        body: "In a project’s chats, Blitz can now read the exams you’ve sat, with your answers and how they were marked.",
        try: {
          label: "Ask about an exam",
          action: { type: "chat", draft: "Walk me through my last exam, one question at a time." },
          hint: "Send this to go through an exam you’ve submitted.",
        },
      },
      {
        title: "Line up your next messages",
        body: "Keep typing while Blitz replies: each message waits its turn, and you can send it now or delete it.",
        image: { name: "queued-messages", alt: "Two messages waiting above the message box, each with buttons to send it now or delete it" },
      },
      {
        title: "Let Blitz file your chats",
        body: "New chats are automatically filed under the right project, and you can now move chats from one project to another.",
        try: {
          label: "Open Chat",
          action: { type: "chat" },
          hint: "To move a chat, open its ⋯ menu and choose Move to project.",
        },
      },
    ],
  },
  {
    version: "1.6.0",
    steps: [
      {
        title: "Cleaner navigation and headers",
        body: "Both have a new floating design, and you can now get around with a sidebar or a logo menu.",
        control: "window",
        wideOnly: true,
      },
      {
        title: "See how far you’ve got",
        body: "The line along the header fills as you study, with pale for what’s ready and grey for what isn’t made yet.",
        image: { name: "header-line", alt: "A lesson whose header line has one section filled, one part filled and one grey" },
        try: {
          label: "See it on a project",
          action: { type: "project", tab: "units", light: "header" },
          hint: "Each piece of the line is a unit.",
        },
      },
      {
        title: "Go straight on to the next section",
        body: "On Codex and Claude Code, Blitz writes the next section while you read, so it’s usually ready when you press Next.",
      },
    ],
  },
  {
    version: "1.5.0",
    steps: [
      {
        title: "Search everything",
        body: "Look inside your lessons, chats, files, cards and recordings, or ask Blitz what you typed.",
        image: { name: "search", alt: "Search open on a word, with matching lessons and files and a preview of one" },
        try: {
          label: "Try a search",
          action: { type: "search" },
          hint: "Search is always first in the navigation. With a keyboard, press ⌘K or Ctrl+K.",
        },
      },
      {
        title: "Shape your own practice quiz",
        body: "Choose how many questions, which unit, and only the topics that need work.",
        image: { name: "practice-quiz", alt: "The practice quiz card, with topics grouped by how well they are known" },
        try: {
          label: "Set up a quiz",
          action: { type: "project", tab: "practice", light: "practice-quiz" },
          hint: "Pick Needs work to practise only your weak topics.",
        },
      },
      {
        title: "Go straight to your cards",
        body: "The Cards tab opens on the first card, for the whole project or the units you pick.",
        image: { name: "cards", alt: "A project’s Cards tab, open on its first card" },
        try: { label: "Open your cards", action: { type: "project", tab: "cards" }, hint: "Press a card to turn it over." },
      },
      {
        title: "Give each project its own look",
        body: "Blitz picks an icon and colour for each project. Change them to whatever you’ll spot fastest.",
        image: { name: "project-look", alt: "The Icon and colour window for a project" },
        try: { label: "Choose an icon", action: { type: "project-look" } },
      },
    ],
  },
]

/** Returns the newest tour with something to show, up to the version that is running. */
export function latestTour(
  running: string,
  tours: readonly ReleaseTour[] = RELEASE_TOURS
): ReleaseTour | undefined {
  if (!isVersion(running)) return undefined
  return tours.find(({ version, steps }) => steps.length > 0 && compareVersions(version, running) <= 0)
}

/**
 * Returns the tours to open by themselves, newest first: every version since
 * the last one seen, so skipping an update misses nothing.
 * @param running The released version that is running, or that a Beta build follows.
 * @param seen The version whose tour was last seen. Without one, only the newest tour shows, not the whole history.
 */
export function unseenTours(
  running: string,
  seen: string | undefined,
  tours: readonly ReleaseTour[] = RELEASE_TOURS
): ReleaseTour[] {
  const latest = latestTour(running, tours)
  if (!latest) return []
  if (!seen) return [latest]
  return tours.filter(
    ({ version, steps }) =>
      steps.length > 0 && compareVersions(version, running) <= 0 && compareVersions(version, seen) > 0
  )
}

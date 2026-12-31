"use client"

/**
 * The What's new tour: a few steps on what a new version adds, each with a
 * button that lets the learner use the feature straight away.
 *
 * `WhatsNewProvider` sits in the root layout. After an update to a released
 * version it opens the tour once, when the learner is on the Library, so it
 * never interrupts a lesson or a quiz. The steps are in `lib/whats-new.ts` and
 * the version comes from `/api/whats-new`, which counts a Beta build as the
 * version it follows. Settings › Guide opens the latest tour again.
 *
 * A step's button closes the tour, takes the learner to the feature and lights
 * it up. A notice there says what to do, and leads back to the next step.
 */

import Image from "next/image"
import { usePathname, useRouter } from "next/navigation"
import { useMutation, useQuery } from "convex/react"
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"

import { useBackgroundNotice } from "@/components/background-notices"
import { ProjectLookDialog } from "@/components/projects/project-look-dialog"
import { projectHref } from "@/components/projects/project-page"
import { useSearchControls } from "@/components/search/search-provider"
import { AppearanceChoices } from "@/components/settings/appearance-settings"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { STEP_FOOTER, StepContent } from "@/components/walkthrough"
import { api } from "@/convex/_generated/api"
import { lightUp, whenOnPage } from "@/lib/client/light-up"
import { holdAsk } from "@/lib/client/pending-ask"
import { isWide } from "@/lib/client/wide-window"
import { settingById, settingHref } from "@/lib/settings-list"
import { latestTour, unseenTours, type ReleaseTour, type TourStep } from "@/lib/whats-new"

/** The website's list of everything that changed in each version. */
const RELEASES_URL = "https://blitz.allenasa.com/releases"

/** How long to wait for a feature's page to load before not lighting it up, in milliseconds. */
const FIND_MS = 10_000

/** How long the Library shows before the tour opens over it, in milliseconds. */
const SETTLE_MS = 800

/** How soon after a step comes up a press still belongs to the step before, in milliseconds. */
const DOUBLE_PRESS_MS = 350

/** A step, with the version it came in. */
type Step = TourStep & { version: string }

/** Controls exposed to the rest of the app. */
type WhatsNewControls = {
  /** The newest version with a tour, when there is one. */
  version?: string
  /** Opens that version's tour at its first step. */
  open: () => void
}

const WhatsNewContext = createContext<WhatsNewControls>({ open: () => undefined })

/** Lists the steps of some tours that apply in this window, one after another. */
function stepsOf(tours: readonly ReleaseTour[]): Step[] {
  const wide = isWide()
  return tours.flatMap(({ version, steps }) =>
    steps.filter((step) => wide || !step.wideOnly).map((step) => ({ ...step, version }))
  )
}

/** A button that opens the latest version's tour, for Settings. Shows nothing without one. */
export function ShowWhatsNewButton() {
  const { version, open } = useContext(WhatsNewContext)
  if (!version) return null
  return (
    <Button variant="secondary" size="pill" onClick={open}>
      What’s new in {version}
    </Button>
  )
}

/**
 * Asks which released version is running. Looks again each time the learner
 * comes to the Library, because a Beta build becomes part of a version once
 * that is published, without the page loading again.
 * @returns Undefined until it is known, and for a Blitz that isn't a released version.
 */
function useReleaseVersion(onLibrary: boolean): string | undefined {
  const [version, setVersion] = useState<string>()
  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/whats-new", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) return
        const answer = (await response.json()) as { version: string | null }
        setVersion(answer.version ?? undefined)
      })
      // Blitz is restarting, or the page has moved on. The next visit asks again.
      .catch(() => undefined)
    return () => controller.abort()
  }, [onLibrary])
  return version
}

/** Provides the tour to its children, opens it after an update, and draws it. */
export function WhatsNewProvider({ children }: { children: ReactNode }) {
  const onLibrary = usePathname() === "/"
  const router = useRouter()
  const notify = useBackgroundNotice()
  const { open: openSearch } = useSearchControls()
  const version = useReleaseVersion(onLibrary)
  const status = useQuery(api.walkthrough.status, {})
  const markSeen = useMutation(api.walkthrough.markWhatsNewSeen)
  const latest = useMemo(() => (version ? latestTour(version) : undefined), [version])

  const [steps, setSteps] = useState<Step[]>([])
  const [position, setPosition] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const [choosingLook, setChoosingLook] = useState(false)
  /** The version last opened by itself here, so a failed save can't open it again and again. */
  const autoOpened = useRef<string>(undefined)
  /** Stops looking for the feature last gone to. */
  const stopLooking = useRef<() => void>(undefined)
  // Only the tour needs it, so it isn't kept up to date the rest of the time.
  const project = useQuery(api.walkthrough.projectToTry, isOpen || choosingLook ? {} : "skip")

  /** Records the running version's tour as seen; a failed save only means it may show again. */
  const remember = useCallback(() => {
    if (version) markSeen({ version }).catch(() => undefined)
  }, [markSeen, version])

  // A new installation has nothing to compare with, so everything up to now counts as seen.
  const isNew = Boolean(status && status.whatsNewSeen === undefined && status.libraryEmpty)
  useEffect(() => {
    if (isNew) remember()
  }, [isNew, remember])

  const seen = status?.whatsNewSeen
  const ready = status !== undefined && !status.showOnStart && !isNew
  useEffect(() => {
    if (!onLibrary || !ready || !version || autoOpened.current === version) return
    const unseen = stepsOf(unseenTours(version, seen))
    if (!unseen.length) return
    const timer = window.setTimeout(() => {
      // Something else is open, such as New project. The next visit to the Library shows it.
      if (document.querySelector('[role="dialog"][data-state="open"]')) return
      autoOpened.current = version
      setSteps(unseen)
      setPosition(0)
      setIsOpen(true)
    }, SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [onLibrary, ready, seen, version])

  useEffect(() => () => stopLooking.current?.(), [])

  const open = useCallback(() => {
    if (!latest) return
    setSteps(stepsOf([latest]))
    setPosition(0)
    setIsOpen(true)
  }, [latest])

  /** Closes the tour and doesn't open it by itself again. */
  const close = useCallback(() => {
    setIsOpen(false)
    remember()
  }, [remember])

  /** Leaves a notice by the feature that says what to do and leads back to the tour. */
  const leaveNotice = (hint: string) => {
    const next = position + 1
    if (next >= steps.length) return notify(hint, undefined, undefined, "whats-new")
    notify(hint, undefined, "Next feature", "whats-new", () => {
      stopLooking.current?.()
      setPosition(next)
      setIsOpen(true)
      return "done"
    })
  }

  /** Takes the learner to the current step's feature. */
  const tryFeature = () => {
    const attempt = steps[position]?.try
    if (!attempt) return
    const { action, hint } = attempt
    if (action.type === "project-look") {
      setIsOpen(false)
      setChoosingLook(true)
      return
    }
    close()
    if (hint) leaveNotice(hint)
    if (action.type === "search") return openSearch()
    if (action.type === "setting") {
      const setting = settingById(action.id)
      if (setting) router.push(settingHref(setting))
      return
    }
    if (action.type === "chat" && action.draft === undefined) return router.push("/chat")
    if (!project) return
    if (action.type === "chat") {
      const { _id, title } = project
      const id = holdAsk({ text: action.draft ?? "", mentions: [], send: false, project: { _id, title } })
      return router.push(`/chat?ask=${id}`)
    }
    router.push(projectHref(project._id, action.tab))
    const { light } = action
    if (!light) return
    stopLooking.current?.()
    const address = projectHref(project._id, action.tab)
    stopLooking.current = whenOnPage(
      // The page being left can have a part of the same name.
      () => (window.location.pathname === address ? document.querySelector<HTMLElement>(`[data-tour="${light}"]`) : null),
      (place) => {
        place.scrollIntoView({ block: "nearest" })
        lightUp(place, "ring")
      },
      FIND_MS
    )
  }

  const controls = useMemo(() => ({ version: latest?.version, open }), [latest, open])

  return (
    <WhatsNewContext.Provider value={controls}>
      {children}
      {steps.length ? (
        <WhatsNewDialog
          open={isOpen}
          steps={steps}
          position={position}
          hasProject={Boolean(project)}
          onMove={setPosition}
          onTry={tryFeature}
          onClose={close}
        />
      ) : null}
      {project ? (
        <ProjectLookDialog
          project={project}
          open={choosingLook}
          onOpenChange={(next) => {
            if (next) return
            // It opened over the tour, so closing it goes back there.
            setChoosingLook(false)
            setIsOpen(true)
          }}
        />
      ) : null}
    </WhatsNewContext.Provider>
  )
}

/**
 * Renders the current step, with its button to try the feature.
 * @param hasProject Whether there is a project to show a project's feature on. Without one its button is left out.
 */
function WhatsNewDialog({
  open,
  steps,
  position,
  hasProject,
  onMove,
  onTry,
  onClose,
}: {
  open: boolean
  steps: readonly Step[]
  position: number
  hasProject: boolean
  onMove: (position: number) => void
  onTry: () => void
  onClose: () => void
}) {
  const step = steps[position]
  const last = position === steps.length - 1
  const action = step.try?.action
  const needsProject =
    action?.type === "project" ||
    action?.type === "project-look" ||
    (action?.type === "chat" && action.draft !== undefined)
  const attempt = step.try && (hasProject || !needsProject) ? step.try : undefined
  // The feature's own button is the main one, where there is one.
  const move = attempt ? "secondary" : "brand"

  /** When the step came up. */
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = performance.now()
  }, [open, position])
  /** Does something that leaves the tour, unless it is the second press of a quick double press on Next. */
  const leave = (action: () => void) => {
    if (performance.now() - shownAt.current > DOUBLE_PRESS_MS) action()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <StepContent step={position}>
          <DialogHeader className="pr-10">
            <p className="text-[15px] font-medium text-brand">New in {step.version}</p>
            <DialogTitle>{step.title}</DialogTitle>
            <DialogDescription className="text-base leading-relaxed">{step.body}</DialogDescription>
          </DialogHeader>
          {step.image ? <StepImage image={step.image} /> : null}
          {step.control === "window" ? <AppearanceChoices part="window" /> : null}
          {last ? (
            <Button asChild variant="secondary" size="pill" className="w-fit">
              <a href={RELEASES_URL} target="_blank" rel="noreferrer">
                See everything that changed
              </a>
            </Button>
          ) : null}
        </StepContent>
        <DialogFooter className={STEP_FOOTER}>
          <p className="text-[15px] text-muted-foreground max-sm:basis-full max-sm:text-center sm:mr-auto">
            {position + 1} of {steps.length}
          </p>
          {position > 0 ? (
            <Button variant="secondary" onClick={() => onMove(position - 1)}>
              Back
            </Button>
          ) : null}
          <Button variant={move} onClick={() => (last ? leave(onClose) : onMove(position + 1))}>
            {last ? "Done" : "Next"}
          </Button>
          {attempt ? (
            <Button variant="brand" onClick={() => leave(onTry)}>
              {attempt.label}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Shows a step's screenshot in the learner's theme. */
function StepImage({ image: { name, alt } }: { image: NonNullable<TourStep["image"]> }) {
  /** Renders the screenshot for one theme. */
  const picture = (theme: "light" | "dark", className: string) => (
    <Image
      src={`/whats-new/${name}-${theme}.webp`}
      alt={alt}
      width={1200}
      height={750}
      unoptimized
      className={`h-auto w-full rounded-xl ring-1 ring-foreground/10 ${className}`}
    />
  )
  return (
    <>
      {picture("light", "dark:hidden")}
      {picture("dark", "hidden dark:block")}
    </>
  )
}

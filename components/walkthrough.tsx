"use client"

/**
 * The first-run walkthrough: a short dialog of steps that explains what Blitz
 * does and where to start.
 *
 * `WalkthroughProvider` sits in the root layout. It opens the dialog by itself
 * once, on a new installation with an empty Library (see
 * `convex/walkthrough.ts`), and lets Settings and the guide page reopen it with
 * `useWalkthrough().open()`. Closing it on any step records it as seen.
 *
 * The agent step checks which AI agents are signed in. When none is, it can
 * take the learner to Settings › AI settings; the tour then picks up where it
 * left off the next time they open the Library. The full explanation lives in
 * `BLITZ.md`, shown at `/guide`.
 */

import Image, { type StaticImageData } from "next/image"
import Link from "next/link"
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

import { ProviderIcon } from "@/components/ai/provider-icons"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { api } from "@/convex/_generated/api"
import heroImage from "@/docs/images/blitz-hero.png"
import phonesImage from "@/docs/images/blitz-phones.png"
import projectImage from "@/docs/images/blitz-project.png"
import { AI_PROVIDER_OPTIONS } from "@/lib/ai-model-settings"
import { connectionBadge, hasConnectedProvider } from "@/lib/provider-status"
import type { ProviderAvailability } from "@/lib/server/providers/types"

/** One page of the walkthrough. */
type WalkthroughStep = {
  title: string
  body: string
  /** A real screenshot of the screen the step describes, from the README's sample lesson. */
  image?: { src: StaticImageData; alt: string }
  /** Short, ordered advice shown as a numbered list under the body. */
  tips?: string[]
  /** Shows which AI agents are signed in, and offers to connect one. */
  agents?: true
}

/** The walkthrough's pages, in order. Keep them in step with BLITZ.md. */
const STEPS: WalkthroughStep[] = [
  {
    title: "Blitz teaches you your own course material",
    body: "Add a week's lecture slides, transcripts and notes. Blitz teaches them back in short lessons, quizzes you, and keeps returning to what hasn't stuck.",
    image: {
      src: heroImage,
      alt: "A Teach lesson on hash tables, open on a laptop and on a phone",
    },
  },
  {
    title: "Connect your AI agent first",
    body: "Blitz doesn't need an API key. It teaches with an AI coding agent you already use: Codex, Claude Code, OpenCode or Antigravity. Sign in to at least one before your first lesson.",
    agents: true,
  },
  {
    title: "Make a project for each course",
    body: "Add files, pasted notes or a public link. Each upload is filed into a unit, usually a week or a lecture, and is ready to teach once its text is extracted.",
    image: {
      src: projectImage,
      alt: "A project page with Practice, Sources and Listen, the lesson to continue, and its units",
    },
  },
  {
    title: "Get the most from a unit",
    body: "Open a unit to start a live lesson that works through it section by section, citing your sources.",
    tips: [
      "Add everything for that week first. The lesson is planned from what's in the unit; anything added later needs Update lesson.",
      "Answer the Quick check honestly, so sections you already know are skimmed and the rest get the time.",
      "Answer each quick check before reading on. Recalling it is what makes it stick.",
      "Stuck? Select the text and choose Ask Blitz. Your question won't move the lesson on.",
      "After Finish unit, choose Practice this unit, then come back to Review when questions are due.",
    ],
  },
  {
    title: "Practise until it sticks",
    body: "Each project has a question bank and drills that lean on what you keep missing. Review mixes due questions from every project, and in exam season you can sit mock exams from past papers.",
    image: {
      src: phonesImage,
      alt: "Blitz on a phone: the Library, a Teach lesson, and a project's learning path",
    },
  },
  {
    title: "Ask anything in Chat",
    body: "Chat answers with your material as evidence, and can explain how Blitz works too. Attach up to three projects, or links and files, to ask about them.",
  },
]

/** Where Settings shows the agent connections. */
const AI_SETTINGS_HREF = "/settings#ai-settings-heading"

/** Holds the step to resume at after the learner leaves the tour to connect an agent. */
const RESUME_STEP_KEY = "blitz.walkthrough.resumeStep"

/** Controls exposed to the rest of the app. */
type WalkthroughControls = {
  /** Opens the walkthrough at its first step. */
  open: () => void
}

const WalkthroughContext = createContext<WalkthroughControls | null>(null)

/**
 * Returns the walkthrough controls.
 * @throws When used outside `WalkthroughProvider`.
 */
export function useWalkthrough(): WalkthroughControls {
  const controls = useContext(WalkthroughContext)
  if (!controls) throw new Error("useWalkthrough must be used inside WalkthroughProvider")
  return controls
}

/** A button that reopens the walkthrough at its first step, for Settings and the guide page. */
export function ShowWalkthroughButton() {
  const { open } = useWalkthrough()
  return (
    <Button variant="outline" onClick={open}>
      Show the walkthrough
    </Button>
  )
}

/**
 * Reads and clears the step saved when the learner left to connect an agent.
 * Returns null when there is none, or when storage is unavailable.
 */
function takeResumeStep(): number | null {
  try {
    const saved = window.sessionStorage.getItem(RESUME_STEP_KEY)
    if (saved === null) return null
    window.sessionStorage.removeItem(RESUME_STEP_KEY)
    const step = Number(saved)
    return Number.isInteger(step) && step >= 0 && step < STEPS.length ? step : null
  } catch {
    return null
  }
}

/** Saves the step to resume at; a failure only means the tour starts over next time. */
function saveResumeStep(step: number): void {
  try {
    window.sessionStorage.setItem(RESUME_STEP_KEY, String(step))
  } catch {}
}

/** Forgets any saved resume step. */
function clearResumeStep(): void {
  try {
    window.sessionStorage.removeItem(RESUME_STEP_KEY)
  } catch {}
}

/**
 * Provides the walkthrough to its children and renders the dialog. Opens it
 * once on its own when the installation has never seen it, and resumes it on
 * the Library after the learner left to connect an agent.
 */
export function WalkthroughProvider({ children }: { children: ReactNode }) {
  const status = useQuery(api.walkthrough.status, {})
  const markSeen = useMutation(api.walkthrough.markSeen)
  const pathname = usePathname()
  const [isOpen, setIsOpen] = useState(false)
  const [step, setStep] = useState(0)
  // The step to carry on from once the learner is back on the Library, after leaving to connect an agent.
  const [pendingResume, setPendingResume] = useState<number | null>(null)
  const [lastPathname, setLastPathname] = useState(pathname)
  // Opening by itself happens at most once per page load, even if the query reruns.
  const autoOpened = useRef(false)

  // Back on the Library after leaving to connect an agent: carry on from the saved step.
  // Adjusting state while rendering, rather than in an effect, avoids a closed frame.
  if (pathname !== lastPathname) {
    setLastPathname(pathname)
    if (pathname === "/" && pendingResume !== null) {
      setStep(pendingResume)
      setIsOpen(true)
      setPendingResume(null)
    }
  }

  const openAt = useCallback((startStep: number) => {
    setStep(startStep)
    setIsOpen(true)
  }, [])

  const open = useCallback(() => openAt(0), [openAt])

  // First run: open by itself, unless the learner is in the middle of connecting an agent.
  useEffect(() => {
    if (autoOpened.current || !status?.showOnStart || pathname.startsWith("/settings")) return
    autoOpened.current = true
    openAt(takeResumeStep() ?? 0)
  }, [status?.showOnStart, pathname, openAt])

  // Once the tour is showing again, a saved resume step has done its job.
  useEffect(() => {
    if (isOpen) clearResumeStep()
  }, [isOpen])

  /** Closes the dialog and records it as seen; a failed save only means it may show again. */
  const close = useCallback(() => {
    setIsOpen(false)
    setPendingResume(null)
    markSeen({}).catch(() => {})
  }, [markSeen])

  /**
   * Hides the dialog without recording it as seen, to carry on at `resumeStep`
   * on the Library: later in this session, or after a reload.
   */
  const leave = useCallback((resumeStep: number) => {
    saveResumeStep(resumeStep)
    setPendingResume(resumeStep)
    setIsOpen(false)
  }, [])

  const controls = useMemo(() => ({ open }), [open])

  return (
    <WalkthroughContext.Provider value={controls}>
      {children}
      <WalkthroughDialog
        open={isOpen}
        step={step}
        onStepChange={setStep}
        onClose={close}
        onLeave={leave}
        libraryEmpty={status?.libraryEmpty ?? false}
      />
    </WalkthroughContext.Provider>
  )
}

/**
 * Renders the current step with Back and Next. The agent step offers to
 * connect an agent when none is signed in, and the last step offers the next
 * useful action: create the first project, or read the full guide.
 */
function WalkthroughDialog({
  open,
  step,
  onStepChange,
  onClose,
  onLeave,
  libraryEmpty,
}: {
  open: boolean
  step: number
  onStepChange: (step: number) => void
  onClose: () => void
  onLeave: (resumeStep: number) => void
  libraryEmpty: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  // Whether any agent is signed in, as reported by the agent step; null until it has checked.
  const [agentReady, setAgentReady] = useState<boolean | null>(null)
  const current = STEPS[step]
  const last = step === STEPS.length - 1
  const needsAgent = current.agents === true && agentReady === false

  /** Moves to another step, forgetting the last agent check so it runs again. */
  const goTo = (next: number) => {
    setAgentReady(null)
    onStepChange(next)
  }

  /** Closes the walkthrough and opens the Library's create-project dialog. */
  const createProject = () => {
    onClose()
    // The Library listens for this hash; a same-page change needs a real hashchange event.
    if (pathname === "/") window.location.hash = "new-project"
    else router.push("/#new-project")
  }

  /** Takes the learner to the agent connections, to resume at the next step afterwards. */
  const connectAgent = () => {
    onLeave(step + 1)
    if (pathname === "/settings")
      document.getElementById("ai-settings-heading")?.scrollIntoView({ block: "start" })
    else router.push(AI_SETTINGS_HREF)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-5 overflow-y-auto sm:max-w-lg">
        <DialogHeader className="pr-8">
          <p className="text-xs font-medium text-muted-foreground">
            {step + 1} of {STEPS.length}
          </p>
          <DialogTitle className="font-heading text-xl font-medium tracking-tight">
            {current.title}
          </DialogTitle>
          <DialogDescription className="text-sm leading-6">{current.body}</DialogDescription>
        </DialogHeader>
        {current.agents ? <AgentStatus onChecked={setAgentReady} /> : null}
        {current.tips ? (
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-6 marker:text-muted-foreground">
            {current.tips.map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ol>
        ) : null}
        {current.image ? (
          <Image
            src={current.image.src}
            alt={current.image.alt}
            sizes="(min-width: 640px) 480px, 100vw"
            className="h-auto w-full rounded-lg ring-1 ring-foreground/10"
            placeholder="blur"
          />
        ) : null}
        <DialogFooter className="sm:items-center sm:justify-between">
          {last ? (
            <Button variant="ghost" asChild>
              <Link href="/guide" onClick={onClose}>
                Read the full guide
              </Link>
            </Button>
          ) : (
            <span aria-hidden className="hidden sm:block" />
          )}
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            {step > 0 ? (
              <Button variant="outline" onClick={() => goTo(step - 1)}>
                Back
              </Button>
            ) : null}
            {needsAgent ? (
              <>
                <Button variant="outline" onClick={() => goTo(step + 1)}>
                  Next
                </Button>
                <Button onClick={connectAgent}>Connect an agent</Button>
              </>
            ) : !last ? (
              <Button onClick={() => goTo(step + 1)}>Next</Button>
            ) : libraryEmpty ? (
              <Button onClick={createProject}>Create project</Button>
            ) : (
              <Button onClick={onClose}>Done</Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The agent check's outcome: still running, failed, or each provider's probe. */
type AgentCheck =
  | { state: "checking" }
  | { state: "failed" }
  | { state: "done"; providers: ProviderAvailability[] }

/**
 * Checks which AI agents are installed and signed in, the same way Settings
 * does, and lists them with their status. Reports whether any is ready
 * through `onChecked`; a failed check reports not ready.
 */
function AgentStatus({ onChecked }: { onChecked: (ready: boolean) => void }) {
  const [check, setCheck] = useState<AgentCheck>({ state: "checking" })

  useEffect(() => {
    const controller = new AbortController()
    fetch("/api/providers", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Could not check agents")
        return (await response.json()) as ProviderAvailability[]
      })
      .then((providers) => {
        setCheck({ state: "done", providers })
        onChecked(hasConnectedProvider(providers))
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setCheck({ state: "failed" })
        // Unknown counts as not ready, so the step still offers the way to Settings.
        onChecked(false)
      })
    return () => controller.abort()
  }, [onChecked])

  if (check.state === "failed")
    return (
      <p className="text-sm text-muted-foreground" aria-live="polite">
        Blitz couldn&apos;t check your agents just now. Settings › AI settings shows each one
        and can check again.
      </p>
    )

  const providers = check.state === "done" ? check.providers : []
  const ready = check.state === "done" && hasConnectedProvider(providers)

  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-lg ring-1 ring-foreground/10" aria-busy={check.state === "checking"}>
        {AI_PROVIDER_OPTIONS.map((option) => {
          const provider = providers.find((item) => item.providerId === option.id)
          const badge = provider ? connectionBadge(provider) : null
          return (
            <li key={option.id} className="flex items-center gap-2 px-3 py-2.5 text-sm">
              <ProviderIcon provider={option.id} className="size-4" />
              <span className="flex-1">{option.label}</span>
              {badge ? (
                <Badge variant={badge.variant}>{badge.label}</Badge>
              ) : (
                <span className="text-xs text-muted-foreground">Checking</span>
              )}
            </li>
          )
        })}
      </ul>
      {check.state === "done" ? (
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {ready
            ? "You're ready. Choose which model teaches, writes questions and researches in Settings › AI settings."
            : "None is signed in yet. Connect one in Settings, then open the Library to finish the tour."}
        </p>
      ) : null}
    </div>
  )
}

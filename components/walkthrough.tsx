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
 * The two look steps have the same choices as Settings › General › Appearance:
 * the whole window first, then its details. The agent step checks which AI agents are signed in. When none is, it can
 * take the learner to Settings › AI; the tour then picks up where it
 * left off the next time they open the Library. The access step after it sets
 * the level new chats start with. The full explanation lives in `BLITZ.md`,
 * shown at `/guide`.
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
import { AppearanceChoices } from "@/components/settings/appearance-settings"
import { NewChatAccessChoice } from "@/components/settings/new-chat-access-choice"
import { CheckCircleIcon, FolderIcon, LayersIcon } from "@/components/ui/icon"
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
import { useEasedHeight } from "@/hooks/use-eased-height"
import { AI_PROVIDER_OPTIONS } from "@/lib/ai-model-settings"
import { hasConnectedProvider, providerStatus } from "@/lib/provider-status"
import type { ProviderAvailability } from "@/lib/server/providers/types"
import { cn } from "@/lib/utils"

/** One best practice: a short headline with a line of why, beside an icon. */
type WalkthroughTip = {
  icon: typeof FolderIcon
  title: string
  text: string
}

/** One page of the walkthrough. Keep the copy to a sentence or two; BLITZ.md has the detail. */
type WalkthroughStep = {
  title: string
  /** One short sentence. Optional when the step's tips or status list says it all. */
  body?: string
  /** A real screenshot of the screen the step describes, from the README's sample lesson. */
  image?: { src: StaticImageData; alt: string }
  /** Best practices, shown as a scannable list. */
  tips?: WalkthroughTip[]
  /** Lets the learner choose the theme, accent colour, navigation and panels, or the details: where icons show. */
  look?: "look" | "details"
  /** Shows which AI agents are signed in, and offers to connect one. */
  agents?: true
  /** Lets the learner choose the access level new chats start with. */
  access?: true
}

/** The walkthrough's pages, in order. Keep them in step with BLITZ.md. */
const STEPS: WalkthroughStep[] = [
  {
    title: "Blitz teaches you your own course material",
    body: "Add your slides and notes. Blitz writes a lesson from them, asks you questions, and brings back what you got wrong.",
    image: {
      src: heroImage,
      alt: "A lesson on hash tables, open on a laptop and on a phone",
    },
  },
  {
    title: "Choose your look",
    body: "Each choice shows straight away. You can change them later in Settings.",
    look: "look",
  },
  {
    title: "Choose the details",
    body: "Where your projects' icons show.",
    look: "details",
  },
  {
    title: "Connect your AI agent",
    body: "Blitz teaches with an AI agent you already use, so there's no API key to set up.",
    agents: true,
  },
  {
    title: "Choose your agent's access",
    body: "What new chats start with. You can change it in any chat, or in Settings › AI.",
    access: true,
  },
  {
    title: "Add your material",
    tips: [
      {
        icon: FolderIcon,
        title: "One project per course",
        text: "Keep each module's material together.",
      },
      {
        icon: LayersIcon,
        title: "One unit per week",
        text: "A unit is taught as one lesson. Add its slides, transcripts and notes together.",
      },
      {
        icon: CheckCircleIcon,
        title: "Take the quick check",
        text: "Sections you already know will be shorter.",
      },
    ],
  },
  {
    title: "Practise your weak topics",
    body: "Practice quizzes favour what you get wrong. Review brings back questions from every project when it's time to see them again.",
    image: {
      src: phonesImage,
      alt: "Blitz on a phone: the Library, a lesson, and a project's units",
    },
  },
  {
    title: "Ask Blitz",
    body: "Ask Blitz is at the top of every study page and already knows what you're looking at. For anything else, open Chat.",
  },
]

/** Where Settings shows the agent connections. */
const AI_SETTINGS_HREF = "/settings?tab=ai"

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

/** A button that reopens the walkthrough at its first step, for Settings. */
export function ShowWalkthroughButton() {
  const { open } = useWalkthrough()
  return (
    <Button variant="secondary" size="pill" onClick={open}>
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
    router.push(AI_SETTINGS_HREF)
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        className="sm:max-w-lg"
        // A step without a body has no description; the tips that follow speak for it.
        {...(current.body ? {} : { "aria-describedby": undefined })}
      >
        <StepContent step={step}>
          <DialogHeader className="pr-10">
            <DialogTitle>{current.title}</DialogTitle>
            {current.body ? (
              <DialogDescription className="text-base leading-relaxed">{current.body}</DialogDescription>
            ) : null}
          </DialogHeader>
          {current.look ? <AppearanceChoices part={current.look} /> : null}
          {current.agents ? <AgentStatus onChecked={setAgentReady} /> : null}
          {current.access ? <NewChatAccessChoice /> : null}
          {current.tips ? (
            <ul className="space-y-4">
              {current.tips.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex gap-3.5">
                  <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-brand" />
                  <div>
                    <p className="text-base font-medium">{title}</p>
                    <p className="mt-0.5 text-[15px] leading-snug text-muted-foreground">{text}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          {current.image ? (
            <Image
              src={current.image.src}
              alt={current.image.alt}
              sizes="(min-width: 640px) 480px, 100vw"
              className="h-auto w-full rounded-xl ring-1 ring-foreground/10"
              placeholder="blur"
            />
          ) : null}
        </StepContent>
        <DialogFooter className={STEP_FOOTER}>
          <p className="text-[15px] text-muted-foreground max-sm:basis-full max-sm:text-center sm:mr-auto">
            Step {step + 1} of {STEPS.length}
          </p>
          {step > 0 ? (
            <Button variant="secondary" onClick={() => goTo(step - 1)}>
              Back
            </Button>
          ) : null}
          {last ? (
            <Button variant="secondary" asChild>
              <Link href="/guide" onClick={onClose}>
                Full guide
              </Link>
            </Button>
          ) : null}
          {needsAgent ? (
            <>
              <Button variant="secondary" onClick={() => goTo(step + 1)}>
                Next
              </Button>
              <Button variant="brand" onClick={connectAgent}>
                Connect an agent
              </Button>
            </>
          ) : !last ? (
            <Button variant="brand" onClick={() => goTo(step + 1)}>
              Next
            </Button>
          ) : libraryEmpty ? (
            <Button variant="brand" onClick={createProject}>
              Create project
            </Button>
          ) : (
            <Button variant="brand" onClick={onClose}>
              Done
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The look of a tour's row of buttons, here and in the What's new tour. It stays in reach at the
 * bottom while a step taller than the window scrolls behind it.
 */
export const STEP_FOOTER =
  "sticky -bottom-5 z-10 -mx-5 -mb-5 items-center bg-popover px-5 pt-3 pb-5 max-sm:-bottom-[calc(1.25rem+env(safe-area-inset-bottom))] sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6"

/** Holds what a step shows above its buttons, easing the dialog to the next step's height. */
export function StepContent({ step, children }: { step: number; children: ReactNode }) {
  const ref = useEasedHeight<HTMLDivElement>(step)
  return (
    <div ref={ref} className="grid min-w-0 gap-5">
      {children}
    </div>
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
      <p className="text-[15px] text-muted-foreground" aria-live="polite">
        Your agents couldn&apos;t be checked. Settings › AI shows each one.
      </p>
    )

  const providers = check.state === "done" ? check.providers : []
  const ready = check.state === "done" && hasConnectedProvider(providers)

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border" aria-busy={check.state === "checking"}>
        {AI_PROVIDER_OPTIONS.map((option) => {
          const provider = providers.find((item) => item.providerId === option.id)
          const status = provider ? providerStatus(provider) : null
          return (
            <li key={option.id} className="flex min-h-12 items-center gap-3 text-base">
              <ProviderIcon provider={option.id} className="size-4.5" />
              <span className="flex-1 font-medium">{option.label}</span>
              <span
                className={cn(
                  "text-[15px]",
                  status?.tone === "ready" ? "text-success" : "text-muted-foreground"
                )}
              >
                {status?.label ?? "Checking"}
              </span>
            </li>
          )
        })}
      </ul>
      {check.state === "done" ? (
        <p className="text-[15px] text-muted-foreground" aria-live="polite">
          {ready
            ? "You're ready to learn."
            : "None is signed in yet. Connect one, then come back to the Library."}
        </p>
      ) : null}
    </div>
  )
}

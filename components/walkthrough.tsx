"use client"

/**
 * The first-run walkthrough: a short dialog of steps that explains what Blitz
 * does and where to start.
 *
 * `WalkthroughProvider` sits in the root layout. It opens the dialog by itself
 * once, on a new installation with an empty Library (see
 * `convex/walkthrough.ts`), and lets Settings and the guide page reopen it with
 * `useWalkthrough().open()`. Closing it on any step records it as seen. The
 * full explanation lives in `BLITZ.md`, shown at `/guide`.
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

/** One page of the walkthrough. */
type WalkthroughStep = {
  title: string
  body: string
  /** A real screenshot of the screen the step describes, from the README's sample lesson. */
  image?: { src: StaticImageData; alt: string }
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
    title: "Make a project for each course",
    body: "Add files, pasted notes or a public link. Each upload is filed into a unit, usually a week or a lecture, and is ready to teach once its text is extracted.",
    image: {
      src: projectImage,
      alt: "A project page with Practice, Sources and Listen, the lesson to continue, and its units",
    },
  },
  {
    title: "Open a unit to start a lesson",
    body: "Teach works through the unit section by section, with citations back to your sources and quick checks along the way. Select any text in a lesson to ask about it.",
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
    body: "Chat answers with your material as evidence, and can explain how Blitz works too. Blitz uses the AI coding agent you already have signed in; choose it and its model in Settings.",
  },
]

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
export function ShowWalkthroughButton({
  variant = "outline",
}: {
  variant?: "outline" | "default"
}) {
  const { open } = useWalkthrough()
  return (
    <Button variant={variant} onClick={open}>
      Show the walkthrough
    </Button>
  )
}

/**
 * Provides the walkthrough to its children and renders the dialog. Opens it
 * once on its own when the installation has never seen it.
 */
export function WalkthroughProvider({ children }: { children: ReactNode }) {
  const status = useQuery(api.walkthrough.status, {})
  const markSeen = useMutation(api.walkthrough.markSeen)
  const [isOpen, setIsOpen] = useState(false)
  const [step, setStep] = useState(0)
  // Opening by itself happens at most once per page load, even if the query reruns.
  const autoOpened = useRef(false)

  useEffect(() => {
    if (autoOpened.current || !status?.showOnStart) return
    autoOpened.current = true
    setStep(0)
    setIsOpen(true)
  }, [status?.showOnStart])

  const open = useCallback(() => {
    setStep(0)
    setIsOpen(true)
  }, [])

  /** Closes the dialog and records it as seen; a failed save only means it may show again. */
  const close = useCallback(() => {
    setIsOpen(false)
    markSeen({}).catch(() => {})
  }, [markSeen])

  const controls = useMemo(() => ({ open }), [open])

  return (
    <WalkthroughContext.Provider value={controls}>
      {children}
      <WalkthroughDialog
        open={isOpen}
        step={step}
        onStepChange={setStep}
        onClose={close}
        libraryEmpty={status?.libraryEmpty ?? false}
      />
    </WalkthroughContext.Provider>
  )
}

/**
 * Renders the current step with Back and Next, and on the last step the next
 * useful action: create the first project, or read the full guide.
 */
function WalkthroughDialog({
  open,
  step,
  onStepChange,
  onClose,
  libraryEmpty,
}: {
  open: boolean
  step: number
  onStepChange: (step: number) => void
  onClose: () => void
  libraryEmpty: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  const current = STEPS[step]
  const last = step === STEPS.length - 1

  /** Closes the walkthrough and opens the Library's create-project dialog. */
  const createProject = () => {
    onClose()
    // The Library listens for this hash; a same-page change needs a real hashchange event.
    if (pathname === "/") window.location.hash = "new-project"
    else router.push("/#new-project")
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="gap-5 sm:max-w-lg">
        <DialogHeader className="pr-8">
          <p className="text-xs font-medium text-muted-foreground">
            {step + 1} of {STEPS.length}
          </p>
          <DialogTitle className="font-heading text-xl font-medium tracking-tight">
            {current.title}
          </DialogTitle>
          <DialogDescription className="text-sm leading-6">{current.body}</DialogDescription>
        </DialogHeader>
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
              <Button variant="outline" onClick={() => onStepChange(step - 1)}>
                Back
              </Button>
            ) : null}
            {!last ? (
              <Button onClick={() => onStepChange(step + 1)}>Next</Button>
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

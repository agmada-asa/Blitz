"use client"

/**
 * Written answers: up to five prompts from a project's explanations, each
 * answered in the learner's own words and then compared with the model answer.
 * Drafts save as the learner types, so an unfinished set resumes at the first
 * prompt not yet compared. Shares the question screen's frame with drills.
 */

import { useMutation, useQuery } from "convex/react"
import Link from "next/link"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { AskBlitzButton, PageHeader } from "@/components/page-header"
import {
  AskBlitzLayout,
  projectAskSubject,
  useAskBlitz,
  type AskSubject,
} from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { QuestionHeading } from "@/components/study/question-view"
import {
  StudyButton,
  StudyLink,
  StudyLoading,
  StudyMessage,
  StudyScreen,
} from "@/components/study/study-screen"
import { Button } from "@/components/ui/button"
import { FileIcon } from "@/components/ui/icon"
import { plainMarkdownRenderer } from "@/components/ui/markdown"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { WritingActivity, WritingActivityItem } from "@/convex/writing"
import { HINT_PROMPT, writtenAnswerPrompt } from "@/lib/ask-blitz"

/** Props for one project written-answer activity. */
export type WrittenActivityProps = {
  projectId: string
  topicId?: string
}

/** Longest answer the server keeps. */
const MAX_ANSWER_CHARACTERS = 10_000

/** Delay after the last change before a draft saves. */
const AUTOSAVE_DELAY_MS = 800

/** Creates a stable request key used when starting or resuming an activity. */
function createRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** Reads an actionable error from a failed Convex action. */
function readActivityError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message.trim() : ""
  const knownErrors: Array<[string, string]> = [
    [
      "Written practice scan limit reached",
      "This project is too large to scan here. Choose a different topic.",
    ],
    ["Project not found", "This project could not be found."],
    [
      "Topic does not belong to project",
      "This topic is not part of the project.",
    ],
    [
      "Item does not belong to written activity",
      "That question is no longer available.",
    ],
    [
      "Written item is no longer available",
      "That question is no longer available.",
    ],
    ["Answer is too long", "Keep your answer under 10,000 characters."],
  ]
  return knownErrors.find(([known]) => message.includes(known))?.[1] ?? fallback
}

/** Renders one set of written answers, from its first prompt to its end. */
export function WrittenActivity({ projectId, topicId }: WrittenActivityProps) {
  const projectKey = projectId as Id<"projects">
  const topicKey = topicId as Id<"topics"> | undefined
  const scope = useMemo(
    () => (topicKey ? { projectId: projectKey, topicId: topicKey } : { projectId: projectKey }),
    [projectKey, topicKey]
  )
  const project = useQuery(api.projects.getProject, { projectId: projectKey })
  const loadedActivity = useQuery(api.writing.getLatest, scope)
  const startActivity = useMutation(api.writing.start)
  const saveAnswer = useMutation(api.writing.saveAnswer)
  const ask = useAskBlitz()
  const [requestId, setRequestId] = useState(createRequestId)
  const [activityOverride, setActivityOverride] = useState<WritingActivity>()
  /** The prompt on screen; one past the last shows the end. */
  const [index, setIndex] = useState<number>()
  const [startPending, setStartPending] = useState(false)
  /** Whether the project turned out to have no prompts. */
  const [empty, setEmpty] = useState(false)
  const [error, setError] = useState("")
  /** The message Ask Blitz starts with for the prompt on screen. */
  const [draftPrompt, setDraftPrompt] = useState(HINT_PROMPT)
  /**
   * What has been written for each prompt since the page opened. Going back to
   * a prompt shows this, as its save may still be on the way.
   */
  const [written, setWritten] = useState<Record<string, string>>({})
  const startAttempted = useRef(false)

  const activity =
    activityOverride &&
    (!loadedActivity || loadedActivity.updatedAt < activityOverride.updatedAt)
      ? activityOverride
      : loadedActivity
  const firstOpen = activity?.items.findIndex((entry) => !entry.revealed) ?? -1
  // Resumes at the first prompt not yet compared, until the learner moves.
  const current = index ?? (firstOpen < 0 ? (activity?.items.length ?? 0) : firstOpen)
  const item = activity?.items[current]
  const practice = projectHref(projectId, "practice")

  /** Starts one set, leaving any retry to the learner. */
  const beginActivity = useCallback(
    async (nextRequestId: string): Promise<void> => {
      startAttempted.current = true
      setStartPending(true)
      setError("")
      try {
        const started = await startActivity({ ...scope, requestId: nextRequestId })
        setActivityOverride(started ?? undefined)
        setEmpty(!started)
        setIndex(undefined)
      } catch (reason: unknown) {
        setError(readActivityError(reason, "Written answers couldn't start. Try again."))
      } finally {
        setStartPending(false)
      }
    },
    [scope, startActivity]
  )

  useEffect(() => {
    if (loadedActivity !== null || startAttempted.current || startPending) return
    void beginActivity(requestId)
  }, [beginActivity, loadedActivity, requestId, startPending])

  /** Moves to another prompt, or past the last one to the end. */
  function moveTo(next: number): void {
    ask.dismiss()
    setIndex(next)
  }

  /** Starts another set once this one is complete. */
  function restart(): void {
    if (startPending) return
    ask.dismiss()
    const nextRequestId = createRequestId()
    setRequestId(nextRequestId)
    void beginActivity(nextRequestId)
  }

  /** Describes the prompt on screen as something to ask about. */
  function promptSubject(entry: WritingActivityItem): AskSubject {
    return {
      key: entry.itemId,
      card: {
        id: entry.itemId,
        projectId: projectKey,
        title: entry.title,
        sourceLabel: "Written answers",
        prompt: draftPrompt,
      },
    }
  }

  /** Opens or closes Ask Blitz from the header. */
  function toggleAsk(trigger: HTMLElement): void {
    ask.toggle(
      item
        ? promptSubject(item)
        : projectAskSubject({ id: projectKey, title: project?.title ?? "", page: "Written answers" }),
      trigger
    )
  }

  const { redraft } = ask
  const itemId = item?.itemId
  /** Keeps the drafted message in step with how far the learner has got. */
  const noteDraft = useCallback(
    (prompt: string): void => {
      setDraftPrompt(prompt)
      if (itemId) redraft(itemId, prompt)
    },
    [itemId, redraft]
  )

  const back = (
    <Button asChild variant={activity ? "brand" : "secondary"} size="pill">
      <Link href={practice}>Back to Practice</Link>
    </Button>
  )

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={
        <PageHeader
          back={{ href: practice, label: "Practice" }}
          title="Written answers"
          actions={<AskBlitzButton open={Boolean(ask.open)} onClick={toggleAsk} />}
          progress={activity?.items.map((entry) => ({ key: entry.itemId, fill: entry.revealed ? 1 : 0 }))}
        />
      }
    >
      {!activity ? (
        !error && (startPending || !empty) ? (
          <StudyLoading label="Loading written answers" />
        ) : (
          <StudyMessage
            alert={Boolean(error)}
            title={error ? "Written answers didn't start" : "Nothing to write about yet"}
            detail={error || "Written answers come from a unit's lesson. Study one first, then come back."}
          >
            {back}
            {error ? (
              <Button variant="brand" size="pill" onClick={() => void beginActivity(requestId)}>
                Try again
              </Button>
            ) : null}
          </StudyMessage>
        )
      ) : item ? (
        <WrittenPrompt
          key={`${activity._id}:${item.itemId}`}
          item={item}
          initialAnswer={written[`${activity._id}:${item.itemId}`] ?? item.answer ?? ""}
          onWrite={(text) =>
            setWritten((previous) => ({ ...previous, [`${activity._id}:${item.itemId}`]: text }))
          }
          position={`${current + 1} of ${activity.items.length}`}
          save={async (answer, reveal) => {
            // Comparing completes the prompt, which must stay on screen until Next.
            if (reveal) setIndex(current)
            setActivityOverride(
              await saveAnswer({
                projectId: projectKey,
                activityId: activity._id,
                itemId: item.itemId,
                answer,
                reveal,
              })
            )
          }}
          onDraft={noteDraft}
          onAsk={(trigger) => ask.ask(promptSubject(item), trigger)}
          onPrevious={current > 0 ? () => moveTo(current - 1) : undefined}
          onNext={() => moveTo(current + 1)}
          nextLabel={current + 1 < activity.items.length ? "Next" : "Finish"}
        />
      ) : (
        <StudyMessage
          title="Written answers complete"
          detail={error || "Your answers are saved with this project."}
          alert={Boolean(error)}
        >
          <Button variant="secondary" size="pill" disabled={startPending} onClick={restart}>
            {startPending ? "Starting…" : "Restart"}
          </Button>
          {back}
        </StudyMessage>
      )}
    </AskBlitzLayout>
  )
}

/**
 * One prompt: a box to write in, then the learner's answer beside the model
 * answer. Editing afterwards goes back to the box.
 * @param initialAnswer What the box starts with.
 * @param onWrite Told each change to the answer.
 * @param save Saves the answer, and compares it when `reveal` is set.
 * @param onDraft Told what Ask Blitz should start with, at first and as it changes.
 */
function WrittenPrompt({
  item,
  initialAnswer,
  onWrite,
  position,
  save,
  onDraft,
  onAsk,
  onPrevious,
  onNext,
  nextLabel,
}: {
  item: WritingActivityItem
  initialAnswer: string
  onWrite: (answer: string) => void
  position: string
  save: (answer: string, reveal: boolean) => Promise<void>
  onDraft: (prompt: string) => void
  onAsk: (trigger: HTMLElement) => void
  /** Left out on the first prompt. */
  onPrevious?: () => void
  onNext: () => void
  nextLabel: string
}) {
  const [answer, setAnswer] = useState(initialAnswer)
  const [editing, setEditing] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle")
  const [error, setError] = useState("")
  /** Text not yet sent, or null once everything written has been. */
  const unsaved = useRef<string | null>(null)
  /** Saves run one after another, so an older draft never lands on a newer one. */
  const queue = useRef<Promise<void>>(Promise.resolve())
  const showsBox = !item.revealed || editing

  /** Sends one save after any already on its way. */
  function enqueue(text: string, reveal: boolean): Promise<void> {
    const next = queue.current.then(() => save(text, reveal))
    queue.current = next.catch(() => undefined)
    return next
  }

  /** Saves what has been written since the last save, if anything. */
  function saveDraft(): void {
    const text = unsaved.current
    if (!text?.trim()) return
    unsaved.current = null
    setSaveState("saving")
    enqueue(text, false)
      .then(() => setSaveState((state) => (unsaved.current === null ? "saved" : state)))
      .catch(() => {
        unsaved.current ??= text
        setSaveState("failed")
      })
  }

  const latestSaveDraft = useRef(saveDraft)
  useEffect(() => {
    latestSaveDraft.current = saveDraft
  })

  // Saves shortly after the learner stops typing.
  useEffect(() => {
    if (unsaved.current === null) return
    const timer = window.setTimeout(() => latestSaveDraft.current(), AUTOSAVE_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [answer])

  // Leaving before the pause still keeps what was written.
  useEffect(() => () => latestSaveDraft.current(), [])

  const draft = showsBox ? HINT_PROMPT : writtenAnswerPrompt(item.answer ?? "")
  useEffect(() => onDraft(draft), [draft, onDraft])

  /** Saves the answer and shows the model answer beside it. */
  async function compare(): Promise<void> {
    if (!answer.trim() || comparing) return
    setComparing(true)
    setError("")
    const text = answer
    unsaved.current = null
    try {
      await enqueue(text, true)
      setEditing(false)
      setSaveState("idle")
    } catch (reason: unknown) {
      unsaved.current ??= text
      setError(readActivityError(reason, "Your answer couldn't be compared. Try again."))
    } finally {
      setComparing(false)
    }
  }

  const previousLink = onPrevious ? (
    <StudyLink onClick={onPrevious} disabled={comparing}>
      Previous
    </StudyLink>
  ) : null

  if (!showsBox)
    return (
      <StudyScreen
        label={`Question ${position}`}
        links={
          <>
            {previousLink}
            <StudyLink
              onClick={() => {
                setAnswer(item.answer ?? "")
                setEditing(true)
              }}
            >
              Edit answer
            </StudyLink>
          </>
        }
        actions={
          <>
            <StudyButton variant="secondary" onClick={(event) => onAsk(event.currentTarget)}>
              <BlitzLogo mono size={18} className="size-4.5 text-brand" />
              Ask Blitz
            </StudyButton>
            <StudyButton variant="brand" onClick={onNext}>
              {nextLabel}
            </StudyButton>
          </>
        }
      >
        <QuestionHeading position={position} text={item.prompt} />
        <div className="mt-6 grid gap-7 md:mt-8 md:grid-cols-2 md:gap-9">
          <section aria-labelledby="your-answer" className="min-w-0">
            <h2 id="your-answer" className="mb-2 text-[17px] font-semibold">
              Your answer
            </h2>
            <p className="text-[17px] leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
              {item.answer}
            </p>
          </section>
          <section aria-labelledby="model-answer" className="min-w-0">
            <h2 id="model-answer" className="mb-2 text-[17px] font-semibold">
              Model answer
            </h2>
            <div className="text-[17px] leading-relaxed">{plainMarkdownRenderer(item.reference ?? "")}</div>
            {item.sourceLabels.length ? (
              <ul aria-label="Sources" className="mt-3.5 flex flex-wrap gap-2">
                {item.sourceLabels.map((label) => (
                  <li
                    key={label}
                    className="flex max-w-full items-center gap-2 rounded-xl bg-muted px-3 py-1.5 text-[15px] text-muted-foreground"
                  >
                    <FileIcon size={16} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">{label}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>
      </StudyScreen>
    )

  return (
    <StudyScreen
      label={`Question ${position}`}
      links={
        <>
          {previousLink}
          <StudyLink onClick={(event) => onAsk(event.currentTarget)}>
            <BlitzLogo mono size={16} className="size-4 text-brand" />
            Hint
          </StudyLink>
        </>
      }
      actions={
        <StudyButton
          variant="brand"
          disabled={!answer.trim() || comparing}
          onClick={() => void compare()}
        >
          {comparing ? "Comparing…" : "Compare answer"}
        </StudyButton>
      }
    >
      <QuestionHeading position={position} text={item.prompt} />
      <Textarea
        aria-label="Your answer"
        value={answer}
        maxLength={MAX_ANSWER_CHARACTERS}
        readOnly={comparing}
        placeholder="Write your answer"
        onChange={(event) => {
          unsaved.current = event.target.value
          setAnswer(event.target.value)
          onWrite(event.target.value)
          setSaveState("idle")
          setError("")
        }}
        className="mt-5 min-h-50 rounded-2xl border-transparent bg-muted px-4 py-3.5 text-[17px] leading-relaxed md:mt-7 md:px-5 md:py-4 md:text-lg dark:bg-muted"
      />
      <p role="status" className="mt-2.5 min-h-6 text-[15px] text-muted-foreground">
        {saveState === "saving"
          ? "Saving…"
          : saveState === "saved"
            ? "Draft saved"
            : saveState === "failed"
              ? "Your draft couldn't be saved. It will be sent when you compare it."
              : ""}
      </p>
      {error ? (
        <p role="alert" className="mt-2 text-base text-destructive">
          {error}
        </p>
      ) : null}
    </StudyScreen>
  )
}

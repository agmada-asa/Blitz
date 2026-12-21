"use client"

/**
 * One adaptive drill: up to ten questions, missed and weak material first,
 * with immediate feedback. A wrong answer offers Ask Blitz, which opens a chat
 * about that question in the side pane, so the drill keeps its place and the
 * unit's Teach lesson is left alone. The end screen summarises the drill: XP,
 * concepts and their strength, today's goal, and the missed questions to ask
 * about. The deck is fetched once so answering does not reshuffle it mid-drill.
 */

import Link from "next/link"
import { useConvex } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"

import type { SourceSelection } from "@/components/chat/source-pane"
import { SessionSummary } from "@/components/progress/session-summary"
import { LearningSidePane, type LearningSidePaneTab } from "@/components/projects/learning-side-pane"
import { Button } from "@/components/ui/button"
import { InteractiveBlocksProvider } from "@/components/ui/interactive-blocks"
import { plainMarkdownRenderer } from "@/components/ui/markdown"
import { QuizBlockView } from "@/components/ui/interactive-blocks/quiz-block"
import { ArrowLeftIcon, ArrowRightIcon } from "@/components/ui/icon"
import { Progress } from "@/components/ui/progress"
import { ResizeHandle } from "@/components/ui/resize-handle"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { usePaneWidth } from "@/hooks/use-pane-width"
import { createClientMessageId } from "@/lib/client/teach-turn"
import { missedQuestionPrompt } from "@/lib/drill"
import type { QuizBlock } from "@/lib/interactive-blocks"
import { COMBO_START, comboBonus } from "@/lib/progress"
import { cn } from "@/lib/utils"

/** One question in the drill deck. */
type DrillQuestion = FunctionReturnType<typeof api.practice.drill>[number]

/** Questions asked in one drill. */
const DRILL_LENGTH = 10

/** Where the side pane's dragged width is saved in this browser. */
const SIDE_PANE_WIDTH_KEY = "blitz.drill.sidePaneWidth"

/** The side pane's narrowest width in CSS pixels. */
const SIDE_PANE_MIN_WIDTH = 384

/** Room the question keeps beside the pane, matching the grid's `calc(100%-30rem)`. */
const QUESTION_MIN_WIDTH = 480

/** The missed question the side pane is about. */
type OpenQuestion = {
  question: DrillQuestion
  /** Which opening of the pane this is; a new number starts the pane afresh. */
  pane: number
  /** Whether its chat has been saved, so there is more here than an unsent draft. */
  saved: boolean
}

/** Result of one answered question, with the answer so Ask Blitz can explain it. */
type DrillResult = { correct: boolean; answer: string[] }

/** The chat a missed question started. */
type QuestionChat = {
  id: Id<"workspaceChats">
  /** The result its latest message was sent under; a newer wrong answer hasn't been asked about. */
  asked?: DrillResult
}

/**
 * Posts an answer to the shared learning endpoint, which scores it and
 * updates the concept's review state.
 * @throws With a learner-facing message when the answer could not be saved.
 */
async function submitAnswer(
  projectId: string,
  question: DrillQuestion,
  selectedOptionIds: string[],
  confidence?: "guess"
): Promise<{ correct: boolean }> {
  const [first] = selectedOptionIds
  const answer =
    question.quiz.type === "true-false"
      ? first === "true"
      : question.quiz.type === "single-choice"
        ? first
        : selectedOptionIds
  const response = await fetch("/api/learning/answer", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      projectId,
      itemId: question.itemId,
      clientEventId: `drill:${createClientMessageId()}`,
      occurredAt: Date.now(),
      answer,
      ...(confidence ? { confidence } : {}),
    }),
  })
  const payload = (await response.json().catch(() => null)) as {
    isCorrect?: unknown
    status?: unknown
    error?: unknown
  } | null
  if (!response.ok || typeof payload?.isCorrect !== "boolean" || payload.status === "invalid")
    throw new Error(typeof payload?.error === "string" ? payload.error : "Your answer could not be saved.")
  return { correct: payload.isCorrect }
}

/**
 * Renders a drill for a project, optionally limited to one unit, with
 * `focus: "weak"` to questions on weak topics, or with `conceptIds` to
 * questions on those concepts.
 */
export function DrillSession({
  projectId,
  unitId,
  focus,
  conceptIds,
}: {
  projectId: string
  unitId?: string
  focus?: "weak"
  conceptIds?: string[]
}) {
  const convex = useConvex()
  const [deck, setDeck] = useState<DrillQuestion[] | null>(null)
  const [loadError, setLoadError] = useState("")
  const [index, setIndex] = useState(0)
  const [results, setResults] = useState<Record<string, DrillResult>>({})
  const [round, setRound] = useState(0)
  // When this round's deck arrived; the summary counts answers from then on.
  const [startedAt, setStartedAt] = useState(0)
  // Right answers in a row, for the combo counter. It starts from the run the
  // server is scoring, so a run carried in from Review keeps its bonus.
  const [run, setRun] = useState(0)
  const nextRef = useRef<HTMLButtonElement>(null)
  // The missed question open in the side pane, and a source opened from its chat.
  const [asking, setAsking] = useState<OpenQuestion | null>(null)
  /** Counts panes opened, so each opening has its own number. */
  const paneCount = useRef(0)
  const [source, setSource] = useState<SourceSelection>()
  const [paneTab, setPaneTab] = useState<LearningSidePaneTab>("chat")
  /** Chats started this round by question, so asking again reopens the same one. */
  const [askChats, setAskChats] = useState<Record<string, QuestionChat>>({})
  /** Questions whose first message is on its way, so a reopened pane can't start a second chat. */
  const [startingChats, setStartingChats] = useState<Record<string, boolean>>({})
  /** The button that opened the pane, which takes focus back when it closes. */
  const askTriggerRef = useRef<HTMLButtonElement | null>(null)
  const paneWidth = usePaneWidth(SIDE_PANE_WIDTH_KEY)
  const layoutRef = useRef<HTMLDivElement>(null)
  const base = `/projects/${encodeURIComponent(projectId)}`
  // A stable key, so a new array with the same concepts doesn't refetch the deck.
  const conceptKey = conceptIds?.join(",") ?? ""

  // Fetches a fresh deck at the start of each round.
  useEffect(() => {
    let active = true
    const now = Date.now()
    const concepts = conceptKey ? (conceptKey.split(",") as Id<"concepts">[]) : []
    Promise.all([
      convex.query(api.practice.drill, {
        projectId: projectId as Id<"projects">,
        ...(unitId ? { unitId: unitId as Id<"units"> } : {}),
        ...(focus ? { focus } : {}),
        ...(concepts.length ? { conceptIds: concepts } : {}),
        limit: DRILL_LENGTH,
        now,
      }),
      convex.query(api.progress.today, {
        tzOffsetMinutes: new Date().getTimezoneOffset(),
        now,
      }),
    ])
      .then(([questions, today]) => {
        if (!active) return
        setLoadError("")
        setDeck(questions)
        setStartedAt(Date.now())
        setIndex(0)
        setResults({})
        setAskChats({})
        setRun(today.run)
      })
      .catch(() => {
        if (active) setLoadError("Questions could not be loaded. Try again.")
      })
    return () => {
      active = false
    }
  }, [convex, projectId, unitId, focus, conceptKey, round])

  const current = deck?.[index]
  const answered = current ? results[current.itemId] : undefined
  const finished = Boolean(deck && deck.length && index >= deck.length)

  const onQuizAnswer = useCallback(
    async (_block: QuizBlock, selectedOptionIds: string[], confidence?: "guess") => {
      if (!current) return null
      const result = await submitAnswer(projectId, current, selectedOptionIds, confidence)
      setResults((previous) => ({
        ...previous,
        [current.itemId]: { ...result, answer: selectedOptionIds },
      }))
      setRun((value) => (result.correct ? value + 1 : 0))
      // After Try again, an unsent question would still quote the earlier answer.
      setAsking((open) => (open?.saved ? open : null))
      // Move focus to Next so keyboard learners can continue with Enter.
      window.requestAnimationFrame(() => nextRef.current?.focus())
      return result
    },
    [current, projectId]
  )
  const interactive = useMemo(
    () => ({ onQuizAnswer, acceptsConfidence: true }),
    [onQuizAnswer]
  )

  const correctCount = Object.values(results).filter((result) => result.correct).length
  const missed = deck?.filter((question) => results[question.itemId]?.correct === false) ?? []

  /** Opens the side pane on a missed question, from the button that was pressed. */
  function askAbout(question: DrillQuestion, trigger: HTMLButtonElement): void {
    askTriggerRef.current = trigger
    setPaneTab("chat")
    if (asking?.question.itemId === question.itemId) return
    setSource(undefined)
    paneCount.current += 1
    setAsking({
      question,
      pane: paneCount.current,
      saved: Boolean(askChats[question.itemId]),
    })
  }

  /**
   * Remembers the chat a question started, and the answer its latest message
   * was sent under. When the pane was closed and opened again before the chat
   * was saved, it is showing a fresh draft, so it starts over on the saved chat.
   */
  function rememberChat(
    from: OpenQuestion,
    chatId: Id<"workspaceChats">,
    asked: DrillResult | undefined
  ): void {
    setAskChats((previous) => ({
      ...previous,
      [from.question.itemId]: { id: chatId, asked },
    }))
    paneCount.current += 1
    const pane = paneCount.current
    setAsking((open) =>
      open?.question.itemId === from.question.itemId
        ? {
            ...open,
            saved: true,
            pane: open.saved || open.pane === from.pane ? open.pane : pane,
          }
        : open
    )
  }

  /**
   * Drafts the message about a missed question's latest answer.
   * @returns Nothing once its chat has been asked about that answer, or it was right.
   */
  function promptFor(question: DrillQuestion): string | undefined {
    const result = results[question.itemId]
    if (!result || result.correct) return undefined
    if (askChats[question.itemId]?.asked === result) return undefined
    return missedQuestionPrompt(question.quiz, result.answer)
  }

  /** Closes the whole side pane; its chat stays saved and carries on replying. */
  function closePane(): void {
    setAsking(null)
    setSource(undefined)
    // The button is gone when the drill has moved on, and focus is then left alone.
    window.requestAnimationFrame(() => askTriggerRef.current?.focus())
  }

  /** Closes the tab that is showing, going back to the chat from a source. */
  function closePaneTab(): void {
    if (!source || paneTab === "chat") return closePane()
    setSource(undefined)
    setPaneTab("chat")
  }

  /** Moves on, closing the pane so it never sits beside a different question. */
  function showNext(): void {
    setAsking(null)
    setSource(undefined)
    setIndex((value) => value + 1)
  }

  const drill = (
    <main className="mx-auto flex min-h-[calc(100svh-84px)] w-full max-w-2xl flex-col px-4 py-6 text-foreground sm:px-6 sm:py-10 md:min-h-svh">
      <div className="flex items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2 min-h-9">
          <Link href={`${base}/practice`}>
            <ArrowLeftIcon aria-hidden="true" /> Practice
          </Link>
        </Button>
        {deck && deck.length && !finished ? (
          <p className="flex items-center gap-3 text-sm text-muted-foreground tabular-nums">
            {run >= COMBO_START ? (
              <span key={run} className="combo-chip font-medium text-brand">
                {run} in a row · +{comboBonus(run)} XP
              </span>
            ) : null}
            <span>
              {index + 1} of {deck.length}
            </span>
          </p>
        ) : null}
      </div>
      {deck && deck.length && !finished ? (
        <Progress
          value={(index / deck.length) * 100}
          aria-label={`Question ${index + 1} of ${deck.length}`}
          className="mt-3 h-1 [&_[data-slot=progress-indicator]]:bg-brand"
        />
      ) : null}

      {loadError ? (
        <div className="mt-10" role="alert">
          <p className="text-sm text-destructive">{loadError}</p>
          <Button
            className="mt-4 min-h-11 rounded-full"
            onClick={() => {
              setLoadError("")
              setDeck(null)
              setRound((value) => value + 1)
            }}
          >
            Try again
          </Button>
        </div>
      ) : deck === null ? (
        <div className="mt-10 space-y-3" aria-label="Loading questions">
          <Skeleton className="h-6 w-1/3" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : !deck.length ? (
        <section className="mt-10">
          <h1 className="font-heading text-2xl font-semibold">
            {focus === "weak"
              ? "No weak topics to drill"
              : conceptKey
                ? "No questions on these ideas yet"
                : "No questions yet"}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {focus === "weak"
              ? "Nothing you've drilled is slipping right now. Go to Practice to drill everything or relearn a topic."
              : conceptKey
                ? "Write more questions for this unit on the Practice screen, then come back to drill them."
                : "Generate questions for a unit on the Practice screen, then come back to drill."}
          </p>
          <Button asChild className="mt-5 min-h-11 rounded-full">
            <Link href={`${base}/practice`}>Go to Practice</Link>
          </Button>
        </section>
      ) : finished ? (
        <div className="mt-10">
          <SessionSummary
            projectId={projectId}
            unitId={unitId}
            since={startedAt}
            eyebrow="Drill complete"
            title={`${correctCount} of ${deck.length} correct`}
            headingLevel="h1"
            actions={
              <>
                <Button
                  onClick={() => {
                    setAsking(null)
                    setSource(undefined)
                    setDeck(null)
                    setRound((value) => value + 1)
                  }}
                  className="min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85"
                >
                  Drill again
                </Button>
                <Button asChild variant="outline" className="min-h-11 rounded-full px-5">
                  <Link href={`${base}/practice`}>Back to Practice</Link>
                </Button>
              </>
            }
          >
            {missed.length ? (
              <div className="mt-6">
                <h2 className="text-sm font-medium">Missed</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  These come back first next time. Ask about them now while they are fresh.
                </p>
                <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-card">
                  {missed.map((question) => (
                    <li
                      key={question.itemId}
                      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="font-medium break-words">{question.quiz.concept}</p>
                        <p className="text-xs text-muted-foreground">{question.unitTitle}</p>
                      </div>
                      <Button
                        variant="outline"
                        className="min-h-10 shrink-0 rounded-full px-4"
                        aria-label={`Ask Blitz about ${question.quiz.concept}`}
                        onClick={(event) => askAbout(question, event.currentTarget)}
                      >
                        Ask Blitz
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </SessionSummary>
        </div>
      ) : current ? (
        <section className="mt-8 flex-1" aria-label={`Question ${index + 1}`}>
          <p className="mb-3 text-xs text-muted-foreground">
            {current.unitTitle}
            {current.lastOutcome === "incorrect" ? " · You missed this last time" : ""}
          </p>
          <InteractiveBlocksProvider value={interactive}>
            {/* A fresh key resets the quiz's local attempt state for each question. */}
            <QuizBlockView
              key={current.itemId}
              block={current.quiz}
              renderMarkdown={plainMarkdownRenderer}
            />
          </InteractiveBlocksProvider>
          {answered ? (
            <div className="mt-5 flex flex-wrap gap-2">
              <Button
                ref={nextRef}
                onClick={showNext}
                className="min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85"
              >
                {index + 1 < deck.length ? "Next question" : "See results"}
                <ArrowRightIcon aria-hidden="true" />
              </Button>
              {!answered.correct ? (
                <Button
                  variant="outline"
                  className="min-h-11 rounded-full px-5"
                  onClick={(event) => askAbout(current, event.currentTarget)}
                >
                  Ask Blitz
                </Button>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}
    </main>
  )

  return (
    <div
      ref={layoutRef}
      className={cn(
        // The row can't outgrow the screen, or a long reply would scroll the drill's header away.
        "grid min-w-0 grid-cols-1 lg:h-svh lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden",
        // The pane's column follows a dragged width, but never leaves the
        // question less than 30rem, even after the window shrinks.
        asking &&
          "lg:grid-cols-[minmax(0,1fr)_min(var(--side-pane-width,min(42vw,620px)),calc(100%-30rem))]"
      )}
      style={
        paneWidth.width === null
          ? undefined
          : ({ "--side-pane-width": `${paneWidth.width}px` } as CSSProperties)
      }
    >
      <div className="min-w-0 lg:h-full lg:overflow-y-auto">{drill}</div>
      {asking ? (
        <div className="contents lg:relative lg:block lg:h-full lg:min-w-0">
          {/* Only the desktop pane resizes; on smaller screens it is a full-screen dialog. */}
          <ResizeHandle
            label="Resize side panel"
            min={SIDE_PANE_MIN_WIDTH}
            max={() => (layoutRef.current?.clientWidth ?? window.innerWidth) - QUESTION_MIN_WIDTH}
            onResize={paneWidth.resize}
            onResizeEnd={paneWidth.save}
            onReset={paneWidth.reset}
            className="hidden lg:block"
          />
          <LearningSidePane
            key={asking.pane}
            sourceSelection={source}
            chatOpen
            chatCard={{
              id: asking.question.itemId,
              projectId: projectId as Id<"projects">,
              title: asking.question.quiz.concept,
              sourceLabel: asking.question.unitTitle,
              prompt: promptFor(asking.question),
              chatId: askChats[asking.question.itemId]?.id,
              starting: startingChats[asking.question.itemId],
              onChatStarting: (starting) =>
                setStartingChats((previous) => ({
                  ...previous,
                  [asking.question.itemId]: starting,
                })),
              onChatStarted: (chatId) =>
                rememberChat(asking, chatId, results[asking.question.itemId]),
            }}
            activeTab={paneTab}
            onTabChange={setPaneTab}
            onCloseTab={closePaneTab}
            onClose={closePane}
            onOpenSource={(selection) => {
              setSource(selection)
              setPaneTab("source")
            }}
          />
        </div>
      ) : null}
    </div>
  )
}

"use client"

/**
 * A timed test: up to 20 of a project's questions against a ten-minute clock,
 * with nothing marked until the end. The clock starts when the learner starts,
 * and the test finishes itself when time runs out. Answers stay on the page
 * until then and are posted one by one, so a failed request carries on from
 * where it stopped. The results list every question with both answers.
 */

import { useQuery } from "convex/react"
import Link from "next/link"
import { useMemo, useRef, useState } from "react"

import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { createSessionId, postSessionAnswer, useSessionDeck } from "@/components/study-session/use-session-deck"
import { Countdown, useCountdown } from "@/components/study/countdown"
import { QuestionResult } from "@/components/study/question-result"
import { PastQuestion, PastQuestionText, QuestionView } from "@/components/study/question-view"
import { StudyResults } from "@/components/study/study-results"
import { StudyButton, StudyLoading, StudyMessage, StudyScreen } from "@/components/study/study-screen"
import { questionAskSubject, roundAskSubject } from "@/components/study/use-question-ask"
import { Button } from "@/components/ui/button"
import { plainMarkdownRenderer } from "@/components/ui/markdown"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useQuizShortcuts } from "@/hooks/use-quiz-shortcuts"
import { answeredQuestionPrompt, UNANSWERED_PROMPT } from "@/lib/ask-blitz"
import { initialStructuredAnswer, isChoiceQuiz, structuredAnswerReady } from "@/lib/interactive-blocks"
import { checkedAnswer, questionFromSession, type CheckedAnswer, type StudyQuestion } from "@/lib/study-question"

/** How long a test lasts. */
const TEST_MINUTES = 10

/** One sitting of the test. */
type Sitting = {
  /** Part of each answer's attempt, so sitting it again counts as new answers. */
  id: string
  startedAt: number
  /** Limits it to these questions; every question when left out. */
  only?: ReadonlySet<string>
}

/** Where a sitting has got to. */
type Stage = "answering" | "marking" | "failed" | "results"

/** Joins a count and a noun, adding "s" for anything but one. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/** Whether an answer is complete enough to be marked. */
function isAnswered(question: StudyQuestion, answer: string[] | undefined): answer is string[] {
  if (!answer) return false
  return isChoiceQuiz(question.type) ? answer.length > 0 : structuredAnswerReady(question.type, answer)
}

/** Renders the timed test page, from its start page to its results. */
export function TimedTest({ projectId, topicId }: { projectId: string; topicId?: string }) {
  const project = useQuery(api.projects.getProject, { projectId: projectId as Id<"projects"> })
  const deck = useSessionDeck(projectId, topicId)
  const ask = useAskBlitz()
  const [sitting, setSitting] = useState<Sitting>()
  const [stage, setStage] = useState<Stage>("answering")
  const [index, setIndex] = useState(0)
  /** What the learner has put for each question, by item. */
  const [answers, setAnswers] = useState<Record<string, string[]>>({})
  /** Each marked answer, by item; an unanswered question has none. */
  const [checked, setChecked] = useState<Record<string, CheckedAnswer>>({})
  /** Stops the clock and the button from both finishing the same test. */
  const finishing = useRef(false)
  const only = sitting?.only
  const sources = useMemo(
    () => (deck.questions ?? []).filter(({ itemId }) => !only || only.has(itemId)),
    [deck.questions, only]
  )
  const questions = useMemo(
    () => sources.map((source) => questionFromSession(source, projectId)),
    [sources, projectId]
  )
  const remaining = useCountdown(
    sitting && stage === "answering" ? sitting.startedAt + TEST_MINUTES * 60_000 : undefined,
    () => void finish()
  )
  const done = Boolean(sitting) && stage === "results"
  const incorrect = done ? questions.filter(({ itemId }) => !checked[itemId]?.correct) : []
  const correct = done ? questions.length - incorrect.length : 0
  const practice = projectHref(projectId, "practice")

  /** Starts a sitting now, from the first question. */
  function start(nextOnly?: ReadonlySet<string>): void {
    ask.dismiss()
    ask.forgetChats()
    finishing.current = false
    setSitting({ id: createSessionId(), startedAt: Date.now(), only: nextOnly })
    setStage("answering")
    setIndex(0)
    setAnswers({})
    setChecked({})
  }

  /** Marks what was answered, then shows the results. Trying again only sends what is left. */
  async function finish(): Promise<void> {
    if (!sitting || finishing.current) return
    finishing.current = true
    setStage("marking")
    try {
      for (const [position, question] of questions.entries()) {
        const answer = answers[question.itemId]
        if (checked[question.itemId] || !isAnswered(question, answer)) continue
        const result = await postSessionAnswer({
          sessionId: sitting.id,
          source: sources[position],
          question,
          answer,
          occurredAt: sitting.startedAt,
        })
        setChecked((previous) => ({ ...previous, [question.itemId]: checkedAnswer(question, result) }))
      }
      setStage("results")
    } catch {
      setStage("failed")
    } finally {
      finishing.current = false
    }
  }

  /** Opens or closes Ask Blitz about the test as a whole. */
  function toggleAsk(trigger: HTMLElement): void {
    ask.toggle(
      roundAskSubject({
        projectId,
        projectTitle: project?.title ?? "",
        page: "Timed test",
        correct,
        total: done ? questions.length : 0,
        incorrect,
      }),
      trigger
    )
  }

  const back = (
    <Button asChild variant="secondary" size="pill">
      <Link href={practice}>Back to Practice</Link>
    </Button>
  )
  const question = questions[index]

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={
        <PageHeader
          back={{ href: practice, label: "Practice" }}
          title="Timed test"
          center={sitting && stage === "answering" ? <Countdown remaining={remaining} /> : undefined}
          centerInline
          // Help would defeat the test, so it waits for the results.
          actions={done ? <AskBlitzButton open={Boolean(ask.open)} onClick={toggleAsk} /> : undefined}
          progress={
            sitting
              ? questions.map((entry) => ({
                  key: entry.itemId,
                  fill: isAnswered(entry, answers[entry.itemId]) ? 1 : 0,
                  ...(done && !checked[entry.itemId]?.correct ? { tone: "bg-warning" } : {}),
                }))
              : []
          }
        />
      }
    >
      {deck.error ? (
        <StudyMessage alert title="Questions didn't load" detail={deck.error}>
          {back}
          <Button variant="brand" size="pill" onClick={deck.reload}>
            Try again
          </Button>
        </StudyMessage>
      ) : !deck.questions ? (
        <StudyLoading label="Loading questions" />
      ) : !questions.length ? (
        <StudyMessage
          title={deck.hasMore ? "No questions found yet" : "No questions yet"}
          detail={
            deck.hasMore
              ? "None turned up in the first part of this project. The rest can still be searched."
              : "Create questions for a unit in Practice, then come back to be tested on them."
          }
        >
          {back}
          {deck.hasMore ? (
            <Button variant="brand" size="pill" onClick={() => deck.loadMore(false)}>
              Keep looking
            </Button>
          ) : null}
        </StudyMessage>
      ) : !sitting ? (
        <StudyMessage
          title="Timed test"
          detail={`${plural(questions.length, "question")} in ${TEST_MINUTES} minutes. You see your results at the end.`}
        >
          {deck.short ? (
            <Button variant="secondary" size="pill" onClick={() => deck.loadMore(true)}>
              Find more questions
            </Button>
          ) : null}
          <Button variant="brand" size="pill" onClick={() => start()}>
            Start test
          </Button>
        </StudyMessage>
      ) : stage === "marking" ? (
        <StudyLoading label="Marking your test" />
      ) : stage === "failed" ? (
        <StudyMessage
          alert
          title="Your test couldn't be marked"
          detail="Your answers are still here. Check your connection, then try again."
        >
          <Button variant="brand" size="pill" onClick={() => void finish()}>
            Try again
          </Button>
        </StudyMessage>
      ) : stage === "answering" && question ? (
        <TestQuestion
          key={`${sitting.id}:${question.itemId}`}
          question={question}
          position={`${index + 1} of ${questions.length}`}
          answer={
            answers[question.itemId] ??
            (isChoiceQuiz(question.type) ? [] : initialStructuredAnswer(question))
          }
          onAnswer={(answer) => setAnswers((previous) => ({ ...previous, [question.itemId]: answer }))}
          onBack={index > 0 ? () => setIndex(index - 1) : undefined}
          onNext={index + 1 < questions.length ? () => setIndex(index + 1) : undefined}
          onFinish={() => void finish()}
        />
      ) : (
        <StudyResults
          correct={correct}
          total={questions.length}
          incorrect={incorrect}
          since={sitting.startedAt}
          projectId={projectId}
          actions={
            <>
              <StudyButton variant={incorrect.length ? "secondary" : "brand"} onClick={() => start()}>
                Restart
              </StudyButton>
              {incorrect.length ? (
                <StudyButton
                  variant="brand"
                  onClick={() => start(new Set(incorrect.map(({ itemId }) => itemId)))}
                >
                  Retry incorrect
                </StudyButton>
              ) : null}
            </>
          }
        >
          <section aria-labelledby="test-questions" className="mt-10 md:mt-13">
            <h2 id="test-questions" className="font-heading text-xl font-semibold tracking-[-0.015em] md:text-[22px]">
              Questions
            </h2>
            <ol className="mt-2.5 divide-y divide-border border-y border-border">
              {questions.map((entry, position) => {
                const result = checked[entry.itemId]
                const answer = answers[entry.itemId] ?? []
                return (
                  <QuestionResult
                    key={entry.itemId}
                    number={position + 1}
                    topic={entry.concept}
                    mark={!result ? "Not answered" : result.correct ? "Correct" : "Incorrect"}
                    tone={!result ? "neutral" : result.correct ? "good" : "bad"}
                    onAsk={(trigger) =>
                      ask.ask(
                        questionAskSubject(
                          entry,
                          result
                            ? answeredQuestionPrompt(result.answerKey, answer, result.correct)
                            : UNANSWERED_PROMPT
                        ),
                        trigger
                      )
                    }
                  >
                    {result ? (
                      <PastQuestion question={entry} answer={answer} checked={result} />
                    ) : (
                      <UnansweredQuestion question={entry} />
                    )}
                  </QuestionResult>
                )
              })}
            </ol>
          </section>
        </StudyResults>
      )}
    </AskBlitzLayout>
  )
}

/**
 * One question of a test in progress. Answers can be changed until the end, so
 * nothing is marked and Next always works, answered or not.
 * @param onBack Left out on the first question.
 * @param onNext Left out on the last question, which offers Finish test instead.
 */
function TestQuestion({
  question,
  position,
  answer,
  onAnswer,
  onBack,
  onNext,
  onFinish,
}: {
  question: StudyQuestion
  position: string
  answer: string[]
  onAnswer: (answer: string[]) => void
  onBack?: () => void
  onNext?: () => void
  onFinish: () => void
}) {
  const scopeRef = useRef<HTMLDivElement>(null)
  useQuizShortcuts(scopeRef, { answerable: true, lettered: question.type !== "true-false" })

  /** Picks an option, or adds and removes it where several can be right. */
  function pick(optionId: string): void {
    onAnswer(
      question.type === "multiple-answer"
        ? question.options
            .map(({ id }) => id)
            .filter((id) => (id === optionId ? !answer.includes(id) : answer.includes(id)))
        : [optionId]
    )
  }

  return (
    <StudyScreen
      label={`Question ${position}`}
      scopeRef={scopeRef}
      actions={
        <>
          {onBack ? (
            <StudyButton variant="secondary" onClick={onBack}>
              Back
            </StudyButton>
          ) : null}
          <StudyButton
            variant="brand"
            // Enter presses this, but only moves on: it never ends the test.
            {...(onNext ? { "data-quiz-check": "" } : {})}
            onClick={onNext ?? onFinish}
          >
            {onNext ? "Next" : "Finish test"}
          </StudyButton>
        </>
      }
    >
      <QuestionView
        question={question}
        position={position}
        answer={answer}
        onPick={pick}
        onChange={onAnswer}
      />
    </StudyScreen>
  )
}

/** A question left blank, with its answer when it can be shown without its options. */
function UnansweredQuestion({ question }: { question: StudyQuestion }) {
  const reveal = useQuery(api.learning.revealAnswer, {
    projectId: question.projectId as Id<"projects">,
    itemId: question.itemId as Id<"learningItems">,
  })
  return (
    <>
      <PastQuestionText question={question} />
      {reveal ? (
        <div className="mt-3 rounded-2xl bg-success/18 px-4 py-3 text-base">
          <p className="mb-0.5 text-[15px] text-success">Correct answer</p>
          {plainMarkdownRenderer(reveal.answer, { inline: true })}
        </div>
      ) : null}
      {reveal?.body ? <div className="mt-4 text-base">{plainMarkdownRenderer(reveal.body)}</div> : null}
    </>
  )
}

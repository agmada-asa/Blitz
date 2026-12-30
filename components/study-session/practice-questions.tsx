"use client"

/**
 * A project's questions in the order they were written, each checked as it is
 * answered, on the same screen as a drill. The end offers the incorrect ones
 * again, and the next set when the project has more.
 */

import { useQuery } from "convex/react"
import Link from "next/link"
import { useMemo, useState } from "react"

import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { AskBlitzLayout } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { createSessionId, postSessionAnswer, useSessionDeck } from "@/components/study-session/use-session-deck"
import { QuestionStep } from "@/components/study/question-step"
import { lessonHref, StudyResults } from "@/components/study/study-results"
import { StudyButton, StudyLoading, StudyMessage } from "@/components/study/study-screen"
import { roundAskSubject, useQuestionAsk } from "@/components/study/use-question-ask"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { checkedAnswer, questionFromSession } from "@/lib/study-question"

/** One pass over some of the deck. */
type Pass = {
  /** Part of each answer's attempt, so another pass counts as new answers. */
  id: string
  startedAt: number
  /** Limits it to these questions; every question when left out. */
  only?: ReadonlySet<string>
}

/** Starts a pass now. */
function newPass(only?: ReadonlySet<string>): Pass {
  return { id: createSessionId(), startedAt: Date.now(), only }
}

/** Renders the practice questions page. */
export function PracticeQuestions({ projectId, topicId }: { projectId: string; topicId?: string }) {
  const project = useQuery(api.projects.getProject, { projectId: projectId as Id<"projects"> })
  const deck = useSessionDeck(projectId, topicId)
  const [pass, setPass] = useState<Pass>(() => newPass())
  const [index, setIndex] = useState(0)
  /** Whether each answered question was right, by item. */
  const [results, setResults] = useState<Record<string, boolean>>({})
  const sources = useMemo(
    () => (deck.questions ?? []).filter(({ itemId }) => !pass.only || pass.only.has(itemId)),
    [deck.questions, pass.only]
  )
  const questions = useMemo(
    () => sources.map((source) => questionFromSession(source, projectId)),
    [sources, projectId]
  )
  const question = questions[index]
  const finished = questions.length > 0 && index >= questions.length
  const incorrect = questions.filter(({ itemId }) => results[itemId] === false)
  const correct = Object.values(results).filter(Boolean).length
  const { ask, noteDraft, askQuestion, toggle } = useQuestionAsk(
    question,
    roundAskSubject({
      projectId,
      projectTitle: project?.title ?? "",
      page: "Questions",
      correct,
      total: finished ? questions.length : 0,
      incorrect,
    })
  )
  const practice = projectHref(projectId, "practice")

  /** Starts another pass from the first question. */
  function start(next: Pass): void {
    ask.dismiss()
    setPass(next)
    setIndex(0)
    setResults({})
  }

  /** Moves to the next question, answered or skipped. */
  function next(): void {
    ask.dismiss()
    setIndex((value) => value + 1)
  }

  const back = (
    <Button asChild variant="secondary" size="pill">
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
          title="Questions"
          actions={<AskBlitzButton open={Boolean(ask.open)} onClick={toggle} />}
          progress={questions.map(({ itemId }, position) => ({
            key: itemId,
            fill: itemId in results ? 1 : 0,
            // A skipped question stays pale, so the line shows what was left out.
            there: 1,
            ...(results[itemId] === false && position <= index ? { tone: "bg-warning" } : {}),
          }))}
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
        deck.hasMore ? (
          <StudyMessage
            title="No questions found yet"
            detail="None turned up in the first part of this project. The rest can still be searched."
          >
            {back}
            <Button variant="brand" size="pill" onClick={() => deck.loadMore(false)}>
              Keep looking
            </Button>
          </StudyMessage>
        ) : (
          <StudyMessage
            title="No questions yet"
            detail="Create questions for a unit in Practice, then come back to answer them."
          >
            {back}
          </StudyMessage>
        )
      ) : question ? (
        <QuestionStep
          key={`${pass.id}:${question.itemId}`}
          question={question}
          position={`${index + 1} of ${questions.length}`}
          check={async (answer, confidence) => {
            const result = await postSessionAnswer({
              sessionId: pass.id,
              source: sources[index],
              question,
              answer,
              occurredAt: pass.startedAt,
              confidence,
            })
            setResults((previous) => ({ ...previous, [question.itemId]: result.isCorrect }))
            return checkedAnswer(question, result)
          }}
          onNext={next}
          nextLabel={index + 1 < questions.length ? "Next" : "Finish"}
          onSkip={next}
          onAsk={askQuestion}
          onDraft={noteDraft}
          lessonHref={lessonHref(question)}
        />
      ) : (
        <StudyResults
          correct={correct}
          total={questions.length}
          incorrect={incorrect}
          since={pass.startedAt}
          projectId={projectId}
          actions={
            <>
              {deck.hasMore ? (
                <StudyButton
                  variant={incorrect.length ? "secondary" : "brand"}
                  onClick={() => {
                    start(newPass())
                    deck.loadMore(false)
                  }}
                >
                  More questions
                </StudyButton>
              ) : (
                <StudyButton variant={incorrect.length ? "secondary" : "brand"} onClick={() => start(newPass())}>
                  Restart
                </StudyButton>
              )}
              {incorrect.length ? (
                <StudyButton
                  variant="brand"
                  onClick={() => start(newPass(new Set(incorrect.map(({ itemId }) => itemId))))}
                >
                  Retry incorrect
                </StudyButton>
              ) : null}
            </>
          }
        />
      )}
    </AskBlitzLayout>
  )
}

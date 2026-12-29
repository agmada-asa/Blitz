"use client"

/**
 * What a drill shows under its header: the question, the results, or a message
 * when there is nothing to ask. The Drill page and a unit's Practice tab both use
 * it, each inside its own header.
 */

import type { ReactNode } from "react"

import type { Drill } from "@/components/practice/use-drill"
import { QuestionStep } from "@/components/study/question-step"
import { lessonHref, StudyResults } from "@/components/study/study-results"
import { StudyButton, StudyLoading, StudyMessage } from "@/components/study/study-screen"
import { Button } from "@/components/ui/button"
import type { AskBlitz } from "@/components/projects/ask-blitz-pane"

/**
 * Renders a drill's current state.
 * @param ask The page's pane, closed as the learner moves on.
 * @param onAsk Opens Ask Blitz about the question on screen.
 * @param oneUnit Leaves out unit names, when the page's title is already the unit.
 * @param empty Shown when no question matched.
 */
export function DrillQuestions({
  drill,
  projectId,
  ask,
  onAsk,
  onDraft,
  oneUnit = false,
  empty,
}: {
  drill: Drill
  projectId: string
  ask: AskBlitz
  onAsk: (trigger: HTMLElement) => void
  onDraft: (prompt: string) => void
  oneUnit?: boolean
  empty: ReactNode
}) {
  if (drill.failed)
    return (
      <StudyMessage alert title="Questions didn't load" detail="Check that Blitz is still running, then try again.">
        <Button variant="brand" size="pill" onClick={drill.restart}>
          Try again
        </Button>
      </StudyMessage>
    )
  if (!drill.questions) return <StudyLoading label="Loading questions" />
  if (!drill.questions.length) return empty

  if (drill.finished)
    return (
      <StudyResults
        correct={drill.correctCount}
        total={drill.questions.length}
        incorrect={oneUnit ? drill.incorrect.map((question) => ({ ...question, unitTitle: "" })) : drill.incorrect}
        since={drill.startedAt}
        projectId={projectId}
        actions={
          <>
            <StudyButton
              variant={drill.incorrect.length ? "secondary" : "brand"}
              onClick={() => {
                ask.dismiss()
                ask.forgetChats()
                drill.restart()
              }}
            >
              Restart
            </StudyButton>
            {drill.incorrect.length ? (
              <StudyButton
                variant="brand"
                onClick={() => {
                  ask.dismiss()
                  drill.retryIncorrect()
                }}
              >
                Retry incorrect
              </StudyButton>
            ) : null}
          </>
        }
      />
    )

  const question = drill.current
  if (!question) return null
  return (
    <QuestionStep
      // The round's start tells a retried question from its first asking.
      key={`${drill.startedAt}:${question.itemId}`}
      question={question}
      position={`${drill.index + 1} of ${drill.questions.length}`}
      {...(oneUnit ? { source: "" } : {})}
      check={drill.check}
      onNext={() => {
        ask.dismiss()
        drill.next()
      }}
      nextLabel={drill.index + 1 < drill.questions.length ? "Next" : "Finish"}
      onAsk={onAsk}
      onDraft={onDraft}
      lessonHref={lessonHref(question)}
    />
  )
}

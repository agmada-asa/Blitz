"use client"

/**
 * A unit's Practice tab: a drill over the unit's own questions, on the same
 * question screen as the project's practice quiz. The round starts when the tab
 * is first opened and keeps its place while the learner visits the lesson or
 * the cards. The code and the address call it `test`.
 */

import Link from "next/link"

import type { RenderUnitHeader, UnitContext } from "@/components/learn/unit-header"
import { DrillQuestions } from "@/components/practice/drill-questions"
import { useDrill } from "@/components/practice/use-drill"
import { AskBlitzLayout } from "@/components/projects/ask-blitz-pane"
import { projectHref, unitHref } from "@/components/projects/project-page"
import { StudyMessage } from "@/components/study/study-screen"
import { roundAskSubject, useQuestionAsk } from "@/components/study/use-question-ask"
import { Button } from "@/components/ui/button"
import { useCloseWhenHidden } from "@/hooks/use-close-when-hidden"

/** Renders the practice questions for a unit. */
export function UnitTest({
  unit,
  active,
  header,
}: {
  unit: UnitContext
  /** Whether the tab is showing; an empty tab looks for questions again each time it is opened. */
  active: boolean
  header: RenderUnitHeader
}) {
  const projectId = String(unit.projectId)
  const drill = useDrill({ projectId, unitId: String(unit.id) }, active)
  const { ask, noteDraft, askQuestion, toggle } = useQuestionAsk(
    drill.current,
    roundAskSubject({
      projectId,
      projectTitle: unit.projectTitle,
      page: `${unit.title} practice`,
      correct: drill.correctCount,
      total: drill.finished ? (drill.questions?.length ?? 0) : 0,
      incorrect: drill.incorrect,
    })
  )
  useCloseWhenHidden(active, ask.dismiss)
  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={header({
        progress: drill.segments,
        ask: { open: ask.open !== null, onClick: toggle },
      })}
    >
      <DrillQuestions
        drill={drill}
        projectId={projectId}
        ask={ask}
        onAsk={askQuestion}
        onDraft={noteDraft}
        oneUnit
        empty={
          <StudyMessage
            title="No questions yet"
            detail="Questions are added as you read the lesson. You can also create them in the project's Practice tab."
          >
            <Button asChild variant="secondary" size="pill">
              <Link href={projectHref(projectId, "practice")}>Go to project practice</Link>
            </Button>
            <Button asChild variant="brand" size="pill">
              <Link href={unitHref(projectId, String(unit.id))}>Go to lesson</Link>
            </Button>
          </StudyMessage>
        }
      />
    </AskBlitzLayout>
  )
}

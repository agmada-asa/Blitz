"use client"

/**
 * The practice quiz: questions checked as they are answered, missed and weak
 * material first. Ask Blitz opens a chat about the question in the side pane,
 * so the quiz keeps its place and the unit's lesson is left alone. The end
 * lists the topics answered incorrectly and offers just those again.
 */

import { useQuery } from "convex/react"
import Link from "next/link"

import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { DrillQuestions } from "@/components/practice/drill-questions"
import { strengthStyle } from "@/components/practice/strength-style"
import { useDrill, type DrillScope } from "@/components/practice/use-drill"
import { RunNote } from "@/components/progress/run-note"
import { AskBlitzLayout } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { StudyMessage } from "@/components/study/study-screen"
import { roundAskSubject, useQuestionAsk } from "@/components/study/use-question-ask"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useArrival } from "@/hooks/use-arrival"

/** The part of the address that names the question a search result is. */
const ARRIVES_AT = ["question"] as const

/** Says why a quiz has nothing to ask, and what to do about it. */
function emptyMessage({ strengths, conceptIds }: DrillScope): { title: string; detail: string } {
  if (conceptIds?.length)
    return {
      title: "No questions on these topics yet",
      detail: "Create questions for the unit in Practice, then come back.",
    }
  if (strengths?.length) {
    // Topics move as they're answered, so doing the same quiz again can find none left.
    const names = strengths.map((strength) => strengthStyle[strength].label).join(" or ")
    return {
      title: "No questions left here",
      detail: `There's nothing to ask in ${names} right now. Choose other topics in Practice.`,
    }
  }
  return { title: "No questions yet", detail: "Create questions for a unit in Practice, then come back." }
}

/**
 * Renders a practice quiz for a project, optionally limited to one unit, to
 * topics of some strengths, or with `conceptIds` to questions on those concepts.
 * `?question=<id>` in the address, from search, goes first and starts it afresh.
 */
export function DrillSession(scope: Omit<DrillScope, "firstItemId">) {
  const arrival = useArrival(ARRIVES_AT)
  return <Drill key={arrival.count} {...scope} firstItemId={arrival.place.question} />
}

/** Runs one practice quiz from its first question to its end. */
function Drill(scope: DrillScope) {
  const { projectId } = scope
  const project = useQuery(api.projects.getProject, { projectId: projectId as Id<"projects"> })
  const drill = useDrill(scope)
  const { ask, noteDraft, askQuestion, toggle } = useQuestionAsk(
    drill.current,
    roundAskSubject({
      projectId,
      projectTitle: project?.title ?? "",
      page: "Practice quiz",
      correct: drill.correctCount,
      total: drill.finished ? (drill.questions?.length ?? 0) : 0,
      incorrect: drill.incorrect,
    })
  )
  const practice = projectHref(projectId, "practice")

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={
        <PageHeader
          back={{ href: practice, label: "Practice" }}
          title="Practice quiz"
          meta={drill.current ? <RunNote run={drill.run} /> : null}
          actions={<AskBlitzButton open={Boolean(ask.open)} onClick={toggle} />}
          progress={drill.segments}
        />
      }
    >
      <DrillQuestions
        drill={drill}
        projectId={projectId}
        ask={ask}
        onAsk={askQuestion}
        onDraft={noteDraft}
        empty={
          <StudyMessage {...emptyMessage(scope)}>
            <Button asChild variant="brand" size="pill">
              <Link href={practice}>Back to Practice</Link>
            </Button>
          </StudyMessage>
        }
      />
    </AskBlitzLayout>
  )
}

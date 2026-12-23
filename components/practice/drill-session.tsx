"use client"

/**
 * The Drill page: up to ten questions checked as they are answered, missed and
 * weak material first. Ask Blitz opens a chat about the question in the side
 * pane, so the drill keeps its place and the unit's lesson is left alone. The
 * end lists the topics answered incorrectly and offers just those again.
 */

import { useQuery } from "convex/react"
import Link from "next/link"

import { AskBlitzButton, PageHeader } from "@/components/page-header"
import { DrillQuestions } from "@/components/practice/drill-questions"
import { useDrill, type DrillScope } from "@/components/practice/use-drill"
import { RunNote } from "@/components/progress/run-note"
import { AskBlitzLayout } from "@/components/projects/ask-blitz-pane"
import { projectHref } from "@/components/projects/project-page"
import { StudyMessage } from "@/components/study/study-screen"
import { roundAskSubject, useQuestionAsk } from "@/components/study/use-question-ask"
import { Button } from "@/components/ui/button"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"

/** Says why a drill has nothing to ask, and what to do about it. */
function emptyMessage({ focus, conceptIds }: DrillScope): { title: string; detail: string } {
  if (focus === "weak")
    return {
      title: "No weak topics to drill",
      detail: "Nothing you've practised is slipping right now. Start a drill from Practice to cover everything.",
    }
  if (conceptIds?.length)
    return {
      title: "No questions on these topics yet",
      detail: "Create questions for the unit in Practice, then come back to drill them.",
    }
  return { title: "No questions yet", detail: "Create questions for a unit in Practice, then come back to drill them." }
}

/**
 * Renders a drill for a project, optionally limited to one unit, with
 * `focus: "weak"` to questions on weak topics, or with `conceptIds` to
 * questions on those concepts.
 */
export function DrillSession(scope: DrillScope) {
  const { projectId } = scope
  const project = useQuery(api.projects.getProject, { projectId: projectId as Id<"projects"> })
  const drill = useDrill(scope)
  const { ask, noteDraft, askQuestion, toggle } = useQuestionAsk(
    drill.current,
    roundAskSubject({
      projectId,
      projectTitle: project?.title ?? "",
      page: "Drill",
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
          title="Drill"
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

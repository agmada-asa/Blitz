"use client"

/** A unit's Listen tab: its podcasts and audiobooks, and making new ones. */

import { unitAskSubject } from "@/components/learn/card-deck"
import type { RenderUnitHeader, UnitContext } from "@/components/learn/unit-header"
import { PageContainer } from "@/components/page-container"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { Recordings } from "@/components/projects/project-audio"
import { useCloseWhenHidden } from "@/hooks/use-close-when-hidden"

/** Renders the unit's recordings under its header. */
export function UnitListen({
  unit,
  active,
  header,
}: {
  unit: UnitContext
  /** Whether the tab is showing. */
  active: boolean
  header: RenderUnitHeader
}) {
  const ask = useAskBlitz()
  useCloseWhenHidden(active, ask.dismiss)
  return (
    <AskBlitzLayout
      ask={ask}
      header={header({
        progress: [],
        ask: {
          open: ask.open !== null,
          onClick: (trigger) => ask.toggle(unitAskSubject(unit, "Listen"), trigger),
        },
      })}
    >
      <PageContainer>
        <h1 className="sr-only">{unit.title}: Listen</h1>
        <Recordings projectId={String(unit.projectId)} unitId={String(unit.id)} />
      </PageContainer>
    </AskBlitzLayout>
  )
}

/** How each thing an import adds is taken out again. `undo.ts` decides when. */
import { rm } from "node:fs/promises"
import type { ConvexHttpClient } from "convex/browser"

import { api } from "@/convex/_generated/api"
import { labFolderPath } from "../labs/app-folders"
import { deleteProjectAudio } from "../project-audio"
import { getProjectDirectory, removeProjectFile } from "../project-files"
import type { UndoStep } from "./undo"

/** Takes one thing back. Does nothing when it has already gone. */
export async function takeBack(client: ConvexHttpClient, step: UndoStep): Promise<void> {
  switch (step.kind) {
    case "project":
      await client.mutation(api.projects.deleteProject, { projectId: step.projectId })
      return rm(getProjectDirectory(step.projectId), { recursive: true, force: true })
    case "unit":
      return void (await client.mutation(api.sharing.undoUnit, { unitId: step.unitId }))
    case "joined":
      return void (await client.mutation(api.sharing.leaveUnits, { sourceId: step.sourceId, unitIds: step.unitIds }))
    case "source": {
      const { projectId, sourceId } = step
      const { relativeKey } = await client.mutation(api.sharing.undoSource, { projectId, sourceId })
      return relativeKey ? removeProjectFile(projectId, relativeKey) : undefined
    }
    case "original":
      return removeProjectFile(step.projectId, step.key)
    case "paper":
      return void (await client.mutation(api.sharing.undoPaper, { paperId: step.paperId }))
    case "lab-folder":
      return rm(await labFolderPath(step.projectId, step.folder), { recursive: true, force: true })
    case "lab":
      return void (await client.mutation(api.labs.remove, { labId: step.labId }))
    case "recording":
      return void (await deleteProjectAudio(step.projectId, step.audioId))
  }
}

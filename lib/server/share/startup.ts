/** What sharing does as Blitz starts: finishes taking out an interrupted import, then keeps old files off the disk. */
import { api } from "@/convex/_generated/api"
import { serverConvexClient } from "../convex"
import { importsFolder, sweepShareFolders } from "./folders"
import { takeBack } from "./take-back"
import { recoverShares } from "./undo"

/** Runs once per start. An interrupted import goes first, since sweeping would delete the notes of an old one. */
export async function tidyShares(): Promise<void> {
  try {
    const client = serverConvexClient()
    await recoverShares((step) => takeBack(client, step), importsFolder(), {
      ready: () => client.query(api.projects.listProjects, {}),
    })
  } finally {
    sweepShareFolders()
  }
}

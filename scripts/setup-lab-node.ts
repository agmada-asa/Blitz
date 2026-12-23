/**
 * Gives labs a Node.js with npm, for an agent on a computer that has none.
 *
 * Blitz does this itself before it starts a lab from the Labs page. A lab asked
 * for in a chat is made part way through a conversation, so there the lab guide
 * has the agent run this first (`lib/server/labs/app-guide.ts`). It prints what
 * to put on `PATH`, and does nothing when labs already have what they need.
 *
 * Usage: node --experimental-strip-types scripts/setup-lab-node.ts
 */
import { delimiter } from "node:path"

import { ensureLabNode, LabNodeError, withLabNode } from "../lib/server/labs/app-node.ts"

try {
  await ensureLabNode()
  const path = withLabNode(process.env).PATH
  const programs = path === process.env.PATH ? undefined : path?.split(delimiter)[0]
  console.log(
    programs
      ? `Node.js and npm are ready in ${programs}\nRun this in each shell before using them:\nexport PATH='${programs.replaceAll("'", `'\\''`)}':"$PATH"`
      : "Node.js and npm are already on PATH."
  )
} catch (error) {
  console.error(error instanceof LabNodeError ? error.message : error)
  process.exitCode = 1
}

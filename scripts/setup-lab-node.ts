/**
 * Points an agent's shell at the Node.js Blitz runs labs on, downloading it first if need be.
 *
 * The lab guide has the agent run this only where labs use Blitz's own copy
 * (`lib/server/labs/app-guide.ts`). It doesn't look for another npm: the
 * agent's shell can have one that Blitz doesn't, such as nvm's, and packages
 * built with a different version may not load when Blitz opens the lab.
 *
 * Usage: node --experimental-strip-types scripts/setup-lab-node.ts
 */
import { LabNodeError, setUpLabNode } from "../lib/server/labs/app-node.ts"

try {
  const programs = await setUpLabNode()
  console.log(
    `Node.js and npm are ready in ${programs}\nRun this in each shell before using them:\nexport PATH='${programs.replaceAll("'", `'\\''`)}':"$PATH"`
  )
} catch (error) {
  console.error(error instanceof LabNodeError ? error.message : error)
  process.exitCode = 1
}

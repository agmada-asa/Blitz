/**
 * Finds the main checkout a worktree belongs to, whose `.convex` holds the
 * learner's database. Kept apart from `install-home.mjs`, which needs installed
 * packages, so the test host can use it in a worktree that has none yet.
 */

import { execFileSync } from "node:child_process"
import { dirname, resolve } from "node:path"

/**
 * Returns the main checkout of the repository `checkout` belongs to, even
 * when `checkout` is a linked worktree. Its `.env.local` and `.convex` hold
 * the database every release uses.
 * @param {string} checkout Any working tree of the repository.
 */
export function mainCheckout(checkout) {
  const common = execFileSync("git", ["rev-parse", "--git-common-dir"], {
    cwd: checkout,
    encoding: "utf8",
  }).trim()
  return dirname(resolve(checkout, common))
}

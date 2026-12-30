/**
 * Checks that a version can be published from a checkout. Its tag decides what
 * every Blitz installed from GitHub updates to (`fetchTarget` in
 * `electron/release-manager.mjs`), so it must name exactly the code that was
 * packaged, on `main`. The version's What's new tour ships inside it, so that
 * must be written too. `scripts/package-mac.mjs --publish` runs both checks first.
 */

import { execFileSync } from "node:child_process"
import { RELEASE_TOURS } from "../lib/whats-new.ts"

/**
 * Makes sure a version has its entry in the What's new tour, which can't be added once it is out.
 * @param {string} version The version, such as `1.6.0`.
 * @param {readonly import("../lib/whats-new.ts").ReleaseTour[]} [tours] Every version's tour.
 * @throws When there is no entry. One without steps is fine, for a version of fixes.
 */
export function requireTour(version, tours = RELEASE_TOURS) {
  if (!tours.some((tour) => tour.version === version))
    throw new Error(`lib/whats-new.ts has nothing for ${version}. Add its new features, or an entry with no steps if it only fixes things, and merge that first.`)
}

/**
 * Makes sure the checkout's commit can be tagged as a version.
 * @param {string} checkout The checkout being packaged.
 * @param {string} tag The version's tag, such as `v0.3.0`.
 * @returns {string} The commit to tag.
 * @throws When there are uncommitted changes, the commit isn't on `origin`'s
 *   `main`, or the tag already names another commit.
 */
export function publishableCommit(checkout, tag) {
  /** Runs Git in the checkout and returns its output. */
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync("git", args, { cwd: checkout, encoding: "utf8" }).trim()
  if (git("status", "--porcelain"))
    throw new Error("This checkout has uncommitted changes, which the published version would include but its tag wouldn't. Commit or remove them first.")
  const commit = git("rev-parse", "HEAD")
  git("fetch", "--quiet", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main")
  if (git("merge-base", commit, "refs/remotes/origin/main") !== commit)
    throw new Error(`${commit.slice(0, 7)} isn't on main on GitHub, so Blitz installed from GitHub would never get this version. Merge it first.`)
  // An annotated tag is listed twice; the `^{}` line, which comes second, has its commit.
  const tagged = git("ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`)
    .split("\n")
    .at(-1)
    ?.split("\t")[0]
  if (tagged && tagged !== commit)
    throw new Error(`${tag} already names ${tagged.slice(0, 7)}, not ${commit.slice(0, 7)}. Check out that commit, or use a higher --version.`)
  return commit
}

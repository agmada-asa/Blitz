/**
 * Checks that a version can be published from a checkout. Its tag decides what
 * every Blitz installed from GitHub updates to (`fetchTarget` in
 * `electron/release-manager.mjs`), so it must name exactly the code that was
 * packaged, on `main`. `scripts/package-mac.mjs --publish` runs this first.
 */

import { execFileSync } from "node:child_process"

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

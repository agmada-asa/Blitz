/** Verifies which file changes Blitz may accept on the learner's behalf. */
import type { ApprovalRequest } from "agent-engines"
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { after, before } from "node:test"

import { editedPaths, editsStayInFolder } from "../lib/server/agent-edits.ts"

let root: string
let folder: string

before(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-edits-"))
  folder = join(root, "project")
  await mkdir(join(folder, "Sources"), { recursive: true })
  await mkdir(join(root, "outside"))
  await writeFile(join(root, "outside", "a.md"), "a")
  await symlink(join(root, "outside"), join(folder, "link"))
  await symlink(join(folder, "Sources"), join(folder, "originals"))
  // Links to files that aren't there yet, which writing through them would make.
  await symlink("../outside/new.md", join(folder, "dangling.md"))
  await symlink("Sources/new.md", join(folder, "dangling-original.md"))
  await symlink("loop.md", join(folder, "loop.md"))
  await symlink("later.md", join(folder, "dangling-inside.md"))
})

after(() => rm(root, { recursive: true, force: true }))

/** A request to change files, as one of the runtimes describes it. */
function change(fields: Record<string, unknown>): ApprovalRequest {
  return { kind: "approval", id: "1", action: "file-change", title: "Edit", raw: {}, ...fields } as unknown as ApprovalRequest
}

/** Whether a Claude Code edit of one path would be accepted. */
const accepted = (path: string) => editsStayInFolder(change({ input: { file_path: path } }), folder)

test("finds the paths each runtime names", () => {
  assert.deepEqual(editedPaths(change({ changes: [{ path: "a", kind: "update", movedTo: "b" }] })), ["a", "b"])
  assert.deepEqual(editedPaths(change({ input: { notebook_path: "a.ipynb" } })), ["a.ipynb"])
  assert.deepEqual(
    editedPaths(
      change({ raw: { toolCall: { locations: [{ path: "a" }], content: [{ type: "diff", path: "b" }, { type: "content" }] } } })
    ),
    ["a", "b"]
  )
  assert.deepEqual(editedPaths(change({ input: "a", raw: null })), [])
})

test("accepts changes inside the folder, including new files and folders", async () => {
  for (const path of ["notes.md", "new/deep/notes.md", join(folder, "notes.md"), "Sources.md", "week/Sources/a.md", "week/Labs/a.md", "dangling-inside.md"])
    assert.equal(await accepted(path), true, path)
})

test("leaves everything else to the learner", async () => {
  for (const path of [
    "../outside/a.md",
    "/etc/hosts",
    join(root, "project-2", "a.md"),
    "link/a.md",
    "link/new.md",
    folder,
    "Sources/slides.pdf",
    "sources/slides.pdf",
    "week/../Sources/slides.pdf",
    "originals/slides.pdf",
    ".blitz/state.json",
    ".BLITZ/state.json",
    "dangling.md",
    "dangling-original.md",
    "loop.md",
    // Read differently by different runtimes.
    "~/.zshrc",
    "~root/a.md",
    "file:///etc/hosts",
    " Sources/slides.pdf",
    " /etc/hosts",
    "link/../a.md",
    // Run by something else later: Git, the agents, and Blitz's labs.
    ".git/hooks/pre-commit",
    ".claude/settings.json",
    ".codex/config.toml",
    "week/.envrc",
    "Labs/heap/index.html",
    "labs/heap/index.html",
  ])
    assert.equal(await accepted(path), false, path)
  // A change that names no file can't be checked.
  assert.equal(await editsStayInFolder(change({ input: { patch: "…" } }), folder), false)
  // One path outside spoils the rest.
  const mixed = change({ changes: [{ path: "a.md", kind: "add" }, { path: "/tmp/b.md", kind: "add" }] })
  assert.equal(await editsStayInFolder(mixed, folder), false)
})

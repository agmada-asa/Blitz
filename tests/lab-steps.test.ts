/** Covers the steps shown in a lab's tile while an agent makes it. */
import assert from "node:assert/strict"
import test from "node:test"

import { labTrail, LAB_TRAIL_STEPS } from "../lib/labs/steps.ts"
import type { ProviderActivityEvent } from "../lib/provider-activity.ts"

const LABS = "/Users/sam/Blitz/Projects/project-1/Labs"
const LAB = `${LABS}/build-a-test-material-look`

/** Makes one finished tool. */
function tool(title: string, detail?: string, status: ProviderActivityEvent["status"] = "completed"): ProviderActivityEvent {
  return { id: `${title} ${detail}`, type: "tool", title, status, ...(detail ? { detail } : {}) }
}

/** Returns what one tool is shown as, or nothing when it isn't. */
function shown(title: string, detail?: string): string | undefined {
  return labTrail([tool(title, detail)])[0]?.text
}

test("a command is shown as what it is for", () => {
  const commands: [string, string][] = [
    [`cd "${LABS}" && cat AGENTS.md; ls -la .`, "Reading how labs work"],
    ["cat Labs/AGENTS.md; ls -a Labs 2>/dev/null", "Reading how labs work"],
    [`cd "${LABS}" && cat look/theme.css; grep -rniE "byte|bit" material | head`, "Reading your notes"],
    ["cat Labs/look/theme.css; cat Labs/*/lab.json", "Matching Blitz’s look"],
    [`mkdir -p "${LAB}"`, "Setting up the folder"],
    [`cd "${LAB}" && npm install && npm run build`, "Building the app"],
    [`cd "${LAB}" && npm install express`, "Installing what it needs"],
    [`cd "${LAB}" && node --test`, "Running the tests"],
    [`'/usr/bin/node' --experimental-strip-types '/Applications/Blitz/scripts/check-lab.ts' "${LAB}"`, "Trying it in a browser"],
    ["curl -s http://127.0.0.1:4100/", "Trying it out"],
    [`cd "${LAB}" && ls`, "Looking through the files"],
    ["node -e 'console.log([1].map(n => n.toFixed(2)), 3 > a.length)'", "Running a command"],
    ["cat > calc.js <<'EOF'\nimport './cover.svg'\nnpm test\nEOF", "Writing calc.js"],
    ["cat > index.html <<EOF\n<p>cut off before its en", "Writing the page"],
  ]
  for (const [command, expected] of commands) assert.equal(shown("Run command", command), expected, command)
})

test("a file is shown as what it is in the lab, and a second go as a change", () => {
  assert.equal(shown("Edit file", `${LAB}/cover.svg`), "Drawing the cover")
  assert.equal(shown("Edit file", `${LAB}/calc.test.js`), "Writing the tests")
  assert.equal(shown("Edit file", `${LAB}/lab.json`), "Writing the title")
  assert.equal(shown("Edit file", `${LAB}/${"a".repeat(60)}.js`)?.length, "Writing ".length + 28)
  assert.equal(shown("Read file", `${LAB}/.check/phone.png`), "Looking at it on a phone")
  assert.equal(shown("Read file", `${LABS}/material/week-1.md`), "Reading your notes")
  assert.deepEqual(
    labTrail([
      tool("Edit file", `${LAB}/index.html`),
      tool("Edit file", `${LAB}/calc.js`),
      tool("Edit file", `${LAB}/index.html, ${LAB}/calc.js`),
    ]).map((step) => step.text),
    ["Writing the page", "Writing calc.js", "Changing the page"]
  )
})

test("a tool that can't be put plainly is left out", () => {
  assert.equal(shown("Edit file"), undefined)
  assert.equal(shown("Spawn agent", "/private/path"), undefined)
  assert.equal(shown("Search web", "bandwidth"), "Searching the web")
})

test("the trail keeps the newest steps, joins repeats and doesn't tick a failure", () => {
  const steps = labTrail([
    tool("Search web"),
    ...["a.js", "b.js", "c.js"].map((name) => tool("Edit file", name)),
    tool("Run command", "npm test", "failed"),
    { ...tool("Run command", "node --test", "running"), id: "again" },
  ])
  assert.equal(steps.length, LAB_TRAIL_STEPS)
  assert.deepEqual(steps.at(-1), { id: "Run command npm test", text: "Running the tests", done: false })
  assert.equal(steps[0].text, "Writing a.js")
  assert.equal(labTrail([tool("Run command", "npm test", "failed")])[0].done, false)
  assert.deepEqual(labTrail([]), [])
})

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
    [`cat > "${LAB}/my page.html" <<EOF\n<p>`, "Writing the page"],
    // A log isn't the lab's own work, and what a command does says more than where its output goes.
    ["npm test > /tmp/test.log 2>&1", "Running the tests"],
    ["npm run build > build.json", "Building the app"],
    ["node server.js > /tmp/server.js 2>&1 &", "Running a command"],
    ["node server.js > server.log & curl -s localhost:4100", "Trying it out"],
    // A `>` in quotes writes nothing.
    [`sqlite3 lab.db "select name from people where age > secret.name"`, "Running a command"],
    [`node -e "if (a > private.key) console.log('<b>hi</b> > notes.md')"`, "Running a command"],
    [`echo '<p>one</p> > two.html' > three.html`, "Writing the page"],
    ["node -e 'cut off > before.its", "Running a command"],
    ["sqlite3 lab.db \"select name \\\nfrom marks where score > avg.score ;\"", "Running a command"],
    // Naming a tool isn't running it.
    ["cat > vitest.config.js <<'EOF'\nexport default {}\nEOF", "Writing the setup"],
    [`echo '{"scripts":{"test":"vitest","build":"vite build"}}' > package.json`, "Writing the setup"],
    [`grep -n "npm test" package.json; ls node_modules | grep vitest`, "Looking through the files"],
    ["sed -n 1,80p '/Applications/Blitz/scripts/check-lab.ts'", "Looking through the files"],
    [`cd "${LAB}" && CI=1 timeout 60 npx --yes vitest run`, "Running the tests"],
    ["mkdir -p out\nnode_modules/.bin/vitest run", "Running the tests"],
    ["python3 -m pytest -q", "Running the tests"],
    ["'/opt/homebrew/bin/node' --test calc.test.js", "Running the tests"],
    [
      `ELECTRON_RUN_AS_NODE=1 '/Applications/Blitz.app/Contents/MacOS/Blitz' --experimental-strip-types '/Applications/Blitz.app/scripts/check-lab.ts' "${LAB}"`,
      "Trying it in a browser",
    ],
    // Codex hands every command to a shell.
    ["/bin/zsh -lc 'npm test'", "Running the tests"],
    ["/bin/zsh -lc ls", "Looking through the files"],
    [`/bin/zsh -lc "cat 'a file.js' && sed -n 1,20p calc.js"`, "Looking through the files"],
    [`bash -lc 'cat > calc.js <<'"'"'EOF'"'"'\nnpm test\nEOF'`, "Writing calc.js"],
    [`/bin/zsh -lc "cat > index.html <<\\"EOF\\"\n<p>cut off`, "Writing the page"],
  ]
  for (const [command, expected] of commands) assert.equal(shown("Run command", command), expected, command)
})

test("a file is shown as what it is in the lab", () => {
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
    ["Writing the page", "Writing calc.js", "Writing the page"]
  )
})

test("a line stays as it is when older work is dropped from the record", () => {
  const events = ["index.html", "calc.js", "index.html"].map((name, index) => ({ ...tool("Edit file", name), id: `${index}` }))
  assert.deepEqual(labTrail(events.slice(1)), labTrail(events).slice(1))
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

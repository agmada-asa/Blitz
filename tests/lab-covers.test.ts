/** Covers how a lab's picture is chosen, found and kept apart from its code. */
import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test, { type TestContext } from "node:test"

import { parseLabManifest, type LabManifest } from "../lib/labs/app.ts"
import {
  defaultLabCover,
  LAB_COLOR_NAMES,
  LAB_COLORS,
  LAB_ICON_NAMES,
  LAB_ICONS,
  LAB_PREVIEW_FILE,
  MAX_LAB_COVER_BYTES,
  parseLabCover,
} from "../lib/labs/cover.ts"
import { readLabCover, resolveLabCover } from "../lib/server/labs/app-cover.ts"
import { fingerprint } from "../lib/server/labs/app-folders.ts"
import { labGuide } from "../lib/server/labs/app-guide.ts"

/** Makes a folder for one test, deleted when it ends. */
async function temporaryFolder(context: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "blitz-cover-"))
  context.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

/** How bright a colour is, from 0 to 1, as WCAG measures it. */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((at) => {
    const part = parseInt(hex.slice(at, at + 2), 16) / 255
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

test("a cover is art beside lab.json, an icon on a colour, or a preview", () => {
  assert.equal(parseLabCover(undefined), null)
  assert.deepEqual(parseLabCover("preview"), { kind: "preview" })
  assert.deepEqual(parseLabCover("cover.svg"), { kind: "art", file: "cover.svg" })
  assert.deepEqual(parseLabCover({ icon: "rocket", color: "yellow", background: "violet" }), {
    kind: "icon",
    icon: "rocket",
    color: "yellow",
    background: "violet",
  })
  // One colour is enough: the icon is a light shade of it.
  for (const one of [{ color: "teal" }, { background: "teal" }])
    assert.deepEqual(parseLabCover({ icon: "dna", ...one }), { kind: "icon", icon: "dna", color: "teal", background: "teal" })
  assert.ok(!("problem" in parseLabCover({ icon: "dna" })!))
  for (const bad of ["../cover.svg", "/etc/cover.svg", "art/cover.svg", ".cover.svg", "cover.html", "", 3, [], { icon: "unicorn" }, { icon: "toString" }, { icon: "dna", color: "mauve" }])
    assert.ok("problem" in parseLabCover(bad)!, JSON.stringify(bad))
})

test("a lab with no cover gets an icon that suits it, the same every time", () => {
  assert.equal(defaultLabCover("Week 3 SQL exam practice").icon, "database")
  assert.equal(defaultLabCover("Packet delay on a link").icon, "network")
  assert.equal(defaultLabCover("Acid-base titration bench").icon, "flask")
  assert.equal(defaultLabCover("练习").icon, "puzzle")
  assert.deepEqual(defaultLabCover("Mark up a sonnet"), defaultLabCover("Mark up a sonnet"))
  assert.ok("problem" in parseLabCover({ icon: "nothing" })!)
  for (const name of LAB_ICON_NAMES) assert.ok(LAB_ICONS[name].length, name)
})

test("any icon colour can be seen on any background", () => {
  for (const behind of LAB_COLOR_NAMES)
    for (const above of LAB_COLOR_NAMES) {
      const contrast = (luminance(LAB_COLORS[above].light) + 0.05) / (luminance(LAB_COLORS[behind].deep) + 0.05)
      assert.ok(contrast >= 3, `${above} on ${behind} is ${contrast.toFixed(2)}`)
    }
})

test("a cover falls back from its art to the lab's picture, then to nothing", async (context) => {
  const folder = await temporaryFolder(context)
  const art = { kind: "art", file: "cover.svg" } as const
  assert.equal(await resolveLabCover(folder, art), null)
  assert.equal(await readLabCover(folder, null), null)

  await mkdir(join(folder, ".check"))
  await writeFile(join(folder, LAB_PREVIEW_FILE), "picture")
  assert.equal((await resolveLabCover(folder, art))?.kind, "preview")
  assert.equal((await resolveLabCover(folder, null))?.kind, "preview")

  await writeFile(join(folder, "cover.svg"), "<svg/>")
  const first = await resolveLabCover(folder, art)
  assert.ok(first?.kind === "art")
  const read = await readLabCover(folder, art)
  assert.equal(read?.type, "image/svg+xml")
  assert.equal(read?.version, first.version)
  assert.equal(new TextDecoder().decode(read?.bytes), "<svg/>")
  // A new drawing has a new version, so the browser asks for it.
  await writeFile(join(folder, "cover.svg"), "<svg></svg>")
  assert.notDeepEqual(await resolveLabCover(folder, art), first)

  await writeFile(join(folder, "cover.svg"), new Uint8Array(MAX_LAB_COVER_BYTES + 1))
  assert.equal((await resolveLabCover(folder, art))?.kind, "preview")
  const icon = { kind: "icon", icon: "dna", color: "pink", background: "blue" } as const
  assert.deepEqual(await resolveLabCover(folder, icon), icon)
})

test("a cover can't be a link to a file outside the lab", { skip: process.platform === "win32" }, async (context) => {
  const outside = await temporaryFolder(context)
  const folder = await temporaryFolder(context)
  await writeFile(join(outside, "private.svg"), "private")
  await symlink(join(outside, "private.svg"), join(folder, "cover.svg"))
  assert.equal(await readLabCover(folder, { kind: "art", file: "cover.svg" }), null)
})

test("a new cover or title doesn't count as new code", async (context) => {
  const folder = await temporaryFolder(context)
  const manifest = (text: string): LabManifest => parseLabManifest(text)!
  const before = manifest('{"title":"Joins","cover":"art.png"}')
  await writeFile(join(folder, "server.js"), "one")
  await writeFile(join(folder, "lab.json"), "{}")
  const code = await fingerprint(folder, before)

  await writeFile(join(folder, "lab.json"), '{"title":"Joins practice"}')
  await writeFile(join(folder, "art.png"), "drawn")
  await writeFile(join(folder, "cover.svg"), "drawn")
  assert.equal(await fingerprint(folder, before), code)
  assert.notEqual(await fingerprint(folder, manifest('{"title":"Joins","start":"node server.js","cover":"art.png"}')), code)
  await writeFile(join(folder, "server.js"), "changed")
  assert.notEqual(await fingerprint(folder, before), code)
})

test("the guide lists every icon and colour an agent may choose", () => {
  const guide = labGuide("node check-lab.ts")
  for (const name of [...LAB_ICON_NAMES, ...LAB_COLOR_NAMES]) assert.match(guide, new RegExp(`\\b${name}\\b`), name)
  const icon = /`(\{ "icon"[^`]+)`/.exec(guide)?.[1] ?? ""
  const example = parseLabCover(JSON.parse(icon))
  assert.ok(example && !("problem" in example))
})

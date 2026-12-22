/**
 * Builds the lab kit: the script and stylesheet every lab's sandboxed document
 * carries, since the frame can load nothing itself.
 *
 *   node scripts/build-lab-kit.mjs           writes public/labs/kit.js and kit.css
 *   node scripts/build-lab-kit.mjs --check   fails if they are out of date
 *
 * Run it after changing `components/labs/kit`, `app/theme.css` or an app
 * component the kit uses. The output is committed, so an installed Blitz
 * doesn't need the build tools, and `tests/lab-kit.test.ts` runs the check.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

import tailwind from "@tailwindcss/postcss"
import { build } from "esbuild"
import postcss from "postcss"

const root = resolve(import.meta.dirname, "..")
const output = join(root, "public", "labs")
const styles = join(root, "components", "labs", "kit", "kit.css")

/** Bundles the kit, with React and the app components it uses, into one script. */
async function buildScript() {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["components/labs/kit/index.tsx"],
    bundle: true,
    write: false,
    format: "iife",
    target: "es2022",
    jsx: "automatic",
    minify: true,
    legalComments: "none",
    charset: "ascii",
    alias: { "@": root },
    define: { "process.env.NODE_ENV": '"production"' },
  })
  // The script sits inline in an HTML document, where these would end or confuse its element.
  return `${result.outputFiles[0].text.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--").trim()}\n`
}

/** Compiles the kit's stylesheet with only the classes it uses. */
async function buildStyles() {
  const result = await postcss([tailwind({ base: root, optimize: { minify: true } })]).process(
    readFileSync(styles, "utf8"),
    { from: styles }
  )
  return `${result.css.trim()}\n`
}

const [script, css] = await Promise.all([buildScript(), buildStyles()])
const files = { "kit.js": script, "kit.css": css }

if (process.argv.includes("--check")) {
  const stale = Object.entries(files).filter(([name, content]) => {
    try {
      return readFileSync(join(output, name), "utf8") !== content
    } catch {
      return true
    }
  })
  if (stale.length) {
    console.error(`${stale.map(([name]) => `public/labs/${name}`).join(" and ")} out of date. Run: node scripts/build-lab-kit.mjs`)
    process.exit(1)
  }
  console.log("The lab kit is up to date")
} else {
  mkdirSync(output, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(output, name), content)
    console.log(`Wrote public/labs/${name} (${Math.round(content.length / 1024)} KB)`)
  }
}

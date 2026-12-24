/**
 * Regenerates the libraries a visualisation can use: charts, 3D and maths.
 *
 * Visualisations run in a sandboxed frame that can't load anything, so a page
 * asks for a library by name (`<script src="blitz:chart">`) and Blitz puts its
 * code inside the page. Each file in `public/viz/` is one self-contained script
 * that sets a global and takes its colours and font from Blitz's CSS variables.
 * The names are listed in `VIZ_LIBRARIES` in `lib/viz-document.ts`. Run it after
 * upgrading chart.js, three or katex:
 *
 *   node scripts/build-viz-libraries.mjs
 */
import { build } from "esbuild"
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const output = join(root, "public/viz")
const licenses = join(root, "public/licenses")
const require = createRequire(import.meta.url)

/**
 * The script each library is bundled from. `blitz` is the page's own bridge,
 * which is there before any library runs.
 */
const LIBRARIES = {
  // Defaults follow the theme, and charts redraw when it changes.
  chart: `
    import Chart from "chart.js/auto"
    const theme = () => {
      Chart.defaults.color = blitz.color("--muted-foreground")
      Chart.defaults.borderColor = blitz.color("--border")
      Chart.defaults.font.family = getComputedStyle(document.body).fontFamily
      Chart.defaults.font.size = 14
    }
    theme()
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) Chart.defaults.animation = false
    addEventListener("blitz-theme", () => {
      theme()
      for (const chart of Object.values(Chart.instances)) chart.update("none")
    })
    globalThis.Chart = Chart
  `,
  three: `
    import * as THREE from "three"
    import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js"
    globalThis.THREE = { ...THREE, OrbitControls }
  `,
  // The stylesheet carries its fonts, since the page can't fetch them.
  katex: `
    import katex from "katex"
    import renderMathInElement from "katex/contrib/auto-render"
    import css from "katex/dist/katex.min.css"
    const style = document.createElement("style")
    style.textContent = css
    document.head.append(style)
    globalThis.katex = katex
    globalThis.renderMathInElement = (element, options) => renderMathInElement(element, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "\\\\[", right: "\\\\]", display: true },
        { left: "\\\\(", right: "\\\\)", display: false },
        { left: "$", right: "$", display: false },
      ],
      ...options,
    })
  `,
}

/**
 * Loads KaTeX's stylesheet as text with its fonts inside it. Only woff2 is
 * kept, which every browser Blitz supports can read.
 */
const inlineStylesheet = {
  name: "inline-stylesheet",
  setup(bundler) {
    bundler.onLoad({ filter: /katex\.min\.css$/ }, async ({ path }) => {
      const { readFile } = await import("node:fs/promises")
      let css = await readFile(path, "utf8")
      css = css.replace(/,url\([^)]+\.(?:woff|ttf)\) format\("(?:woff|truetype)"\)/g, "")
      for (const [match, file] of [...css.matchAll(/url\((fonts\/[^)]+\.woff2)\)/g)]) {
        const font = await readFile(join(dirname(path), file))
        css = css.replace(match, `url(data:font/woff2;base64,${font.toString("base64")})`)
      }
      return { contents: css, loader: "text" }
    })
  },
}

mkdirSync(output, { recursive: true })
mkdirSync(licenses, { recursive: true })
for (const [name, contents] of Object.entries(LIBRARIES)) {
  const result = await build({
    stdin: { contents, resolveDir: root, loader: "js" },
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2022",
    legalComments: "none",
    plugins: [inlineStylesheet],
    write: false,
  })
  // The code goes inside a page's own <script>, which these two would end or confuse.
  const code = result.outputFiles[0].text
    .replace(/<\/(script)/gi, "<\\/$1")
    .replaceAll("<!--", "<\\!--")
  writeFileSync(join(output, `${name}.js`), code)
  console.log(`public/viz/${name}.js: ${Math.round(code.length / 1024)} KB`)
}
for (const [name, file] of [
  ["chart.js", "LICENSE.md"],
  ["three", "LICENSE"],
  ["katex", "LICENSE"],
]) {
  // Resolved through each package's entry, since not all of them export their license.
  const entry = require.resolve(name)
  const folder = entry.slice(0, entry.lastIndexOf(join("node_modules", name)) + join("node_modules", name).length)
  copyFileSync(join(folder, file), join(licenses, `${name}.txt`))
}

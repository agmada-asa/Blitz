/** Checks the sandboxed document a visualisation runs in: its policy, theme, libraries and starting state. */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import {
  buildVizDocument,
  VIZ_CONTENT_SECURITY_POLICY,
  VIZ_INLINE_SCRIPTS_POLICY,
  VIZ_LIBRARIES,
  vizLibraries,
  vizUsesRoom,
  type VizTheme,
} from "../lib/viz-document.ts"
import { VIZ_FONT_DATA_URL } from "../lib/viz-font.ts"

const theme: VizTheme = {
  dark: true,
  tokens: { "--accent": "#152746", "--radius": "0.5rem", "--chart-1": "#3987e5" },
  fontFamily: '"Instrument Sans Variable", sans-serif',
}

/** Reads the page's own document out of the frame Blitz wraps it in. */
function innerDocument(document: string): string {
  const srcdoc = /<iframe [^>]*srcdoc="([^"]*)"/.exec(document)?.[1]
  assert.ok(srcdoc, "the page is in a frame of its own")
  return srcdoc.replaceAll("&quot;", '"').replaceAll("&amp;", "&")
}

test("a page is locked in two frames, each under the policy", () => {
  const document = buildVizDocument('<meta http-equiv="refresh" content="0;url=https://example.com"><p>Hi</p>', { theme })
  const page = innerDocument(document)
  for (const html of [document, page])
    assert.ok(html.indexOf(VIZ_CONTENT_SECURITY_POLICY) < html.indexOf("<style"))
  assert.match(document, /<iframe [^>]*sandbox="allow-scripts"/)
  assert.doesNotMatch(document, /allow-same-origin/)
  // Nothing of the page can end the attribute that holds it.
  assert.doesNotMatch(document.replace(/srcdoc="[^"]*"/, ""), /<p>Hi/)
  assert.match(page, /<p>Hi<\/p>/)
  assert.doesNotMatch(page, /refresh/)
  for (const blocked of ["connect-src 'none'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'"])
    assert.ok(VIZ_CONTENT_SECURITY_POLICY.includes(blocked))
})

test("only scripts written in a page run, so it can't go to a javascript: address", () => {
  // Safari relies on this, and the tests that run pages may only have Chrome to do it in.
  const scripts = /script-src ([^;]*);/.exec(VIZ_CONTENT_SECURITY_POLICY)?.[1]
  assert.match(scripts ?? "", /^'nonce-\w+'$/)
  assert.doesNotMatch(VIZ_CONTENT_SECURITY_POLICY, /script-src-elem/)
  const nonce = scripts!.slice("'nonce-".length, -1)
  const document = buildVizDocument(
    `<script>one()</script><SCRIPT type="module">two()</SCRIPT><script src="blitz:chart"></script><script>const tag = "<script>"</script>`,
    { theme, libraries: { chart: "const tag = '<script>'" } }
  )
  const page = innerDocument(document)
  for (const code of ["one()", "two()", "const tag = '<script>'"])
    assert.match(page.slice(0, page.indexOf(code)), new RegExp(`<script nonce=${nonce} ?[^>]*>$`))
  // Marking a tag inside a string leaves the string whole.
  assert.ok(page.includes(`const tag = "<script nonce=${nonce} >"`))
  assert.match(document, new RegExp(`<script nonce=${nonce}>addEventListener`))
})

test("both frames also refuse scripts from an address, which the mark alone would let in", () => {
  // Any address or nonce here would let one load, or turn off the scripts written in the page.
  assert.equal(VIZ_INLINE_SCRIPTS_POLICY, "script-src 'unsafe-inline'")
  const document = buildVizDocument('<script src="https://example.com/a.js"></script>', { theme })
  for (const html of [document, innerDocument(document)]) {
    const policies = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g)]
    assert.deepEqual(
      policies.slice(0, 2).map(([, policy]) => policy),
      [VIZ_CONTENT_SECURITY_POLICY, VIZ_INLINE_SCRIPTS_POLICY]
    )
    assert.ok(policies[1]!.index < html.indexOf("<style"))
  }
})

test("link tags are taken out of a page, and code that only looks like one is left alone", () => {
  /** Builds a page and returns what Blitz made of its HTML. */
  const made = (html: string) => innerDocument(buildVizDocument(html, { theme })).split('<div id="blitz-viz-root">\n')[1]!
  for (const html of ['<link rel="x">', "<LINK\nrel=x>", "<link/rel=x>", "<link>", "<p>end</p><link"])
    assert.doesNotMatch(made(html), /<link(?=[\s/>])/i, html)
  // Graph pages loop over their links.
  for (const code of ["for (let i = 0; i<links.length; i++) draw(i)", "n<linkCount", "a<link.length"])
    assert.ok(made(`<script>${code}</script>`).includes(code), code)
})

test("a page can't declare a shadow root, where a frame would go unseen", () => {
  for (const html of [
    '<template shadowrootmode="open"><p>Hi</p></template>',
    "<template SHADOWROOTMODE=closed><p>Hi</p></template>",
    // Taking the unknown library out joins the two halves.
    '<template shadowroot<script src="blitz:nope"></script>mode="open"><p>Hi</p></template>',
  ]) {
    const page = innerDocument(buildVizDocument(html, { theme }))
    assert.doesNotMatch(page, /<template[^>]*shadowrootmode/i)
    assert.match(page, /<p>Hi<\/p>/)
  }
})

test("only safe theme values reach a page, and the rest fall back", () => {
  const page = innerDocument(
    buildVizDocument("<p>Hi</p>", {
      theme: { ...theme, tokens: { ...theme.tokens, "--foreground": "</style><script>alert(1)</script>" } },
    })
  )
  assert.match(page, /color-scheme: dark;/)
  assert.match(page, /--foreground: #111111;/)
  assert.match(page, /--accent: #152746;/)
  assert.match(page, /--chart-1: #3987e5;/)
  assert.match(page, /--chart-6: #008300;/)
  assert.match(page, /--radius: 0\.5rem;/)
  assert.match(page, /--font-sans: "Instrument Sans Variable", sans-serif;/)
  assert.doesNotMatch(page, /@font-face/)
  assert.doesNotMatch(page, /alert\(1\)/)
})

test("the app font is embedded only from a woff2 data URL", () => {
  const embedded = innerDocument(buildVizDocument("<p>Hi</p>", { theme, fontDataUrl: VIZ_FONT_DATA_URL }))
  assert.match(embedded, /@font-face \{ font-family: "Instrument Sans Variable";/)
  assert.ok(embedded.indexOf("@font-face") < embedded.indexOf("<p>Hi</p>"))
  for (const fontDataUrl of [
    "https://example.com/font.woff2",
    'data:font/woff2;base64,AAAA") } </style><script>alert(1)</script>',
  ])
    assert.doesNotMatch(buildVizDocument("<p>Hi</p>", { theme, fontDataUrl }), /@font-face/)
})

test("a page's libraries are put inside it, and unknown ones are left out", () => {
  const html = `<script src="blitz:chart"></script><script src='blitz:nope'></script><script src=blitz:katex></script>`
  assert.deepEqual(vizLibraries(html), ["chart", "katex"])
  // A replacement string would treat `$&` in the code as the matched tag.
  const page = innerDocument(buildVizDocument(html, { theme, libraries: { chart: "window.Chart='$&'" } }))
  assert.match(page, /<script nonce=viz>window\.Chart='\$&'<\/script>/)
  assert.doesNotMatch(page, /blitz:/)
})

test("only a page with its parts in a `beside` uses the room next to the text", () => {
  for (const html of [
    `<div class="beside"><svg></svg><div></div></div>`,
    `<p>Hi</p>\n<section id='a' class='card beside'></section>`,
    `<div class=beside></div>`,
  ])
    assert.equal(vizUsesRoom(html), true, html)
  for (const html of [
    `<div class="besides"></div>`,
    `<div class="not-beside"></div>`,
    `<p>One beside the other</p>`,
    `<svg viewBox="0 0 900 400" width="100%"></svg><div class="row">beside</div>`,
  ])
    assert.equal(vizUsesRoom(html), false, html)
})

test("a long script is searched for a `beside` without delay", () => {
  const started = performance.now()
  assert.equal(vizUsesRoom(`<script>${"if(i<n)a<b;".repeat(13_000)}</script>`), false)
  assert.ok(performance.now() - started < 100)
})

test("each library is one script that can sit inside a page", () => {
  for (const name of VIZ_LIBRARIES) {
    const code = readFileSync(new URL(`../public/viz/${name}.js`, import.meta.url), "utf8")
    assert.doesNotMatch(code, /<\/script/i)
    assert.doesNotMatch(code, /<!--/)
  }
})

test("a page's starting state can't end the script that carries it", () => {
  const page = innerDocument(
    buildVizDocument("<p>Hi</p>", { theme, start: { state: { text: "</script><img src=x>\u2028" } } })
  )
  assert.doesNotMatch(page, /<img/)
  assert.match(page, /\\u003c\/script>\\u003cimg src=x>\\u2028/)
})

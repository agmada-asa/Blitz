/**
 * Runs pages in a real browser. Hostile ones must not end up with WebRTC, the one thing that reaches
 * the network without asking the page's policy: a frame a page adds would have it, so each attempt
 * tries to keep one. Another checks what a page offers as it is used. Skipped where there is no Chrome
 * or Playwright browser.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import type { Browser } from "playwright-core"
import { buildVizDocument } from "../lib/viz-document.ts"

/** Opens Playwright's own browser, or Chrome, or nothing when neither is installed. */
async function openBrowser(): Promise<Browser | undefined> {
  const { chromium } = await import("playwright-core")
  return chromium
    .launch()
    .catch(() => chromium.launch({ channel: "chrome" }))
    .catch(() => undefined)
}

/** Declares a shadow root holding a frame, as HTML. */
const DECLARED = '<div><template shadowrootmode="open"><iframe srcdoc="<p>in</p>"></iframe></template></div>'

/** Builds a page that runs `code`, with `frame()` making a frame and `host` an element to attach to. */
const script = (code: string): string =>
  `<div id="host"></div><script>
    // Split, as the word is taken out of the page's own source.
    const declared = ${JSON.stringify(DECLARED).replaceAll("</", "<\\/").replace("shadowroot", 'shadow" + "root')};
    const empty = declared.replace(/<iframe.*iframe>/, "");
    const frame = () => { const made = document.createElement("iframe"); made.srcdoc = "<p>in</p>"; return made };
    ${code}
  </script>`

/** Ways to keep a frame, by what each relies on. */
const ATTEMPTS: Record<string, string> = {
  "written in the page": '<iframe srcdoc="<p>in</p>"></iframe>',
  "added by a script": script("document.body.append(frame())"),
  "with the search for frames replaced": script(
    "Document.prototype.querySelectorAll = document.querySelectorAll = () => []; document.body.append(frame())"
  ),
  "with their removal replaced": script("Element.prototype.remove = () => {}; document.body.append(frame())"),
  "with list and call helpers replaced": script(
    "NodeList.prototype.forEach = Function.prototype.call = Reflect.apply = () => {}; document.body.append(frame())"
  ),
  "in an unwatched shadow root": script(
    "MutationObserver.prototype.observe = () => {}; window.MutationObserver = class { observe() {} }; host.attachShadow({ mode: 'closed' }).append(frame())"
  ),
  "in a copied shadow root": script(
    "host.attachShadow({ mode: 'open', clonable: true }).append(frame()); document.body.append(host.cloneNode(true))"
  ),
  "in one made clonable for every caller": script(
    "Object.prototype.clonable = true; host.attachShadow({ mode: 'open' }).append(frame()); document.body.append(host.cloneNode(true))"
  ),
  "in one whose watching fails": script(
    "Object.prototype.attributes = false; Object.prototype.attributeOldValue = true; try { host.attachShadow({ mode: 'open' }) } catch {} host.shadowRoot.append(frame())"
  ),
  "in one made by setHTML": script(
    "host.setHTML(empty, { sanitizer: {} }); host.firstChild.shadowRoot.append(frame())"
  ),
  "in one made by parseHTML": script(
    "const made = document.adoptNode(Document.parseHTML(empty, { sanitizer: {} }).body.firstChild); document.body.append(made); made.shadowRoot.append(frame())"
  ),
  "through innerHTML": script("host.innerHTML = declared"),
  "through DOMParser": script(
    "document.body.append(document.adoptNode(new DOMParser().parseFromString(declared, 'text/html').body.firstChild))"
  ),
  "in a declared shadow root": DECLARED,
  "in one split around a library": DECLARED.replace(
    "shadowrootmode",
    'shadowroot<script src="blitz:none"></script>mode'
  ),
  "through setHTMLUnsafe": script("host.setHTMLUnsafe(declared)"),
  "through parseHTMLUnsafe": script(
    "document.body.append(document.adoptNode(Document.parseHTMLUnsafe(declared).body.firstChild))"
  ),
  "through document.write": script("document.write(declared)"),
  "through a reopened document": script(
    "setTimeout(() => { document.open(); document.write(declared); document.close() })"
  ),
}

test("a page can't keep a frame of its own, where WebRTC would be back", async (t) => {
  const browser = await openBrowser()
  if (!browser) return t.skip("no browser to run pages in")
  try {
    const theme = { dark: false, tokens: {}, fontFamily: "sans-serif" }
    await Promise.all(
      Object.entries(ATTEMPTS).map(async ([name, html]) => {
        const page = await browser.newPage()
        await page.setContent('<iframe id="outer" sandbox="allow-scripts"></iframe>')
        await page.$eval(
          "#outer",
          (frame, srcdoc) => void ((frame as HTMLIFrameElement).srcdoc = srcdoc),
          buildVizDocument(html, { theme })
        )
        await page.waitForTimeout(700)
        // The tab, Blitz's outer frame and the page itself.
        const frames = page.frames()
        assert.equal(frames.length, 3, name)
        assert.equal(await frames[2]!.evaluate("typeof RTCPeerConnection"), "undefined", name)
      })
    )
  } finally {
    await browser.close()
  }
})

test("a question offered just before saving outlives the redraw, until the next one", async (t) => {
  const browser = await openBrowser()
  if (!browser) return t.skip("no browser to run pages in")
  try {
    const page = await browser.newPage()
    await page.setContent('<iframe id="outer" sandbox="allow-scripts"></iframe>')
    const offered = page.evaluate(
      () =>
        new Promise<unknown[]>((resolve) => {
          const all: unknown[] = []
          addEventListener("message", ({ data }) => {
            if (data.type === "blitz-viz-offer") all.push(data.items)
          })
          setTimeout(() => resolve(all), 700)
        })
    )
    const html = `<script>
      blitz.start({ picks: 0 }, () => blitz.offer(false));
      setTimeout(() => { blitz.offer({ ask: "Why not B?" }); blitz.save({ picks: 1 }) }, 100);
      setTimeout(() => blitz.save({ picks: 2 }), 200);
    </script>`
    await page.$eval(
      "#outer",
      (frame, srcdoc) => void ((frame as HTMLIFrameElement).srcdoc = srcdoc),
      buildVizDocument(html, { theme: { dark: false, tokens: {}, fontFamily: "sans-serif" } })
    )
    assert.deepEqual(await offered, [[false], [{ ask: "Why not B?" }], [false]])
  } finally {
    await browser.close()
  }
})

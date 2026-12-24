/**
 * Runs pages in real browsers. Hostile ones must not end up with WebRTC, the one thing that reaches
 * the network without asking the page's policy: a frame a page adds would have it, and so would a new
 * document in the page's own frame, so each attempt tries to get one. Others check that a page can't
 * move the tab, and what it offers as it is used. Each runs in every browser there is, as they differ
 * in what they let a page do, and is skipped in the rest.
 */
import assert from "node:assert/strict"
import { test } from "node:test"
import type { Browser, Page } from "playwright-core"
import { buildVizDocument } from "../lib/viz-document.ts"

/** The browsers Blitz is used in: Chrome and the desktop app, Safari, and Firefox. */
const ENGINES = ["chromium", "webkit", "firefox"] as const

/** Opens Playwright's own browser, or Chrome for Chromium, or nothing when neither is installed. */
async function openBrowser(engine: (typeof ENGINES)[number]): Promise<Browser | undefined> {
  const { [engine]: type } = await import("playwright-core")
  return type
    .launch()
    .catch(() => (engine === "chromium" ? type.launch({ channel: "chrome" }) : undefined))
    .catch(() => undefined)
}

/** Runs a test in each browser that is installed. */
function testInBrowsers(name: string, run: (browser: Browser) => Promise<void>): void {
  for (const engine of ENGINES)
    test(`${name}, in ${engine}`, async (t) => {
      const browser = await openBrowser(engine)
      if (!browser) return t.skip(`${engine} isn't installed`)
      try {
        await run(browser)
      } finally {
        await browser.close()
      }
    })
}

/**
 * Opens a tab to run a page in, and gives a function that loads the page into its frame. The tab has
 * an address, as Blitz does, since Chrome crashes when one without loads these frames.
 */
async function openTab(browser: Browser): Promise<{ tab: Page; load: (html: string) => Promise<void> }> {
  const tab = await browser.newPage()
  await tab.route("http://blitz.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: '<iframe id="outer" sandbox="allow-scripts"></iframe>' })
  )
  // Somewhere to go back to.
  await tab.goto("http://blitz.test/before")
  await tab.goto("http://blitz.test/chat")
  return {
    tab,
    load: (html) =>
      tab.$eval(
        "#outer",
        (frame, srcdoc) => void ((frame as HTMLIFrameElement).srcdoc = srcdoc),
        buildVizDocument(html, { theme: { dark: false, tokens: {}, fontFamily: "sans-serif" } })
      ),
  }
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

/** Ways to get a frame or a new document, by what each relies on. */
const ATTEMPTS: Record<string, string> = {
  "by going to a javascript: address": script('window.next = "<p>in</p>"; location.href = "javascript:window.next"'),
  "by replacing the address with one": script(
    'window.next = "<p>in</p>"; location.replace("javascript:window.next")'
  ),
  "by opening one over the page": script(
    'window.next = "<p>in</p>"; window.open("javascript:window.next", "_self")'
  ),
  "by going to one from a handler": `<img src="data:," onerror="window.next = '<p>in</p>'; location.href = 'javascript:window.next'">`,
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

testInBrowsers("a page can't get a frame or document where WebRTC would be back", async (browser) => {
  await Promise.all(
    Object.entries(ATTEMPTS).map(async ([name, html]) => {
      const { tab, load } = await openTab(browser)
      await load(html)
      // The tab, Blitz's outer frame and the page itself, once a busy machine has loaded them.
      for (let wait = 0; wait < 50 && tab.frames().length < 3; wait += 1) await tab.waitForTimeout(100)
      await tab.waitForTimeout(700)
      const frames = tab.frames()
      assert.equal(frames.length, 3, name)
      // Still the document Blitz made, without WebRTC.
      assert.equal(await frames[2]!.evaluate("typeof blitz + typeof RTCPeerConnection"), "objectundefined", name)
    })
  )
})

/** Ways to load a script from another address, which could carry what the page knows in its link. */
const SCRIPT_LOADS: Record<string, string> = {
  "written in the page": '<script src="http://blitz.test/leak/script"></script>',
  "written with the mark": '<script nonce="viz" src="http://blitz.test/leak/marked"></script>',
  "added with the mark": script(
    'const added = document.createElement("script"); added.nonce = "viz"; added.src = "http://blitz.test/leak/added"; document.body.append(added)'
  ),
  "imported by a module": '<script type="module">import "http://blitz.test/leak/module"</script>',
  "imported by a script": script('import("http://blitz.test/leak/import").catch(() => {})'),
  "loaded ahead of time":
    '<link rel="modulepreload" nonce="viz" href="http://blitz.test/leak/modulepreload"><link rel="preload" as="script" nonce="viz" href="http://blitz.test/leak/preload">',
}

testInBrowsers("a page can't load a script from an address", async (browser) => {
  const { tab, load } = await openTab(browser)
  const asked: string[] = []
  await tab.route("http://blitz.test/leak/**", (route) => {
    asked.push(new URL(route.request().url()).pathname)
    return route.fulfill({ contentType: "text/javascript", body: "" })
  })
  await load(`${Object.values(SCRIPT_LOADS).join("\n")}<script>document.title = "ran"</script>`)
  for (let wait = 0; wait < 50 && tab.frames().length < 3; wait += 1) await tab.waitForTimeout(100)
  await tab.waitForTimeout(700)
  // The page's own scripts still run.
  assert.equal(await tab.frames()[2]!.title(), "ran")
  assert.deepEqual(asked, [])
})

/**
 * Ways to get a `link` element, which can reach an address without asking the page's policy. Chrome
 * requests a `prerender` one, but Playwright's Chromium doesn't, so the test looks for the element.
 */
const LINKS: Record<string, string> = {
  "written in the page": '<LINK rel="x">',
  "written in the page, split around a library": '<li<script src="blitz:none"></script>nk rel="x">',
  "by createElement": 'host.append(document.createElement("LINK"))',
  "by a name that changes": 'let asked = 0; host.append(document.createElement({ toString: () => (asked++ ? "link" : "p") }))',
  "by createElementNS": 'host.append(document.createElementNS(XHTML, "link"))',
  "by createElementNS with a prefix": 'host.append(document.createElementNS(XHTML, "h:link"))',
  "by innerHTML": "host.innerHTML = tag",
  "by outerHTML": "host.outerHTML = tag",
  "by innerHTML, with the check's own functions replaced":
    "RegExp.prototype.exec = RegExp.prototype.test = () => null; Reflect.apply = () => {}; String.prototype.toString = () => ''; host.innerHTML = tag",
  "by innerHTML in an XML document":
    'const xml = new Document(), root = xml.createElementNS(XHTML, "p"); xml.append(root); root.innerHTML = `<h:link xmlns:h="${XHTML}"/>`; host.append(root)',
  "by insertAdjacentHTML": 'host.insertAdjacentHTML("beforeend", tag)',
  "in a template": 'const made = document.createElement("template"); made.innerHTML = tag; host.append(made.content.cloneNode(true))',
  "by createContextualFragment": "host.append(document.createRange().createContextualFragment(tag))",
  "by DOMParser": 'host.append(new DOMParser().parseFromString(tag, "text/html").querySelector("link"))',
  "by DOMParser, as XML":
    'host.append(new DOMParser().parseFromString(`<h:link xmlns:h="${XHTML}"/>`, "text/xml").documentElement)',
  "by DOMParser, spelled in an entity":
    'host.append(new DOMParser().parseFromString(`<!DOCTYPE p [<!ENTITY e "<h:l&#105;nk/>">]><p xmlns:h="${XHTML}">&e;</p>`, "text/xml").documentElement)',
  "by createDocument": 'host.append(document.implementation.createDocument(XHTML, "link").documentElement)',
  "by another document": 'host.append(document.implementation.createHTMLDocument("").createElement("link"))',
  "by a class":
    'class Made extends HTMLLinkElement {} customElements.define("x-made", Made, { extends: "link" }); host.append(new Made())',
  "by editing": 'host.contentEditable = "true"; host.focus(); document.execCommand("insertHTML", false, tag + "x")',
  "by a stylesheet for XML":
    'const sheet = new DOMParser().parseFromString(`<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template match="/"><xsl:element name="link" namespace="${XHTML}"/></xsl:template></xsl:stylesheet>`, "text/xml"); const made = new XSLTProcessor(); made.importStylesheet(sheet); host.append(made.transformToFragment(sheet, document))',
}

testInBrowsers("a page can't have a link element", async (browser) => {
  await Promise.all(
    Object.entries(LINKS).map(async ([name, attempt]) => {
      const { tab, load } = await openTab(browser)
      const html = attempt.startsWith("<")
        ? attempt
        : `<div id="host"></div><script>
            const XHTML = "http://www.w3.org/1999/xhtml", tag = "<" + "link rel=x>";
            ${attempt}
          </script>`
      // The rest of the page still works, with what the bridge guards.
      await load(`${html}<p id="after"></p><script>
        const links = [1, 2, 3]; let seen = 0;
        for (let i = 0; i<links.length; i++) seen++;
        if (seen === 3) after.innerHTML = "<b>ran</b><i title='<linked-list>'></i>"
      </script>`)
      for (let wait = 0; wait < 50 && tab.frames().length < 3; wait += 1) await tab.waitForTimeout(100)
      const page = tab.frames()[2]!
      await page.waitForSelector("#after b", { state: "attached" })
      assert.equal(await page.evaluate("document.getElementsByTagNameNS('*', 'link').length"), 0, name)
    })
  )
})

testInBrowsers("a page can't move the tab", async (browser) => {
  await Promise.all(
    ["history.back()", "history.go(-1)", "history.pushState(1, ''); history.go(-2)", "navigation.back()"].map(
      async (code) => {
        const { tab, load } = await openTab(browser)
        await load(`<script>setTimeout(() => { ${code} }, 100)</script>`)
        await tab.waitForTimeout(1500)
        assert.equal(tab.url(), "http://blitz.test/chat", code)
      }
    )
  )
})

testInBrowsers("a question offered just before saving outlives the redraw, until the next one", async (browser) => {
  const { tab, load } = await openTab(browser)
  const offered = tab.evaluate(
    () =>
      new Promise<unknown[]>((resolve) => {
        const all: unknown[] = []
        addEventListener("message", ({ data }) => {
          if (data.type !== "blitz-viz-offer") return
          if (data.items[0]?.ask === "The end") return resolve(all)
          all.push(data.items)
        })
        setTimeout(() => resolve(all), 10_000)
      })
  )
  // The handler runs too, which the policy allows separately from scripts.
  await load(`<script>
    blitz.start({ picks: 0 }, () => blitz.offer(false));
    setTimeout(() => { blitz.offer({ ask: "Why not B?" }); blitz.save({ picks: 1 }) }, 100);
    setTimeout(() => blitz.save({ picks: 2 }), 300);
  </script><img src="data:," onerror="setTimeout(() => blitz.offer({ ask: 'The end' }), 500)">`)
  assert.deepEqual(await offered, [[false], [{ ask: "Why not B?" }], [false]])
})

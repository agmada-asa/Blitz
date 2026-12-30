/**
 * Builds the sandboxed document a visualisation runs in.
 *
 * A visualisation is HTML written by a model that has read the learner's files and web pages, so it is
 * treated as untrusted. It runs in a frame inside a frame. The outer one is Blitz's: its policy stops
 * the inner one going to another address, which the inner frame's own policy can't, and it passes
 * messages between them. The inner one holds the model's HTML with no access to the app or the network.
 *
 * Blitz adds its colours, font and control styles, the libraries the page asks for, and a small `blitz`
 * object the page uses to keep its state and suggest what to do next. `lib/viz-pages.ts` defines what
 * may pass through it. This module has no React or browser dependencies, so Node tests can use it.
 */

/** Libraries a page can ask for with `<script src="blitz:name"></script>`, served from `public/viz/`. */
export const VIZ_LIBRARIES = ["chart", "three", "katex"] as const

/** One of the names in `VIZ_LIBRARIES`. */
export type VizLibrary = (typeof VIZ_LIBRARIES)[number]

/** App colours a page can use as CSS variables, with the value used when one is missing or unsafe. */
export const VIZ_TOKENS = {
  "--background": "#fafafa",
  "--foreground": "#111111",
  "--card": "#ffffff",
  "--card-foreground": "#111111",
  "--muted": "#f1f1f1",
  "--muted-foreground": "#666666",
  "--secondary": "#f1f1f1",
  "--secondary-foreground": "#111111",
  "--border": "#dedede",
  "--input": "#dedede",
  "--ring": "#3b82f6",
  "--brand": "#2563eb",
  "--brand-foreground": "#ffffff",
  "--primary": "#111111",
  "--primary-foreground": "#ffffff",
  "--accent": "#e9f1ff",
  "--accent-foreground": "#174ea6",
  "--destructive": "#d92d20",
  "--success": "#047857",
  "--warning": "#b45309",
  "--chart-1": "#2a78d6",
  "--chart-2": "#eb6834",
  "--chart-3": "#1baf7a",
  "--chart-4": "#eda100",
  "--chart-5": "#e87ba4",
  "--chart-6": "#008300",
  "--radius": "0.75rem",
} as const

/** Theme values put into a page so it matches the app around it. */
export type VizTheme = {
  dark: boolean
  /** Values for `VIZ_TOKENS`; a missing one uses its fallback. */
  tokens: Partial<Record<keyof typeof VIZ_TOKENS, string>>
  fontFamily: string
}

/** What a page starts with. */
export type VizStart = {
  /** Proves a save came from the bridge after the learner used the page; without it none counts as that. */
  key?: string
  /** Where the learner left it, or nothing the first time. */
  state?: Record<string, unknown>
  /** The learner's progress, when the page asks for it. */
  study?: unknown
}

/** Prefix of every message between the app and a page. */
export const VIZ_MESSAGE = "blitz-viz-"

/**
 * Marks the scripts written in a document, which are the only ones its policy runs. It is no secret: a
 * page may run any code it likes. What it stops is a page going to a `javascript:` address, which can't
 * carry the mark. Safari would put the HTML one returns in the same frame, without the bridge.
 */
const SCRIPT_NONCE = "viz"

/**
 * Content Security Policy of both frames: code written in the document only, no network access and
 * nowhere to go. Handlers such as `onclick` are allowed on their own, as they can't carry a nonce.
 */
export const VIZ_CONTENT_SECURITY_POLICY =
  `default-src 'none'; script-src 'nonce-${SCRIPT_NONCE}'; script-src-attr 'unsafe-inline'; ` +
  "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"

/**
 * A second policy on both frames, which keeps scripts from loading. A script has to pass both. A nonce
 * alone would let any marked script load from any address, and Blitz marks every script a page has.
 */
export const VIZ_INLINE_SCRIPTS_POLICY = "script-src 'unsafe-inline'"

/**
 * Restricts a theme value to characters that cannot close the style element or a CSS declaration.
 * @param value Computed style value from the parent page.
 * @param fallback Value used when the input is empty or contains other characters.
 * @returns A value safe to embed in a CSS custom property.
 */
function safeCssValue(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim()
  return trimmed && /^[#\w\s(),.%/"'+-]+$/.test(trimmed) ? trimmed : fallback
}

/**
 * Normalizes a theme to safe CSS custom property declarations.
 * @param theme Theme values read from the parent page.
 * @returns CSS declarations for `:root`, including `color-scheme`.
 */
export function vizThemeDeclarations(theme: VizTheme): string {
  const tokens = Object.entries(VIZ_TOKENS) as [keyof typeof VIZ_TOKENS, string][]
  return [
    `color-scheme: ${theme.dark ? "dark" : "light"};`,
    ...tokens.map(([name, fallback]) => `${name}: ${safeCssValue(theme.tokens[name], fallback)};`),
    `--font-sans: ${safeCssValue(theme.fontFamily, "system-ui, sans-serif")};`,
  ].join(" ")
}

/**
 * Script that runs before the model's HTML and defines `blitz`.
 *
 * `blitz.start(defaults, render)` gives the page its state, saved or new, and draws it. `render` runs
 * again when the learner's progress or the theme changes. `blitz.save(state, note)` keeps the state and
 * draws the page from it, which is what models expect of it, and `blitz.offer(...)` asks Blitz to show
 * buttons under the page. Everything is checked again by the app, since the page could post any message
 * itself.
 *
 * Nothing is saved until the learner has used the page, so a page that saves as it draws isn't mistaken
 * for one they have worked in. The page could claim they had, so a save carries a key that only this
 * script and the app know.
 *
 * WebRTC reaches the network without asking the policy, so it is taken away, and so is every frame the
 * page adds, since a new frame would have it back. The page can replace any browser function, so the
 * ones this relies on are kept from before its code runs. Frames in a shadow root would go unseen, so a
 * page can't have one: `attachShadow` is taken away, and so is every function that reads HTML other
 * than those known not to make one, since browsers keep adding ones that do. `buildVizDocument` takes
 * the declarations out of the page itself.
 *
 * Going back or forward is taken away too: in Safari and Firefox it moves the whole tab, so a page
 * could throw the learner out of the chat each time they opened it.
 *
 * So are `link` elements, which can reach an address without asking the policy: Chrome requests one
 * marked `prerender`, and Safari connects to one marked `preconnect`. Either happens the moment the
 * element is added, before it could be removed, so everything that can make one refuses to.
 */
const bridgeScript = `(function (start) {
  "use strict";
  // Takes the key out of the page's reach.
  document.currentScript.remove();
  var host = parent, post = host.postMessage.bind(host), prefix = "${VIZ_MESSAGE}";
  var state, render, study = start.study, used = false, drawing = false, justOffered = false, full = false, reported = [];
  var apply = Reflect.apply, define = Object.defineProperty, stringify = JSON.stringify;
  var removeElement = Element.prototype.remove, find = Document.prototype.querySelectorAll;
  Object.getOwnPropertyNames(window).forEach(function (name) {
    if (/^(webkit|moz)?RTC|^WebTransport/.test(name))
      try { define(window, name, { value: undefined }); } catch (error) {}
  });
  function takeAway(owner, name) {
    define(owner, name, { value: function () { throw new Error(name + " doesn't work in a page here"); } });
  }
  [Document, Document.prototype, Element.prototype].forEach(function (owner) {
    Object.getOwnPropertyNames(owner).forEach(function (name) {
      if (/^(attachShadow|write|writeln|open)$/.test(name) || (/HTML/.test(name) && !/^(innerHTML|outerHTML|insertAdjacentHTML|getHTML)$/.test(name)))
        takeAway(owner, name);
    });
  });
  ["back", "forward", "go"].forEach(function (name) { takeAway(History.prototype, name); });
  // The page can replace what these call, such as \`RegExp.prototype.test\`, so they use kept functions.
  var exec = RegExp.prototype.exec, linkTag = /<(!entity|([^\\s<>/]+:)?link(?=[\\s/>]|$))/i, linkName = /(^|:)link$/i;
  function withoutLink(pattern, text) {
    text = "" + text;
    if (apply(exec, pattern, [text])) throw new Error("link doesn't work in a page here");
    return text;
  }
  // Passes a function's arguments through \`check\`, which returns them or throws.
  function guard(owner, name, check) {
    var own = owner[name];
    define(owner, name, { value: function (a, b, c) { return apply(own, this, check(a, b, c)); } });
  }
  guard(Document.prototype, "createElement", function (name, options) { return [withoutLink(linkName, name), options]; });
  guard(Document.prototype, "createElementNS", function (space, name, options) { return [space, withoutLink(linkName, name), options]; });
  guard(Element.prototype, "insertAdjacentHTML", function (where, html) { return [where, withoutLink(linkTag, html)]; });
  guard(Range.prototype, "createContextualFragment", function (html) { return [withoutLink(linkTag, html)]; });
  guard(DOMParser.prototype, "parseFromString", function (html, type) { return [withoutLink(linkTag, html), type]; });
  guard(Document.prototype, "execCommand", function (name, ui, value) { return [name, ui, value === undefined ? "" : withoutLink(linkTag, value)]; });
  ["innerHTML", "outerHTML"].forEach(function (name) {
    var own = Object.getOwnPropertyDescriptor(Element.prototype, name);
    define(Element.prototype, name, { set: function (html) { apply(own.set, this, [html === null ? "" : withoutLink(linkTag, html)]); } });
  });
  takeAway(DOMImplementation.prototype, "createDocument");
  // Each makes elements without the functions above: a class can extend the first.
  ["HTMLLinkElement", "XSLTProcessor"].forEach(function (name) { define(window, name, { value: undefined }); });
  // Runs before a new frame's own code can.
  new MutationObserver(function () {
    var frames = apply(find, document, ["iframe, frame, object, embed"]);
    for (var index = 0; frames[index]; index++) apply(removeElement, frames[index], []);
  }).observe(document, { childList: true, subtree: true });
  // JSON has no infinity, which is where searches for a shortest path start.
  function toJson(value) {
    return stringify(value, function (name, item) {
      return item === Infinity || item === -Infinity ? String(item) : item;
    });
  }
  function fromJson(json) {
    return JSON.parse(json, function (name, item) {
      return item === "Infinity" ? Infinity : item === "-Infinity" ? -Infinity : item;
    });
  }
  function send(type, data) {
    post(Object.assign({}, data, { type: prefix + type }), "*");
  }
  function report(message) {
    message = String(message || "");
    if (!message || /ResizeObserver loop/.test(message) || reported.length >= 3) return;
    if (reported.indexOf(message) >= 0) return;
    reported.push(message);
    send("error", { message: message.slice(0, 300) });
  }
  function draw() {
    // A page may save as it draws, which is no reason to draw it again.
    if (!render || drawing) return;
    drawing = true;
    try { render(state, study); } finally { drawing = false; }
  }
  Object.defineProperty(window, "blitz", { value: Object.freeze({
    start: function (defaults, draws) {
      state = Object.assign({}, defaults, start.state && fromJson(stringify(start.state)));
      render = draws;
      draw();
    },
    save: function (next, note) {
      // The page's own object is kept, so handlers it added earlier still change what is drawn.
      if (next && typeof next === "object") state = next;
      // Sent whole rather than through \`send\`, whose steps the page could watch for the key.
      post({ type: prefix + "save", state: toJson(state), note: note == null ? "" : String(note), key: used ? start.key : "" }, "*");
      draw();
    },
    offer: function () {
      var items = Array.prototype.slice.call(arguments);
      // Pages often offer a question and then save, and the redraw, knowing nothing of it, offers
      // nothing. That mustn't take back what was offered a moment before.
      if (!items.some(Boolean)) { if (drawing && justOffered) return; }
      else if (!drawing) {
        justOffered = true;
        setTimeout(function () { justOffered = false; }, 0);
      }
      send("offer", { items: JSON.parse(JSON.stringify(items)) });
    },
    color: function (name) {
      return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    }
  }) });
  // The browser vouches for these, but a page can cause some of them itself, so it must also say the
  // learner has done something here.
  var activation = navigator.userActivation;
  var wasActive = activation && Object.getOwnPropertyDescriptor(UserActivation.prototype, "hasBeenActive").get;
  ["pointerdown", "pointerup", "keydown", "click", "input", "change"].forEach(function (type) {
    addEventListener(type, function (event) {
      if (event.isTrusted && (!wasActive || apply(wasActive, activation, []))) used = true;
    }, true);
  });
  addEventListener("keydown", function (event) {
    if (event.key === "Escape" && full && !event.defaultPrevented) send("escape", {});
  });
  addEventListener("error", function (event) { report(event.message); });
  addEventListener("unhandledrejection", function (event) {
    report(event.reason && event.reason.message || event.reason);
  });
  document.addEventListener("securitypolicyviolation", function (event) {
    // Text falls back to the app's font, so a blocked font does no harm.
    if (event.effectiveDirective === "font-src") return;
    if (event.blockedURI === "inline") report("Blocked a script the page added as it ran. Only scripts written in its HTML work.");
    else report("Blocked " + (event.blockedURI || event.violatedDirective) + ". A page can't load anything from the network.");
  });
  // A page sized from its frame, as with 100vh, grows each time the frame grows to fit it. So growth
  // that only follows the frame's own height is allowed once, then the frame settles at a comfortable
  // size and stops following it.
  var lastHeight = -1, lastWidth = innerWidth, followed = false, chases = 0, floor = 0;
  function measure() {
    var body = document.body;
    if (!body || full) return;
    var root = document.getElementById("blitz-viz-root") || body;
    var style = getComputedStyle(body);
    var height = Math.ceil(
      root.getBoundingClientRect().bottom + window.scrollY +
      parseFloat(style.paddingBottom || "0") + parseFloat(style.marginBottom || "0")
    );
    height = Math.max(height, floor);
    if (height === lastHeight) return;
    if (height > lastHeight && lastHeight > 0) {
      if (followed) {
        if (floor) return;
        chases++;
        if (chases === 2) height = floor = Math.max(height, 480);
      } else chases = 0;
    }
    lastHeight = height;
    send("height", { height: height });
  }
  function resized() {
    followed = innerWidth === lastWidth;
    lastWidth = innerWidth;
    measure();
    // The page's own handlers and the observer below run before this does.
    requestAnimationFrame(function () { setTimeout(function () { followed = false; }, 0); });
  }
  function watch() {
    measure();
    var observer = new ResizeObserver(measure);
    observer.observe(document.body);
    var root = document.getElementById("blitz-viz-root");
    if (root) observer.observe(root);
    addEventListener("load", measure);
    addEventListener("resize", resized);
  }
  addEventListener("message", function (event) {
    var data = event.data;
    if (event.source !== host || !data) return;
    if (data.type === prefix + "theme" && typeof data.css === "string") {
      // The app sends these again once the page has loaded; only a change is worth drawing again for.
      var style = document.getElementById("blitz-viz-theme"), css = ":root { " + data.css + " }";
      if (!style || style.textContent === css) return;
      style.textContent = css;
      dispatchEvent(new Event("blitz-theme"));
      draw();
    } else if (data.type === prefix + "study") {
      if (JSON.stringify(study) === JSON.stringify(data.study)) return;
      study = data.study;
      draw();
    } else if (data.type === prefix + "full") {
      full = data.full === true;
      document.documentElement.classList.toggle("full", full);
      lastHeight = -1;
      measure();
    }
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch);
  else watch();
})`

/**
 * Passes messages between the app and the page, and says when the page tried to go to another address,
 * which leaves nothing in the frame. Runs in the outer frame, which the page can't reach.
 */
const relayScript = `addEventListener("securitypolicyviolation", function () {
  parent.postMessage({ type: "${VIZ_MESSAGE}left" }, "*");
});
addEventListener("message", function (event) {
  var page = frames[0];
  if (event.source === parent) { if (page) page.postMessage(event.data, "*"); }
  else if (event.source === page) parent.postMessage(event.data, "*");
});`

/**
 * Base styles so pages match the app: its font, colours and control styles (pill buttons, inputs,
 * sliders, focus rings), plus a few classes the prompt names (`beside`, `row`, `cell`, `on`, `off`,
 * `note`) so models lay out values and controls without styling them themselves. Everything sits in
 * `:where()` so a page's own rules still win. `beside` follows the frame's own width, so it stacks
 * again when the lesson or chat gets narrow.
 */
const baseStyles = `
*, *::before, *::after { box-sizing: border-box; }
html, body { margin: 0; background: var(--card); color: var(--card-foreground); }
body { padding: 4px; font-family: var(--font-sans); font-size: 16px; line-height: 1.5; overflow-wrap: anywhere; -webkit-font-smoothing: antialiased; }
#blitz-viz-root { display: flow-root; }
html.full #blitz-viz-root { min-height: calc(100vh - 8px); }
:where(p, ul, ol) { margin: 0 0 8px; }
:where(h1, h2, h3, h4) { margin: 0 0 8px; font-size: 17px; font-weight: 600; }
:where(#blitz-viz-root > p:last-of-type:last-child) { margin-bottom: 0; }
:where(canvas, img, video) { max-width: 100%; }
:where(img, video) { height: auto; }
:where(svg) { max-width: 100%; font-family: var(--font-sans); }
:where(svg text:not([fill])) { fill: currentColor; }
:where(code, kbd, pre, .mono) { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; }
:where(button, input, select, textarea) { font: inherit; color: inherit; }
:where(button) { display: inline-flex; align-items: center; justify-content: center; gap: 8px; max-width: 100%; min-height: 40px; padding: 6px 16px; border: 1px solid transparent; border-radius: 999px; background: var(--secondary); color: var(--secondary-foreground); font-size: 15px; font-weight: 500; white-space: normal; cursor: pointer; transition: background-color 150ms, color 150ms; }
:where(button:hover) { background: color-mix(in oklch, var(--secondary), var(--foreground) 5%); }
:where(button:active) { transform: translateY(1px); }
:where(button:disabled) { opacity: 0.5; cursor: default; pointer-events: none; }
:where(button.primary) { background: var(--brand); color: var(--brand-foreground); }
:where(button.primary:hover) { background: color-mix(in oklab, var(--brand) 85%, transparent); }
:where(button[aria-pressed="true"], button.on) { background: var(--accent); color: var(--accent-foreground); }
:where(input:not([type]), input[type="text"], input[type="number"], input[type="search"], select, textarea) { max-width: 100%; min-height: 40px; padding: 6px 12px; border: 1px solid var(--input); border-radius: var(--radius); background: var(--background); font-size: 16px; }
:where(input[type="range"], input[type="checkbox"], input[type="radio"], progress) { accent-color: var(--brand); }
:where(input[type="range"]) { max-width: 100%; min-height: 32px; vertical-align: middle; cursor: pointer; }
:where(label) { font-size: 15px; }
:where(table) { border-collapse: collapse; font-size: 15px; font-variant-numeric: tabular-nums; }
:where(th, td) { padding: 6px 10px; border-bottom: 1px solid var(--border); text-align: left; }
:where(th) { color: var(--muted-foreground); font-weight: 500; }
:where(:focus-visible) { outline: 2px solid var(--ring); outline-offset: 2px; }
:where(.row) { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
:where(.row + .row, .row + p, p + .row, .row + .note, .note + .row, svg + .row, canvas + .row, svg + p, canvas + p) { margin-top: 12px; }
:where(.cell) { display: inline-flex; flex-direction: column; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--background); font-size: 15px; font-variant-numeric: tabular-nums; transition: background-color 200ms, border-color 200ms, color 200ms, opacity 200ms; }
:where(.cell:has(> p, > ul, > ol, > button)) { display: block; padding: 12px; text-align: left; }
:where(.cell > :last-child) { margin-bottom: 0; }
:where(:not(.row) > .cell + .cell, .cell + p) { margin-top: 8px; }
:where(.cell.on) { border-color: var(--brand); background: var(--accent); color: var(--accent-foreground); }
:where(.cell.off) { border-style: dashed; background: transparent; color: var(--muted-foreground); }
:where(.note) { color: var(--muted-foreground); font-size: 15px; }
:where(.beside) { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
@media (min-width: 800px) { :where(.beside) { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); align-items: center; gap: 32px; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; scroll-behavior: auto !important; }
}`

/** Matches a request for a library, such as `<script src="blitz:chart"></script>`. */
const LIBRARY_TAG = /<script\b[^>]*\bsrc\s*=\s*["']?blitz:([a-z]+)["']?[^>]*>\s*<\/script\s*>/gi

/**
 * Lists the libraries a page asks for, so they can be loaded before it is built.
 * @param html Model-authored HTML.
 * @returns Each known library once, in the order asked for.
 */
export function vizLibraries(html: string): VizLibrary[] {
  const asked = [...html.matchAll(LIBRARY_TAG)].map((match) => match[1].toLowerCase())
  return VIZ_LIBRARIES.filter((name) => asked.includes(name))
}

/**
 * Matches a tag with the class `beside`, alone or among others. It stops at the next `<`, so a long script
 * full of them is read once rather than from each one to the end.
 */
const BESIDE_TAG = /<[a-z][^<>]*\sclass\s*=\s*(?:"(?:[^"<>]*\s)?beside(?:\s[^"<>]*)?"|'(?:[^'<>]*\s)?beside(?:\s[^'<>]*)?'|beside(?=[\s>]))/i

/**
 * Tells whether a page is laid out to use more room than the text has: its picture and its controls in a
 * `beside`. Any other page keeps the text's width, since a picture that fills the page would only grow
 * taller with it.
 * @param html Model-authored HTML.
 */
export function vizUsesRoom(html: string): boolean {
  return BESIDE_TAG.test(html)
}

/** Writes a value as JSON that can sit inside a script element. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value ?? {})
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
}

/** Escapes text for a double-quoted HTML attribute. */
function attribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")
}

/** Opening tags both frames share. The policies come first so they govern everything after them. */
const HEAD = [
  "<!doctype html>",
  '<html lang="en"><head>',
  `<meta http-equiv="Content-Security-Policy" content="${VIZ_CONTENT_SECURITY_POLICY}">`,
  `<meta http-equiv="Content-Security-Policy" content="${VIZ_INLINE_SCRIPTS_POLICY}">`,
  '<meta http-equiv="x-dns-prefetch-control" content="off">',
  '<meta name="referrer" content="no-referrer">',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
].join("\n")

/**
 * Builds the `srcdoc` for a visualisation. Links target a blocked popup context, and meta refresh tags
 * are removed so the page can't redirect itself on load. The document must only be used with
 * `sandbox="allow-scripts"`.
 * @param html Model-authored HTML.
 * @param options.theme Current app theme used for the initial styles.
 * @param options.fontDataUrl The app font as a woff2 data URL. The frame may load fonts only from
 *   data: URLs, so without it the frame falls back to a system font.
 * @param options.libraries Code of the libraries the page asks for. One that is missing is left out,
 *   and the page reports what it couldn't find.
 * @param options.start State and study progress the page opens with.
 * @returns A complete HTML document string.
 */
export function buildVizDocument(
  html: string,
  {
    theme,
    fontDataUrl,
    libraries = {},
    start = {},
  }: {
    theme: VizTheme
    fontDataUrl?: string
    libraries?: Partial<Record<VizLibrary, string>>
    start?: VizStart
  }
): string {
  const openScript = `<script nonce=${SCRIPT_NONCE}>`
  const content = html
    // First, so it doesn't touch the libraries' code. Without quotes, since the tag may be in a string.
    .replace(/<script(?=[\s/>])/gi, `<script nonce=${SCRIPT_NONCE} `)
    .replace(LIBRARY_TAG, (_tag, name: string) => {
      const code = libraries[name.toLowerCase() as VizLibrary]
      return code ? `${openScript}${code}</script>` : ""
    })
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh[^>]*>/gi, "")
    // Declares a shadow root as the page is read, which the bridge couldn't watch. Last, since taking
    // something out can join what was on either side of it.
    .replace(/shadowrootmode/gi, "data-shadowroot")
    // The bridge refuses links a page adds as it runs; these would be there as it is read. Only whole
    // names, since code may say `i<links.length`, and at the end too, where what follows finishes it.
    .replace(/<link(?=[\s/>]|$)/gi, "<x-link")
  const declarations = vizThemeDeclarations(theme)
  // Named as the app names it, so the theme's --font-sans resolves to it.
  const fontFace =
    fontDataUrl && /^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/.test(fontDataUrl)
      ? `<style>@font-face { font-family: "Instrument Sans Variable"; font-style: normal; font-weight: 400 700; font-display: block; src: url(${fontDataUrl}) format("woff2"); }</style>`
      : ""
  const page = [
    HEAD,
    '<base target="_blank">',
    `<style id="blitz-viz-theme">:root { ${declarations} }</style>`,
    fontFace,
    `<style>${baseStyles}</style>`,
    `${openScript}${bridgeScript}(${scriptJson(start)});</script>`,
    '</head><body><div id="blitz-viz-root">',
    content,
    "</div></body></html>",
  ].join("\n")
  return [
    HEAD,
    // Both frames take the theme's scheme, or the browser paints a white backdrop between them.
    `<style>:root { color-scheme: ${theme.dark ? "dark" : "light"}; } html, body, iframe { display: block; width: 100%; height: 100%; margin: 0; border: 0; } body { overflow: hidden; }</style>`,
    `${openScript}${relayScript}</script>`,
    "</head><body>",
    `<iframe title="Page" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${attribute(page)}"></iframe>`,
    "</body></html>",
  ].join("\n")
}

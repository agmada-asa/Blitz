/**
 * Builds the document a lab runs in.
 *
 * A lab's code was written by a model, possibly after reading a document
 * someone else wrote, so it is treated as untrusted. It runs in two nested
 * frames:
 *
 * - The outer frame is ours. It has no permissions beyond running scripts, and
 *   its Content Security Policy forbids every network request and every frame
 *   address. It only passes messages along.
 * - The inner frame holds the kit and the lab. It inherits that policy, has an
 *   origin of its own (so no access to Blitz, its cookies, storage or data),
 *   and cannot even navigate itself to a web address, which a single sandboxed
 *   frame still could and which would carry data out in the URL.
 *
 * Both must be used with `sandbox="allow-scripts"` and nothing more.
 */
import { LAB_CHANNEL, type LabBoot } from "./protocol.ts"

/**
 * What a lab may load: inline code and `data:` or `blob:` media. WebAssembly
 * is for the SQL database. `frame-src 'none'` stops the inner frame leaving.
 */
export const LAB_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ")

/** The pieces of a lab's document that Blitz supplies. */
export type LabKit = {
  /** `public/labs/kit.js`. */
  script: string
  /** `public/labs/kit.css`. */
  styles: string
  /** The app font as a woff2 data URL; a system font is used without it. */
  font?: string
  /** SQLite's script, for labs that use a database. */
  sqlite?: string
}

/** Whether a lab's code uses the SQL database, which is only added when it does. */
export function usesDatabase(code: string): boolean {
  return /\b(?:useDatabase|openDatabase)\b/.test(code)
}

/** Makes a script safe to sit inside a `<script>` element. */
export function inlineScript(code: string): string {
  return code.replace(/<(\/script|script|!--)/gi, "\\x3C$1")
}

/** Writes a value as JSON that can sit inside a `<script>` element. */
function inlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029")
}

/** The start of both documents. The policy comes first, so it governs everything after it. */
const HEAD = [
  "<!doctype html>",
  '<html lang="en"><head>',
  `<meta http-equiv="Content-Security-Policy" content="${LAB_CONTENT_SECURITY_POLICY}">`,
  // Looking up an address's name isn't loading it, so the policy doesn't cover it.
  '<meta http-equiv="x-dns-prefetch-control" content="off">',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
].join("")

/** Builds the document that holds the kit and the lab's own code. */
export function buildLabContent(compiled: string, boot: LabBoot, kit: LabKit): string {
  const font =
    kit.font && /^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/.test(kit.font)
      ? `@font-face{font-family:"Instrument Sans Variable";font-weight:400 700;font-display:block;src:url(${kit.font}) format("woff2")}`
      : ""
  return [
    HEAD,
    `<style>${font}${kit.styles.replace(/<\/style/gi, "<\\/style")}</style>`,
    '</head><body><div id="lab"></div>',
    `<script>window.blitzLabBoot=${inlineJson(boot)}</script>`,
    kit.sqlite ? `<script>${inlineScript(kit.sqlite)}</script>` : "",
    `<script>${kit.script}</script>`,
    `<script>startBlitzLab(function(require,exports,module){${inlineScript(compiled)}\n})</script>`,
    "</body></html>",
  ].join("\n")
}

/**
 * Builds the outer document for a lab's iframe.
 * @param compiled The lab's code from `compileLab`.
 * @param boot Saved progress, scores, theme and whether this is a check run.
 * @param kit The kit's script and styles, and the font.
 * @returns HTML for `srcdoc`, only ever with `sandbox="allow-scripts"`.
 */
export function buildLabDocument(compiled: string, boot: LabBoot, kit: LabKit): string {
  return [
    HEAD,
    "<style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>",
    "</head><body><script>(function(){",
    `var html=${inlineJson(buildLabContent(compiled, boot, kit))};`,
    'var frame=document.createElement("iframe");',
    'frame.setAttribute("sandbox","allow-scripts");frame.title="Lab";frame.srcdoc=html;',
    // Messages go straight through; the host is what checks them.
    'addEventListener("message",function(event){var data=event.data;',
    `if(!data||data.channel!==${JSON.stringify(LAB_CHANNEL)})return;`,
    'if(event.source===frame.contentWindow)parent.postMessage(data,"*");',
    'else if(event.source===parent&&frame.contentWindow)frame.contentWindow.postMessage(data,"*")});',
    "document.body.appendChild(frame)})()</script></body></html>",
  ].join("")
}

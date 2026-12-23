/**
 * Draws Blitz's desktop icons from `app/icon.svg`: the macOS `.icns`, the flat
 * tile Windows and Linux use, and the page Finder shows for a `.blitz` file. Shared by `install-desktop.mjs`, which
 * installs the app on this computer, and `package-mac.mjs`, which builds a
 * disk image to share. No derived image is committed.
 */

import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import sharp from "sharp"

/** The icon as macOS draws it: Apple's 824 px tile on a 1024 px canvas, with a shadow. */
export const MAC_ICON = { tile: 824, shadow: true }
/** The icon as Windows and Linux draw it: a larger tile with no shadow. */
export const FLAT_ICON = { tile: 960, shadow: false }

/**
 * Returns a superellipse path, the continuous curve of a macOS icon's corners
 * that a plain rounded rectangle only approximates.
 * @param {number} center The centre on both axes.
 * @param {number} radius Half the tile's width.
 * @param {number} [exponent] The curve's exponent; 5 is close to Apple's.
 * @param {number} [steps] Points along the outline.
 * @returns {string} An SVG path.
 */
function squirclePath(center, radius, exponent = 5, steps = 360) {
  const points = Array.from({ length: steps }, (_, step) => {
    const angle = (step / steps) * 2 * Math.PI
    /** Moves along one axis, keeping the sign the fractional power would lose. */
    const along = (value) =>
      Math.sign(value) * Math.abs(value) ** (2 / exponent) * radius + center
    return `${along(Math.cos(angle)).toFixed(2)} ${along(Math.sin(angle)).toFixed(2)}`
  })
  return `M${points.join("L")}Z`
}

/** Reads the bolt out of the app icon, without its background. */
function readMark(sourceSvg) {
  return readFileSync(sourceSvg, "utf8")
    .replace(/<svg[^>]*>/, "")
    .replace("</svg>", "")
    .replace(/<rect[^>]*\/>/, "")
}

/**
 * Draws the bolt from `app/icon.svg` on a dark rounded tile, centred on a
 * transparent 1024 px canvas, and returns it as a PNG. macOS wants Apple's
 * icon grid: an 824 px tile with a soft shadow. Windows and Linux draw no
 * shadow and expect the tile to fill most of the canvas. The web icon stays a
 * full square because phones and browsers apply their own mask.
 * @param {string} sourceSvg The app icon.
 * @param {{tile: number, shadow: boolean}} layout The tile's width and whether it casts a shadow.
 * @returns {Promise<Buffer>} A 1024 px PNG.
 */
export async function renderIcon(sourceSvg, { tile, shadow }) {
  const path = squirclePath(512, tile / 2)
  const inset = (1024 - tile) / 2
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000000" flood-opacity="0.3"/>
    </filter>
  </defs>
  <path d="${path}" fill="#0c0c0e"${shadow ? ' filter="url(#shadow)"' : ""}/>
  <path d="${path}" fill="none" stroke="#ffffff" stroke-opacity="0.1" stroke-width="3"/>
  <svg x="${inset}" y="${inset}" width="${tile}" height="${tile}" viewBox="0 0 1000 1000" fill="none">${readMark(sourceSvg)}</svg>
</svg>`)
  )
    .png()
    .toBuffer()
}

/**
 * Draws a `.blitz` file as Finder shows it: a page with a folded corner in the
 * app icon's colours, with its bolt on it.
 * @param {string} sourceSvg The app icon.
 * @returns {Promise<Buffer>} A 1024 px PNG.
 */
export async function renderFileIcon(sourceSvg) {
  const page = "M224 48H596L864 316V912A64 64 0 0 1 800 976H224A64 64 0 0 1 160 912V112A64 64 0 0 1 224 48Z"
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000000" flood-opacity="0.3"/>
    </filter>
  </defs>
  <path d="${page}" fill="#0c0c0e" filter="url(#shadow)"/>
  <path d="${page}" fill="none" stroke="#ffffff" stroke-opacity="0.28" stroke-width="8"/>
  <path d="M596 48V252A64 64 0 0 0 660 316H864Z" fill="#3a3a40"/>
  <svg x="132" y="236" width="760" height="760" viewBox="0 0 1000 1000" fill="none">${readMark(sourceSvg)}</svg>
</svg>`)
  )
    .png()
    .toBuffer()
}

/**
 * Builds an `.icns` from the app icon with sips and iconutil, which ship with
 * macOS.
 * @param {string} sourceSvg The app icon.
 * @param {string} workDirectory A scratch folder.
 * @param {string} name The file name without its extension.
 * @param {(sourceSvg: string) => Promise<Buffer>} [render] Draws it at 1024 px. The app's own icon unless given.
 * @returns {Promise<string>} The `.icns` path.
 * @throws When sips or iconutil fails.
 */
export async function buildIcns(sourceSvg, workDirectory, name, render = (svg) => renderIcon(svg, MAC_ICON)) {
  const sourcePng = join(workDirectory, `${name}.png`)
  writeFileSync(sourcePng, await render(sourceSvg))
  const iconset = join(workDirectory, `${name}.iconset`)
  mkdirSync(iconset, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    for (const [scale, suffix] of [
      [1, ""],
      [2, "@2x"],
    ]) {
      const pixels = String(size * scale)
      execFileSync("sips", [
        "-z",
        pixels,
        pixels,
        sourcePng,
        "--out",
        join(iconset, `icon_${size}x${size}${suffix}.png`),
      ], { stdio: "ignore" })
    }
  }
  const icns = join(workDirectory, `${name}.icns`)
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", icns])
  return icns
}

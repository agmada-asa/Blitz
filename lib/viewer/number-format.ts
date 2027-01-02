/**
 * Shows a spreadsheet's numbers the way the sheet does: dates, percentages,
 * decimal places, grouping and currency signs. Excel stores all of these as a
 * plain number with a format beside it, so 46266 is a date in September.
 * Covers the formats people use; an unusual one falls back to the number.
 */

/** Formats Excel refers to by number without writing them in the file. */
const BUILT_IN: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  14: "d/m/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "d/m/yyyy h:mm",
  37: "#,##0",
  38: "#,##0",
  39: "#,##0.00",
  40: "#,##0.00",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
}

/** Milliseconds in a day. */
const DAY = 86_400_000

/** Names for months and days, in the order dates count them. */
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
]
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

/** The longest format Excel allows. */
const LONGEST_CODE = 255

/** Returns the format for an id, from the file's own or Excel's. */
export function formatCode(id: number, own: ReadonlyMap<number, string>): string {
  const code = own.get(id) ?? BUILT_IN[id] ?? "General"
  return code.length > LONGEST_CODE ? "General" : code
}

/** Removes the parts of a format that aren't placeholders: quoted text, escaped characters, colours and conditions. */
function placeholders(code: string): string {
  return code
    .replace(/"[^"]*"/g, "")
    .replace(/\\./g, "")
    .replace(/[_*]./g, "")
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "")
}

/** Whether a format shows a date or a time. */
export function isDateFormat(code: string): boolean {
  const bare = placeholders(code.split(";")[0])
  return !/general/i.test(bare) && /[ymdhs]/i.test(bare)
}

/** Writes a number without the noise of binary fractions, as Excel's General does. */
export function plainNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value)
  const rounded = Number(value.toPrecision(11))
  return Math.abs(rounded) >= 1e15 || (rounded !== 0 && Math.abs(rounded) < 1e-6)
    ? rounded.toExponential()
    : String(rounded)
}

/** Pads a number to two digits. */
function two(value: number): string {
  return String(value).padStart(2, "0")
}

/** Writes a date or time. */
function showDate(value: number, code: string, since1904: boolean): string {
  // Excel counts a 29 February 1900 that never was, so days before March 1900 are one out.
  const days = since1904 ? value + 1462 : value < 60 ? value + 1 : value
  // A time that is stored a hair short of the minute is that minute.
  const date = new Date(Math.round((days - 25_569) * DAY / 100) * 100)
  if (Number.isNaN(date.getTime())) return plainNumber(value)
  const hours = date.getUTCHours()
  const half = /am\/pm|a\/p/i.test(code)
  const parts = code.split(";")[0].match(
    /"[^"]*"|\\.|\[[^\]]*\]|am\/pm|a\/p|y+|m+|d+|h+|s+(?:\.0+)?|[^ymdhs"\\[]/gi
  )
  let previous = ""
  return (parts ?? [])
    .map((part, index, all) => {
      const kind = part[0].toLowerCase()
      if (part[0] === '"') return part.slice(1, -1)
      if (part[0] === "\\") return part[1]
      if (part[0] === "[") {
        const passed = { h: 24, m: 1_440, s: 86_400 }[part[1]?.toLowerCase() ?? ""]
        if (!passed) return ""
        previous = part[1].toLowerCase()
        return String(Math.floor(value * passed + 1e-6))
      }
      if (/^a(?:m\/pm|\/p)$/i.test(part)) return hours < 12 ? "AM" : "PM"
      if (kind === "m") {
        // `m` is minutes beside hours or seconds, and a month anywhere else.
        const next = all.slice(index + 1).find((other) => /^[ymdhs]/i.test(other))
        const minutes = previous === "h" || next?.[0].toLowerCase() === "s"
        previous = "m"
        if (minutes) return part.length > 1 ? two(date.getUTCMinutes()) : String(date.getUTCMinutes())
        const month = date.getUTCMonth()
        if (part.length === 1) return String(month + 1)
        if (part.length === 2) return two(month + 1)
        return part.length === 3 ? MONTHS[month].slice(0, 3) : MONTHS[month]
      }
      if (!/[ydhs]/.test(kind)) return part
      previous = kind
      if (kind === "y")
        return part.length > 2 ? String(date.getUTCFullYear()) : two(date.getUTCFullYear() % 100)
      if (kind === "d") {
        if (part.length === 1) return String(date.getUTCDate())
        if (part.length === 2) return two(date.getUTCDate())
        const day = DAYS[date.getUTCDay()]
        return part.length === 3 ? day.slice(0, 3) : day
      }
      if (kind === "h") {
        const shown = half ? hours % 12 || 12 : hours
        return part.length > 1 ? two(shown) : String(shown)
      }
      const seconds = two(date.getUTCSeconds())
      const places = part.split(".")[1]?.length ?? 0
      const shown = part.startsWith("ss") || part.startsWith("SS") ? seconds : String(date.getUTCSeconds())
      return places ? `${shown}.${String(date.getUTCMilliseconds()).padStart(3, "0").slice(0, places)}` : shown
    })
    .join("")
    .trim()
}

/** Splits a format into the number's own part and what it writes around it, such as a currency sign or a unit. */
function splitCode(code: string): { before: string; number: string; after: string } {
  /** Reads the text a piece of format writes. */
  function read(piece: string): string {
    return piece
      .replace(/\[\$([^\]-]*)[^\]]*\]/g, '"$1"')
      .replace(/\[[^\]]*\]/g, "")
      .replace(/[_*]./g, "")
      .replace(/"([^"]*)"|\\(.)|([^"\\])/g, (_, quoted, escaped, plain) =>
        quoted ?? escaped ?? (/[-+£$€¥ ()]/.test(plain) ? plain : "")
      )
  }
  // Blanked out at the same length, so a digit in a unit isn't taken for a place.
  const places = code.replace(/"[^"]*"|\\.|[_*].|\[[^\]]*\]/g, (written) => "\u0000".repeat(written.length))
  const first = places.search(/\.?[#0?]/)
  if (first < 0) return { before: "", number: "", after: "" }
  const last = Math.max(places.lastIndexOf("#"), places.lastIndexOf("0"), places.lastIndexOf("?"))
  // Commas after the last place belong to the number: each one divides it by a thousand.
  const end = last + 1 + (/^,*/.exec(places.slice(last + 1))?.[0].length ?? 0)
  return { before: read(code.slice(0, first)), number: places.slice(first, end), after: read(code.slice(end)) }
}

/** The formats for a number this follows: places with commas and a point, and powers of ten. */
const FOLLOWED = /^(?:[#0?][#0?,]*)?(?:\.[#0?,]*)?(?:E[+-]0+)?$/i

/** A condition on a part of a format, such as `[>=1000]`. */
const CONDITION = /\[\s*(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?)\s*\]/

/** Whether a number meets a condition. */
function meets(value: number, sign: string, limit: number): boolean {
  if (sign === "<") return value < limit
  if (sign === "<=") return value <= limit
  if (sign === ">") return value > limit
  if (sign === ">=") return value >= limit
  return sign === "=" ? value === limit : value !== limit
}

/**
 * Picks the part of a format for a number: by its conditions when it has any,
 * and otherwise a part of its own for a negative one.
 * @returns The part and whether it stands for the minus sign too, or nothing when there is no telling.
 */
function partFor(value: number, parts: string[]): { part: string; signed: boolean } | undefined {
  if (!parts.some((part) => CONDITION.test(part))) {
    const signed = value < 0 && parts.length > 1 && Boolean(parts[1].trim())
    return { part: signed ? parts[1] : parts[0], signed }
  }
  // Excel's rules for the minus sign depend on the condition.
  if (value < 0) return undefined
  const part = parts.slice(0, 3).find((each) => {
    const found = CONDITION.exec(each)
    return !found || meets(value, found[1], Number(found[2]))
  })
  return part === undefined ? undefined : { part, signed: false }
}

/**
 * Writes a cell's number as its format says.
 * @param since1904 Whether the workbook counts days from 1904, as old Mac ones do.
 */
export function formatNumber(value: number, code: string, since1904 = false): string {
  if (isDateFormat(code)) return showDate(value, code, since1904)
  const chosen = partFor(value, code.split(";"))
  if (!chosen) return plainNumber(value)
  const { part: section, signed: negative } = chosen
  const bare = placeholders(section)
  if (/general|@/i.test(bare) || !/[#0?]/.test(bare)) return plainNumber(value)
  const { before, number, after } = splitCode(section)
  // Fractions, phone numbers and the like. A number with nothing beside it is never wrong.
  if (!FOLLOWED.test(number)) return plainNumber(value)
  const amount = negative ? Math.abs(value) : value
  const percent = bare.includes("%")
  const thousands = [...number.matchAll(/[#0?](,+)(?![#0?,])/g)].reduce((total, [, commas]) => total + commas.length, 0)
  const shown = (percent ? amount * 100 : amount) / 1_000 ** thousands
  const [whole, fraction = ""] = number.replace(/,/g, "").split(/E/i)[0].split(".")
  const least = (fraction.match(/0/g) ?? []).length
  const power = /E[+-]/i.test(number)
  const text = power
    ? shown.toExponential(least).replace(/e([+-])(\d)$/, "E$10$2").replace("e", "E")
    : shown.toLocaleString("en-GB", {
        // An ID of `00000` keeps the noughts in front.
        minimumIntegerDigits: Math.min(21, Math.max(1, (whole.match(/0/g) ?? []).length)),
        minimumFractionDigits: Math.min(20, least),
        maximumFractionDigits: Math.min(20, fraction.length),
        useGrouping: /[#0?],[#0?]/.test(number),
      })
  const sign = text.startsWith("-") ? "-" : ""
  return `${sign}${before}${text.slice(sign.length)}${percent ? "%" : ""}${power ? "" : after}`.trim()
}

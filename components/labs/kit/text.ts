/**
 * Compares short written answers for the lab kit. It is apart from the kit's
 * other helpers because it needs no page, so tests can run it.
 */

/** Different ways of writing one symbol, and the one they are compared as. */
const SAME_SYMBOL: Readonly<Record<string, string>> = {
  "−": "-",
  "–": "-",
  "‐": "-",
  "‑": "-",
  "≥": ">=",
  "≤": "<=",
  "≠": "!=",
  "×": "*",
  "÷": "/",
  "♯": "#",
  "’": "'",
  "‘": "'",
  "“": '"',
  "”": '"',
}

/**
 * Reduces a short answer to what matters for comparing it. Punctuation that
 * only sets out words goes; a symbol that carries meaning (a minus, `<`, `#`,
 * `£`, a decimal point) stays.
 */
function plain(text: string): string {
  let result = text
    .normalize("NFC")
    .replace(/[−–‐‑≥≤≠×÷♯’‘“”]/g, (symbol) => SAME_SYMBOL[symbol])
    .normalize("NFD")
    // Only where a mark is an accent. In kana or Hindi, for one, it makes another letter.
    .replace(/([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase()
    // "don't" and "students'", but not the dash in "f'".
    .replace(/(?<=\p{L})'(?=\p{L})|(?<=\p{L}{2})'/gu, "")
    .replace(/(?<![\p{L}\p{N})])'|"/gu, "")
    // The point in "3.14" and ".5" stays, and the ones in "U.S." go.
    .replace(/\.(?!\d)/g, "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    // A hyphen joining words, or a word and a number, is a space; between single letters or numbers it is a minus.
    .replace(/(?<=\p{L}{2})-(?=[\p{L}\p{N}])|(?<=\p{L})-(?=\p{L}{2})/gu, " ")
    .replace(/[,;?…—]|:(?!\d)|(?<![\p{N})])!(?!=)/gu, " ")
  // Brackets group things in maths and set words aside in prose.
  if (!/[\d=+*/^<>]/.test(result)) result = result.replace(/[()[\]{}]/g, " ")
  return result
    .replace(/\s*([^\p{L}\p{N}\s])\s*/gu, "$1")
    .replace(/\s+/g, " ")
    .trim()
}

/** See `sameText` in `lib/labs/api.d.ts`. */
export function sameText(a: string, b: string): boolean {
  return plain(a) === plain(b)
}

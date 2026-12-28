/** Changes the text of a field as if it had been typed, so that Undo takes the change out again. */

/**
 * Replaces part of a field's text, leaving the cursor after what was put in.
 * The field fires its usual input event, so whatever holds its value hears of it.
 *
 * @param from - Where the part starts, and `to` where it ends; the same for neither.
 * @param text - What takes its place. It must fit the field's `maxLength`, or the end of it is lost.
 */
export function replaceInField(field: HTMLTextAreaElement, from: number, to: number, text: string): void {
  field.focus()
  field.setSelectionRange(from, to)
  // The only way to change a field and keep its undo history. It doesn't take an empty text.
  if (text ? document.execCommand("insertText", false, text) : from === to || document.execCommand("delete")) return
  field.setRangeText(text, from, to, "end")
  field.dispatchEvent(new Event("input", { bubbles: true }))
}

/**
 * Scrolls a field just far enough to show the line its cursor is on. A browser
 * does this for a key it handles itself, but not for a line break put in by a script.
 */
function showCursor(field: HTMLTextAreaElement): void {
  if (field.scrollHeight <= field.clientHeight) return
  // The text up to the cursor, in a field of the same width, ends on the cursor's line.
  const measure = field.cloneNode() as HTMLTextAreaElement
  measure.removeAttribute("id")
  measure.value = field.value.slice(0, field.selectionStart)
  measure.style.cssText = `position:absolute;visibility:hidden;box-sizing:border-box;width:${field.offsetWidth}px;height:0;min-height:0`
  field.after(measure)
  const bottom = measure.scrollHeight
  const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(field)
  measure.remove()
  const top = bottom - parseFloat(lineHeight) - parseFloat(paddingTop) - parseFloat(paddingBottom)
  if (bottom > field.scrollTop + field.clientHeight) field.scrollTop = bottom - field.clientHeight
  else if (top < field.scrollTop) field.scrollTop = top
}

/** Changes a field to a new text and cursor, touching only the part that differs, and shows the cursor. */
export function editField(field: HTMLTextAreaElement, edit: { text: string; cursor: number }): void {
  const { value } = field
  const { text, cursor } = edit
  const shorter = Math.min(value.length, text.length)
  let start = 0
  while (start < shorter && value[start] === text[start]) start += 1
  let end = 0
  while (end < shorter - start && value.at(-1 - end) === text.at(-1 - end)) end += 1
  replaceInField(field, start, value.length - end, text.slice(start, text.length - end))
  field.setSelectionRange(cursor, cursor)
  showCursor(field)
}

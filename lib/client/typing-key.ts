/** Tells a key that writes something from a shortcut, a control key, or part of an input method's word. */

/** The parts of a key press that decide it. */
type KeyPress = Pick<
  KeyboardEvent,
  "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing" | "keyCode"
>

/**
 * Whether a key press is the start of something typed. Space isn't, since it
 * scrolls the page, and neither is a key an input method is still turning into
 * a character, which would be lost.
 */
export function startsTyping(event: KeyPress): boolean {
  // Safari marks an input method's keys only with this key code.
  if (event.isComposing || event.keyCode === 229) return false
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  // Named keys, such as Enter and Dead, are longer. A character can be two units long.
  return [...event.key].length === 1 && event.key !== " "
}

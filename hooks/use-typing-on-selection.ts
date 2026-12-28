"use client"

/**
 * Lets the learner select a passage and just start typing about it, in place of
 * pressing the button beside the selection. Chat replies start an annotation
 * this way, and lessons a question to Ask Blitz.
 */

import { useEffect, useEffectEvent } from "react"

import { startsTyping } from "@/lib/client/typing-key"

/** What has the focus keeps its own keys: typing there isn't about the selection. */
const TAKES_KEYS =
  "input, textarea, select, button, a[href], summary, iframe, [contenteditable]:not([contenteditable='false']), [role='button'], [role='link'], [role='menu'], [role='menuitem'], [role='tab'], [role='option'], [role='textbox'], [role='combobox'], [role='checkbox'], [role='radio'], [role='switch'], [role='slider']"

/**
 * Calls back with the first character typed while a passage is selected.
 *
 * The key goes no further, so neither it nor the page's single-letter shortcuts
 * (`D` for the theme, `N` for the next section) act on it as well. `onType` must
 * put the character in a field and focus it before the next key arrives.
 *
 * @param selected - Whether a passage that can be written about is selected.
 * @param onType - Starts the writing with the character typed.
 */
export function useTypingOnSelection(
  selected: boolean,
  onType: (character: string) => void
): void {
  const type = useEffectEvent(onType)
  useEffect(() => {
    if (!selected) return
    /** Takes the first character, unless a control has the focus. */
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !startsTyping(event)) return
      if (document.activeElement?.matches(TAKES_KEYS)) return
      event.preventDefault()
      // The shortcuts listen on the window, which comes after the document.
      event.stopPropagation()
      type(event.key)
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [selected])
}

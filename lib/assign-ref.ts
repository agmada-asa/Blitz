/** Lets a component keep its own ref to an element whose ref also belongs to its caller. */

import type { Ref } from "react"

/**
 * Hands an element to a ref of either kind.
 * @param ref The caller's ref, if it gave one.
 * @param element The element, or null as it goes.
 * @returns What a ref function returned, for React to call as the element goes.
 */
export function assignRef<Element>(ref: Ref<Element> | undefined, element: Element | null) {
  if (typeof ref === "function") return ref(element)
  if (ref) ref.current = element
}

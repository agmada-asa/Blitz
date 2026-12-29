"use client"

/**
 * Carries something from one place to another as the page around it changes:
 * the open tab's background to the next tab, or a project's name from its card
 * to its page. Give both the same name; whichever arrives starts from where the
 * other just was.
 */

import { useLayoutEffect, useRef, type RefObject } from "react"

import { usePanelShown } from "@/components/motion/panel-shown"
import { carryFrom, listCarriable, rememberPlace, type CarryStyle } from "@/lib/client/motion"

/**
 * @param name What is being carried. Leave it out to stay put.
 * @param how How it moves.
 * @returns The ref of the element that moves.
 */
export function useCarried<Element extends HTMLElement>(
  name: string | undefined,
  how: CarryStyle = "travel"
): RefObject<Element | null> {
  const ref = useRef<Element>(null)
  const shown = usePanelShown()
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !name || !shown) return
    let current = true
    let arrived = false
    // After the rest of this change has been laid out and the new page has
    // scrolled to its place, but still before anything is painted.
    queueMicrotask(() => {
      if (!current) return
      arrived = true
      carryFrom(name, element, how)
    })
    const unlist = listCarriable(name, element)
    return () => {
      current = false
      unlist()
      // React runs this before it takes the element off the page. In
      // development it also runs once straight after the first time, when the
      // place it came from is still waiting to be used.
      if (arrived) rememberPlace(name, element)
    }
  }, [name, how, shown])
  return ref
}

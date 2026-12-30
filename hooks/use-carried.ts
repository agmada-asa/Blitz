"use client"

/**
 * Carries something from one place to another as what is around it changes: the
 * open tab's background to the next tab. Give both the same name; whichever
 * arrives starts from where the other just was. Only for something in a part
 * that holds still, such as a header or the navigation: inside a page that is
 * sliding in, it would move against the page.
 */

import { useLayoutEffect, useRef, type RefObject } from "react"

import { usePanelShown } from "@/components/motion/panel-shown"
import { carryFrom, listCarriable, rememberPlace } from "@/lib/client/motion"

/**
 * @param name What is being carried.
 * @returns The ref of the element that moves.
 */
export function useCarried<Element extends HTMLElement>(name: string): RefObject<Element | null> {
  const ref = useRef<Element>(null)
  const shown = usePanelShown()
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !shown) return
    let current = true
    let arrived = false
    // After the rest of this change has been laid out and the new page has
    // scrolled to its place, but still before anything is painted.
    queueMicrotask(() => {
      if (!current) return
      arrived = true
      carryFrom(name, element)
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
  }, [name, shown])
  return ref
}

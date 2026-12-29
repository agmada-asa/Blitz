"use client"

/**
 * A list whose rows open as they are added and close as they are removed, so
 * the ones below glide instead of jumping. It watches the list itself, so the
 * code that draws the rows doesn't have to keep a deleted one around: the row
 * that closes is a copy.
 */

import { useLayoutEffect, useRef, type ComponentProps } from "react"

import { play } from "@/lib/client/motion"

/** More changes than this at once is another list, not something done to this one. */
const MAX_CHANGES = 2

/** Marks a copy that is closing. */
const LEAVING = "data-leaving"

/** A row with no height, for opening from or closing to. */
const CLOSED: Keyframe = { height: "0px", minHeight: "0px", paddingBlock: "0px", opacity: 0 }

/** Opens a row that has just been added. */
function openRow(row: HTMLElement): void {
  const height = row.offsetHeight
  if (!height) return
  row.style.overflow = "clip"
  const opening = play(row, [CLOSED, { height: `${height}px` }], { duration: 380 })
  /** Lets menus and focus rings show outside the row again. */
  const done = () => row.style.removeProperty("overflow")
  if (opening) opening.onfinish = opening.oncancel = done
  else done()
}

/** Closes a copy of a row that has just been removed, where it was. */
function closeRow(list: HTMLElement, row: HTMLElement, height: number, before: Node | null): void {
  const copy = row.cloneNode(true) as HTMLElement
  copy.setAttribute(LEAVING, "")
  copy.setAttribute("aria-hidden", "true")
  copy.inert = true
  copy.classList.add("leaving-copy")
  copy.style.overflow = "clip"
  list.insertBefore(copy, before?.parentNode === list ? before : null)
  const closing = play(copy, [{ height: `${height}px` }, CLOSED], { duration: 300 })
  if (closing) closing.onfinish = closing.oncancel = () => copy.remove()
  else copy.remove()
}

/**
 * Renders the list, taking the same props as a `ul`. Its rows must be its own children.
 * @param ordered Makes it an `ol`, for rows with a set order.
 */
export function LiveList({ ordered = false, ...props }: ComponentProps<"ul"> & { ordered?: boolean }) {
  // Both take the same props; only the tag differs.
  const List = (ordered ? "ol" : "ul") as "ul"
  const ref = useRef<HTMLUListElement>(null)

  useLayoutEffect(() => {
    const list = ref.current
    if (!list || typeof MutationObserver !== "function") return
    /** Each row's height while it was there, for closing it once it has gone. */
    const heights = new WeakMap<Node, number>()
    /** Notes every row's height. */
    const measure = () => {
      for (const row of list.children)
        if (row instanceof HTMLElement && !row.hasAttribute(LEAVING)) heights.set(row, row.offsetHeight)
    }
    // Runs after the rows change and before they are painted.
    const observer = new MutationObserver((changes) => {
      const added: HTMLElement[] = []
      const removed: { row: HTMLElement; before: Node | null }[] = []
      for (const { addedNodes, removedNodes, nextSibling } of changes) {
        for (const node of addedNodes)
          if (node instanceof HTMLElement && !node.hasAttribute(LEAVING)) added.push(node)
        for (const node of removedNodes)
          if (node instanceof HTMLElement && !node.hasAttribute(LEAVING)) removed.push({ row: node, before: nextSibling })
      }
      // A row that only moved was taken out and put back.
      const opened = added.filter((row) => row.parentNode === list && !removed.some((gone) => gone.row === row))
      const closed = removed.filter(({ row }) => !row.isConnected)
      if (opened.length + closed.length <= MAX_CHANGES) {
        for (const { row, before } of closed) {
          const height = heights.get(row)
          if (height && list.offsetParent) closeRow(list, row, height, before)
        }
        opened.forEach(openRow)
      }
      measure()
      // The copies are this list's own doing.
      observer.takeRecords()
    })
    observer.observe(list, { childList: true })
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : undefined
    resized?.observe(list)
    measure()
    return () => {
      observer.disconnect()
      resized?.disconnect()
      list.querySelectorAll(`:scope > [${LEAVING}]`).forEach((copy) => copy.remove())
    }
  }, [])

  return <List ref={ref} {...props} />
}

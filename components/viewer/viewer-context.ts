"use client"

/**
 * What every view of a file needs to know about where it is: what covers its
 * edges, whether it is beside something else, and where in the file to open.
 * `file-viewer.tsx` provides it, and the page around it holds the controls, so
 * a menu outside the file can zoom it.
 */

import { createContext, useContext, useState, useSyncExternalStore } from "react"

/** What the view on screen lets its controls do. */
export type ViewerHandle = {
  /** Zooms to a scale about the middle, where 1 is the size the file opens at. */
  zoomTo: (scale: number) => void
  /** Goes to a page, from 1. Left out by a view without pages. */
  openPage?: (page: number) => void
  /** How many pages there are to go to. */
  pages?: number
  /** Leaves all the pages for one of them. Returns false when they weren't showing. */
  back?: () => boolean
}

/** How much one press of a zoom button changes the size. */
const STEP = 1.25

/** Joins a file's view to the controls around it. Make one with {@link useViewerControls}. */
export class ViewerControls {
  private handle: ViewerHandle | null = null
  private state = { scale: 1, pages: 0, ready: false }
  private exact = 1
  private readonly listeners = new Set<() => void>()
  private reached: { visit: number; page: number } | null = null

  /** Calls back when the size or the view changes. */
  readonly subscribe = (run: () => void): (() => void) => {
    this.listeners.add(run)
    return () => this.listeners.delete(run)
  }

  /** What the controls show now. */
  readonly read = () => this.state

  /** The size the view is at exactly. What `read` gives only changes with the percentage. */
  get scale(): number {
    return this.exact
  }

  /** Takes over the controls for a view. Returns how to give them up. */
  attach(handle: ViewerHandle): () => void {
    this.handle = handle
    this.exact = 1
    this.change({ scale: 1, pages: handle.pages ?? 0, ready: true })
    return () => {
      if (this.handle !== handle) return
      this.handle = null
      this.change({ scale: 1, pages: 0, ready: false })
    }
  }

  /** Notes the size the view is at. */
  scaled(scale: number): void {
    this.exact = scale
    if (Math.round(scale * 100) !== Math.round(this.state.scale * 100)) this.change({ ...this.state, scale })
  }

  /** Zooms in or out by a step, or back to the size it opened at. */
  zoom(way: 1 | -1 | 0): void {
    this.handle?.zoomTo(way === 0 ? 1 : this.exact * (way === 1 ? STEP : 1 / STEP))
  }

  /** Goes to a page, from 1. */
  openPage(page: number): void {
    this.handle?.openPage?.(page)
  }

  /** Notes the page being read, from 1, for when the pages are put away and shown again. */
  reading(visit: number | undefined, page: number): void {
    if (visit !== undefined) this.reached = { visit, page }
  }

  /** The page last read in a visit, from 1. */
  pageLeft(visit: number | undefined): number | undefined {
    return this.reached && this.reached.visit === visit ? this.reached.page : undefined
  }

  /** Leaves all the pages for one of them. Returns false when they weren't showing. */
  back(): boolean {
    return this.handle?.back?.() ?? false
  }

  private change(state: typeof this.state): void {
    this.state = state
    for (const run of this.listeners) run()
  }
}

/** Makes the controls for one file. */
export function useViewerControls(): ViewerControls {
  return useState(() => new ViewerControls())[0]
}

/** Before there is a view, as on the server. */
const NOTHING = { scale: 1, pages: 0, ready: false }

/** Follows what a file's controls show. */
export function useViewerState(controls: ViewerControls): { scale: number; pages: number; ready: boolean } {
  return useSyncExternalStore(controls.subscribe, controls.read, () => NOTHING)
}

/** Where in a file to open. */
export type ViewerPlace = {
  /** The page or slide, from 1. */
  page?: number
  /** A cited passage, which is marked. */
  quote?: string
  /** What was searched for, which is lit up. */
  words?: string
  /** Numbers the links that led here. Within one, pages shown again open where they were left. */
  visit?: number
}

/** What a view knows about its surroundings. */
export type ViewerRoom = {
  controls: ViewerControls
  place: ViewerPlace
  /** How far in from the top and bottom something lies over the file, in pixels. */
  top: number
  bottom: number
  /** Whether it is beside something else, such as a chat. */
  narrow: boolean
  /** Whether the window is a phone's. */
  phone: boolean
  /** One tap of a finger on the file. */
  onTap: () => void
  /** Whether the cited passage was found in the file, once that is known. */
  onQuote: (found: boolean) => void
}

export const ViewerRoomContext = createContext<ViewerRoom | null>(null)

/** Reads what surrounds a view. */
export function useViewerRoom(): ViewerRoom {
  const room = useContext(ViewerRoomContext)
  if (!room) throw new Error("A view of a file must be inside FileViewer")
  return room
}

/** How long a phone's bars take to go and come back, in milliseconds. `app/viewer.css` has it too. */
export const BARS_MS = 280

/** Matches the window the app's phone layout is for. */
const PHONE = "(width < 48rem)"

/** Follows the window across a phone's width. */
function followPhone(run: () => void): () => void {
  const media = window.matchMedia(PHONE)
  media.addEventListener("change", run)
  return () => media.removeEventListener("change", run)
}

/** Whether the window is a phone's. */
export function usePhone(): boolean {
  return useSyncExternalStore(followPhone, () => window.matchMedia(PHONE).matches, () => false)
}

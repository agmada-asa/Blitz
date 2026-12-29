"use client"

/**
 * Keeps a failure inside search from taking the page with it. Search is drawn
 * over every page, above the app's own recovery screen.
 */

import { Component, type ReactNode } from "react"

/** Draws something, or `fallback` in its place once it has failed. */
export class SearchBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  /** Notes that something inside failed. */
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  /** Draws what is inside, or the fallback. */
  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

"use client"

/** Creates the browser Convex client and reports missing runtime configuration. */

import type { ReactNode } from "react"
import { ConvexProvider, ConvexReactClient } from "convex/react"

import { ConnectionNotice } from "@/components/connection-notice"
import { api } from "@/convex/_generated/api"
import { resolveBrowserConvexUrl } from "@/lib/client/convex-url"
import { keepRecentQueries } from "@/lib/client/keep-queries"
import {
  onPageReturn,
  returnAwareSockets,
} from "@/lib/client/reconnect-on-return"
import { retryBusyQueries } from "@/lib/client/retry-queries"

/** Public deployment URL supplied by local or hosted Convex configuration. */
const configuredConvexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
const convexUrl = configuredConvexUrl
  ? resolveBrowserConvexUrl(
      configuredConvexUrl,
      typeof window === "undefined" ? undefined : window.location.hostname,
      typeof window !== "undefined" && window.location.protocol === "https:"
        ? window.location.origin
        : undefined
    )
  : undefined
const convexClient = convexUrl ? createConvexClient(convexUrl) : null
if (convexClient && typeof window !== "undefined") {
  // A busy moment must not replace the page. First, so kept queries have it too.
  retryBusyQueries(convexClient)
  // Pages left a moment ago stay subscribed, so going back needs no load.
  keepRecentQueries(convexClient)
}

/**
 * Makes the client. In a browser it also checks the connection each time the
 * page comes back, so a phone that wakes to a dead one doesn't stay out of date.
 *
 * @param url The deployment to connect to.
 */
function createConvexClient(url: string): ConvexReactClient {
  if (typeof window === "undefined") return new ConvexReactClient(url)
  const sockets = returnAwareSockets(window.WebSocket)
  const client = new ConvexReactClient(url, {
    webSocketConstructor: sockets.WebSocket,
  })
  onPageReturn(
    () =>
      sockets.check(() =>
        client
          .watchQuery(api.settings.ping, { nonce: Date.now() })
          .onUpdate(() => {})
      ),
    { window, document }
  )
  return client
}

/** Children rendered within the configured Convex context. */
type ConvexClientProviderProps = {
  children: ReactNode
}

/** Provides the shared Convex client and its connection notice without requiring auth. */
export function ConvexClientProvider({ children }: ConvexClientProviderProps) {
  if (!convexClient) {
    return (
      <div role="alert">
        Convex is not configured. Set NEXT_PUBLIC_CONVEX_URL in .env.local and
        restart the development server.
      </div>
    )
  }

  return (
    <ConvexProvider client={convexClient}>
      {children}
      <ConnectionNotice />
    </ConvexProvider>
  )
}

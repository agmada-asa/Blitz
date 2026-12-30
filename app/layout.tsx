/**
 * Defines the root document, global providers, fonts, shared application
 * shell, search, the first-run walkthrough, each version's What's new tour, the
 * handoff of links to the desktop app, and the notice that Blitz has updated.
 */

import type { Metadata } from "next"
import "@fontsource-variable/instrument-sans"
import "katex/dist/katex.min.css"
import "./globals.css"
import { AppShell } from "@/components/app-shell"
import { ConvexClientProvider } from "@/components/convex-client-provider"
import { ThemeProvider } from "@/components/theme-provider"
import { BackgroundNotices } from "@/components/background-notices"
import { DesktopHandoff } from "@/components/desktop-handoff"
import { NotificationProvider } from "@/components/notifications/notification-provider"
import { SearchProvider } from "@/components/search/search-provider"
import { ShareHost } from "@/components/share/share-host"
import { UpdateNotice } from "@/components/update-notice"
import { SpeechProvider } from "@/components/voice/speech-setup"
import { WalkthroughProvider } from "@/components/walkthrough"
import { WhatsNewProvider } from "@/components/whats-new"
import { DEFAULT_NAVIGATION, NAVIGATION_SCRIPT } from "@/lib/navigation-style"
import { DEFAULT_PANELS, PANELS_SCRIPT } from "@/lib/panel-style"

/** Default metadata used for Blitz routes. */
export const metadata: Metadata = {
  title: "Blitz | Learn at speed",
  description: "Turn your study material into a focused learning feed.",
}

/** Applies a saved accent before the first paint on a full page load. */
const accentBootstrapScript =
  '(function(){try{var a=localStorage.getItem("blitz-accent");if(["red","orange","yellow","green","blue","indigo","violet"].indexOf(a)!==-1)document.documentElement.setAttribute("data-accent",a)}catch(e){}})()'

/** Wraps every route with theme, Convex, and navigation providers. */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="en"
      data-accent="blue"
      data-navigation={DEFAULT_NAVIGATION}
      data-panels={DEFAULT_PANELS}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: accentBootstrapScript }} />
        <script dangerouslySetInnerHTML={{ __html: NAVIGATION_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: PANELS_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>
          <ConvexClientProvider>
            <BackgroundNotices>
              <NotificationProvider>
                <WalkthroughProvider>
                  <SpeechProvider>
                    <SearchProvider>
                      <WhatsNewProvider>
                        <AppShell>{children}</AppShell>
                      </WhatsNewProvider>
                    </SearchProvider>
                  </SpeechProvider>
                </WalkthroughProvider>
                <DesktopHandoff />
                <ShareHost />
                <UpdateNotice />
              </NotificationProvider>
            </BackgroundNotices>
          </ConvexClientProvider>
        </ThemeProvider>
      </body>
    </html>
  )
}

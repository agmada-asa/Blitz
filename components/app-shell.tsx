"use client"

/** Provides responsive project navigation around every Blitz route. */

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Chat01Icon,
  LibraryBigIcon,
  Notification02Icon,
  Search01Icon,
  Settings02Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react"
import type { ReactNode } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { SlidingPill } from "@/components/motion/sliding-pill"
import { useNotifications } from "@/components/notifications/notification-provider"
import { useSearchControls } from "@/components/search/search-provider"
import { fillsPhone, isStudyRoute } from "@/lib/study-routes"
import { cn } from "@/lib/utils"

/** Content rendered inside the shared shell. */
type AppShellProps = { children: ReactNode }
/** One route-aware navigation destination. */
type NavLink = {
  href: string
  label: string
  icon: IconSvgElement
  active: boolean
  count?: number
}

/**
 * Renders the navigation rail on a computer and the bottom bar on a phone. The
 * bottom bar steps aside while studying, where the page's own buttons sit.
 */
export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname()
  const { unreadCount } = useNotifications()
  const studying = isStudyRoute(pathname)
  const isFullHeightMobileRoute = studying || fillsPhone(pathname)
  // The Library is the start page; Review is reached from its Today panel.
  const library: NavLink = {
    href: "/",
    label: "Library",
    icon: LibraryBigIcon,
    active: pathname === "/" || pathname === "/review" || pathname.startsWith("/projects/"),
  }
  const links: NavLink[] = [
    {
      href: "/chat",
      label: "Chat",
      icon: Chat01Icon,
      active: pathname === "/chat",
    },
    {
      href: "/notifications",
      label: "Notifications",
      icon: Notification02Icon,
      active: pathname === "/notifications" || pathname === "/activity",
      count: unreadCount,
    },
    {
      href: "/settings",
      label: "Settings",
      icon: Settings02Icon,
      active: pathname === "/settings" || pathname === "/guide",
    },
  ]

  return (
    <div className="min-h-svh bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[76px] flex-col border-r border-border/70 bg-background px-3 py-3 md:flex">
        <Link
          href="/"
          aria-label="Blitz home"
          title="Blitz home"
          className="mb-4 flex h-12 shrink-0 items-center justify-center rounded-xl text-foreground transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <BlitzLogo size={28} className="shrink-0" />
        </Link>
        <nav aria-label="Primary navigation" className="flex flex-col gap-1">
          <NavItem {...library} />
          <SearchNavItem />
          {links.map((link) => (
            <NavItem key={link.label} {...link} />
          ))}
        </nav>
      </aside>

      <div
        className={cn(
          isFullHeightMobileRoute ? "pb-0" : "pb-[calc(84px+env(safe-area-inset-bottom))]",
          // Clipped, or a page sliding in would widen a phone's screen for a moment.
          "min-w-0 overflow-x-clip md:ml-[76px] md:pb-0"
        )}
      >
        {children}
      </div>
      <nav
        data-app-bar=""
        aria-label="Primary navigation"
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 grid h-[calc(68px+env(safe-area-inset-bottom))] grid-cols-5 border-t border-border/70 bg-background/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden",
          studying && "hidden"
        )}
      >
        <NavItem {...library} mobile />
        <SearchNavItem mobile />
        {links.map((link) => (
          <NavItem key={link.label} {...link} mobile />
        ))}
      </nav>
    </div>
  )
}

/** The look shared by everything in the rail and the bottom bar. */
function navItemClass(mobile: boolean | undefined, active = false): string {
  return cn(
    "relative isolate flex min-h-12 items-center justify-center rounded-xl text-muted-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
    mobile && "my-2 h-12",
    active ? "text-brand" : "hover:bg-muted hover:text-foreground"
  )
}

/** Renders the button that opens search, beside the links but going nowhere. */
function SearchNavItem({ mobile }: { mobile?: boolean }) {
  const { open } = useSearchControls()
  return (
    <button
      type="button"
      title="Search"
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      onClick={() => open()}
      className={cn(navItemClass(mobile), "cursor-pointer")}
    >
      <HugeiconsIcon icon={Search01Icon} size={mobile ? 24 : 21} strokeWidth={1.8} />
      <span className="sr-only">Search</span>
    </button>
  )
}

/** Renders one navigation link as an icon with its name for screen readers and on hover. */
function NavItem({ href, label, icon, active, count, mobile }: NavLink & { mobile?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      title={label}
      className={navItemClass(mobile, active)}
    >
      {active ? (
        <SlidingPill group={mobile ? "app-bar" : "app-rail"} className="rounded-xl bg-brand/10" />
      ) : null}
      <HugeiconsIcon icon={icon} size={mobile ? 24 : 21} strokeWidth={active ? 2 : 1.8} />
      <span className="sr-only">{label}</span>
      {count ? (
        <span
          aria-label={`${count} unread`}
          className="absolute flex min-w-4 translate-x-2.5 -translate-y-2.5 items-center justify-center rounded-full bg-brand px-1 text-[10px] leading-4 font-semibold text-brand-foreground"
        >
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </Link>
  )
}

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
import { LogoMenu } from "@/components/logo-menu"
import { SlidingPill } from "@/components/motion/sliding-pill"
import { useNavigationStyle } from "@/components/navigation-style"
import { useNotifications } from "@/components/notifications/notification-provider"
import { usePanelStyle } from "@/components/panel-style"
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
 * Where a set of navigation is: the sidebar or the logo's menu on a computer,
 * or the bar at the bottom of a phone.
 */
type NavPlace = "sidebar" | "menu" | "bar"

/**
 * Renders the navigation as the learner chose it on a computer, and as the
 * bottom bar on a phone. The bottom bar steps aside while studying, where the
 * page's own buttons sit. Both of a computer's styles are on the page and the
 * stylesheet shows one, so a saved choice is there from the first paint.
 */
export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname()
  const { unreadCount } = useNotifications()
  const navigation = useNavigationStyle()
  // Read for the whole app, so a choice made in another window changes this one's panels.
  usePanelStyle()
  const studying = isStudyRoute(pathname)
  const isFullHeightMobileRoute = studying || fillsPhone(pathname)
  const links: NavLink[] = [
    // The Library is the start page; Review is reached from its Today panel.
    {
      href: "/",
      label: "Library",
      icon: LibraryBigIcon,
      active: pathname === "/" || pathname === "/review" || pathname.startsWith("/projects/"),
    },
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
  /** Draws search and the links for one place. */
  const items = (place: NavPlace) => (
    <>
      <SearchNavItem place={place} />
      {links.map((link) => (
        <NavItem key={link.label} {...link} place={place} />
      ))}
    </>
  )

  return (
    <div className="min-h-[calc(100svh-var(--window-strip))] bg-background text-foreground">
      {/* The window's buttons go here in the Mac app, level with the page's header. */}
      <div data-window-drag="" className="fixed top-0 left-0 z-40 hidden h-19 w-19 nav-sidebar:block">
        <Link
          href="/"
          aria-label="Blitz home"
          title="Blitz home"
          className="absolute top-4.25 left-5.5 grid size-11 place-items-center rounded-full transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none window-buttons:hidden"
        >
          <BlitzLogo size={28} />
        </Link>
      </div>
      <aside className="fixed top-20 left-3 z-40 hidden w-16 rounded-full p-2 nav-sidebar:block nav-sidebar:floating">
        <nav aria-label="Primary navigation" className="flex flex-col gap-1">
          {items("sidebar")}
        </nav>
      </aside>
      <LogoMenu inUse={navigation === "menu"} unread={unreadCount > 0}>
        {items("menu")}
      </LogoMenu>

      <div
        className={cn(
          isFullHeightMobileRoute ? "pb-0" : "pb-[calc(84px+env(safe-area-inset-bottom))]",
          // Clipped, or a page sliding in would widen a phone's screen for a moment.
          "min-w-0 overflow-x-clip md:pb-0 nav-sidebar:ml-19"
        )}
      >
        {children}
      </div>
      {/* Keeps the logo, and the top of its open menu, from moving the window as the header behind them does.
          On a Mac the menu's top row does move it, beside the window's buttons. */}
      <div
        aria-hidden="true"
        data-window-press=""
        className="pointer-events-none fixed top-2.5 left-3.5 hidden size-11 nav-menu:block peer-data-open/menu:top-15 peer-data-open/menu:left-2 peer-data-open/menu:w-53 window-controls:peer-data-open/menu:top-2 window-controls:peer-data-open/menu:h-24"
      />
      <nav
        data-app-bar=""
        aria-label="Primary navigation"
        className={cn(
          "fixed inset-x-0 bottom-0 z-40 grid h-[calc(68px+env(safe-area-inset-bottom))] grid-cols-5 border-t border-border/70 bg-background/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden",
          studying && "hidden"
        )}
      >
        {items("bar")}
      </nav>
    </div>
  )
}

/** The shape of an item in each place. The menu has room for names; the others are icons. */
const NAV_ITEM_SHAPE: Record<NavPlace, string> = {
  sidebar: "h-12 justify-center rounded-full",
  menu: "h-11 gap-3 rounded-full px-3.5",
  bar: "my-2 h-12 justify-center rounded-xl",
}

/** The look shared by everything in the navigation. */
function navItemClass(place: NavPlace, active = false): string {
  return cn(
    "relative isolate flex items-center text-muted-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
    NAV_ITEM_SHAPE[place],
    active ? "text-brand" : "hover:bg-muted hover:text-foreground"
  )
}

/** Renders an item's name: beside its icon in the menu, and otherwise for screen readers. */
function NavName({ place, children }: { place: NavPlace; children: string }) {
  return <span className={place === "menu" ? "text-[15px] font-medium" : "sr-only"}>{children}</span>
}

/** Renders the button that opens search, beside the links but going nowhere. */
function SearchNavItem({ place }: { place: NavPlace }) {
  const { open } = useSearchControls()
  return (
    <button
      type="button"
      title={place === "menu" ? undefined : "Search"}
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      onClick={() => open()}
      className={cn(navItemClass(place), "cursor-pointer")}
    >
      <HugeiconsIcon icon={Search01Icon} size={place === "bar" ? 24 : 21} strokeWidth={1.8} />
      <NavName place={place}>Search</NavName>
    </button>
  )
}

/** Renders one navigation link, with its name on hover where only its icon shows. */
function NavItem({ href, label, icon, active, count, place }: NavLink & { place: NavPlace }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      title={place === "menu" ? undefined : label}
      className={navItemClass(place, active)}
    >
      {active ? (
        <SlidingPill
          group={`app-${place}`}
          className={cn("bg-brand/10", place === "bar" && "rounded-xl")}
        />
      ) : null}
      <HugeiconsIcon icon={icon} size={place === "bar" ? 24 : 21} strokeWidth={active ? 2 : 1.8} />
      <NavName place={place}>{label}</NavName>
      {count ? (
        <span
          aria-label={`${count} unread`}
          className={cn(
            "flex min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[10px] leading-4 font-semibold text-brand-foreground",
            place === "menu" ? "ml-auto" : "absolute translate-x-2.5 -translate-y-2.5"
          )}
        >
          {count > 9 ? "9+" : count}
        </span>
      ) : null}
    </Link>
  )
}

"use client"

/** Wraps Radix context-menu primitives in the shared shadcn menu presentation. */

import * as React from "react"
import { ContextMenu as ContextMenuPrimitive } from "radix-ui"

import { MENU_GROUP, MENU_ROW, MENU_ROW_DESTRUCTIVE } from "@/components/ui/menu-styles"
import { cn } from "@/lib/utils"

/** Provides open state, focus management, and dismissal for one context menu. */
function ContextMenu({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return <ContextMenuPrimitive.Root data-slot="context-menu" {...props} />
}

/** Makes the wrapped element respond to right-click and long-press input. */
function ContextMenuTrigger({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return (
    <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />
  )
}

/** Renders a positioned context menu in a portal with the shared surface styling. */
function ContextMenuContent({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        data-slot="context-menu-content"
        className={cn(
          "z-50 min-w-44 origin-(--radix-context-menu-content-transform-origin) overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md ease-out outline-none data-[state=closed]:animate-out data-[state=closed]:fill-mode-forwards data-[state=closed]:duration-120 data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97 data-[state=open]:animate-in data-[state=open]:duration-220 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-90",
          className
        )}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

/**
 * Holds actions that belong together, with a line between it and the group
 * before. A group with no rows to show takes no space and has no line.
 */
function ContextMenuGroup({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Group>) {
  return (
    <ContextMenuPrimitive.Group
      data-slot="context-menu-group"
      data-menu-group=""
      className={cn(MENU_GROUP, className)}
      {...props}
    />
  )
}

/**
 * Renders one keyboard-selectable action in a context menu.
 *
 * @param props.variant - `destructive` for a row that deletes or removes something.
 */
function ContextMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-inset={inset}
      className={cn(
        MENU_ROW,
        variant === "destructive" && MENU_ROW_DESTRUCTIVE,
        inset && "pl-8",
        className
      )}
      {...props}
    />
  )
}

/** Separates related groups inside a context menu. */
function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

export {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
}

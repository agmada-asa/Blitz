"use client"

/** Wraps Radix dropdown primitives in the shared shadcn menu presentation. */

import { ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import * as React from "react"
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui"

import { CheckIcon } from "@/components/ui/icon"
import { MENU_GROUP, MENU_ROW, MENU_ROW_DESTRUCTIVE } from "@/components/ui/menu-styles"
import { cn } from "@/lib/utils"

/** Provides open state, focus management, and dismissal for one menu. */
function DropdownMenu({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}

/** Opens the nearest dropdown menu from a semantic trigger control. */
function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
    />
  )
}

/** Renders a positioned menu in a portal with the shared surface styling. */
function DropdownMenuContent({
  className,
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        className={cn(
          "z-50 min-w-36 origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md ease-out outline-none data-[state=closed]:animate-out data-[state=closed]:fill-mode-forwards data-[state=closed]:duration-120 data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97 data-[state=open]:animate-in data-[state=open]:duration-220 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-90",
          className
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

/**
 * Holds actions that belong together, with a line between it and the group
 * before. A group with no rows to show takes no space and has no line.
 */
function DropdownMenuGroup({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return (
    <DropdownMenuPrimitive.Group
      data-slot="dropdown-menu-group"
      data-menu-group=""
      className={cn(MENU_GROUP, className)}
      {...props}
    />
  )
}

/**
 * Renders one keyboard-selectable action in a dropdown menu.
 *
 * @param props.variant - `destructive` for a row that deletes or removes something.
 */
function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: "default" | "destructive"
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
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

/**
 * Renders an on/off setting as a menu row: the label on the left and a switch
 * on the right, aligned with the trailing details of the other rows. Choosing
 * it flips `checked` through `onCheckedChange` and keeps the menu open, so the
 * switch can be seen to move.
 */
function DropdownMenuSwitchItem({
  className,
  children,
  checked,
  onSelect,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  const on = checked === true
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-switch-item"
      checked={checked}
      onSelect={(event) => {
        event.preventDefault()
        onSelect?.(event)
      }}
      className={cn(MENU_ROW, className)}
      {...props}
    >
      {children}
      <span
        aria-hidden="true"
        className={cn(
          "relative ml-auto inline-flex h-4 w-7 shrink-0 rounded-full transition-colors motion-reduce:transition-none",
          on ? "bg-brand" : "bg-muted-foreground/30"
        )}
      >
        <span
          className={cn(
            "absolute top-0.5 size-3 rounded-full bg-background transition-transform duration-350 ease-spring motion-reduce:transition-none",
            on ? "translate-x-3.5" : "translate-x-0.5"
          )}
        />
      </span>
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

/** Groups menu rows where exactly one is chosen, such as a playback speed. */
function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  )
}

/** Renders one choice of a radio group, ticked when it is the chosen one. */
function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(MENU_ROW, className)}
      {...props}
    >
      {children}
      <DropdownMenuPrimitive.ItemIndicator className="ml-auto text-brand">
        <CheckIcon aria-hidden="true" className="size-4.5" />
      </DropdownMenuPrimitive.ItemIndicator>
    </DropdownMenuPrimitive.RadioItem>
  )
}

/** Renders a quiet non-selectable heading for a menu section. */
function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      className={cn(
        "px-2 py-1.5 text-xs font-medium text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

/** Separates related groups inside a dropdown menu. */
function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

/** Provides the state and focus management for one nested menu. */
function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

/** Opens a nested menu and shows a forward arrow for its next level. */
function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        MENU_ROW,
        "w-full data-[state=open]:bg-muted data-[state=open]:text-foreground",
        inset && "pl-8",
        className
      )}
      {...props}
    >
      {children}
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        aria-hidden="true"
        strokeWidth={1.8}
        className="ml-auto size-3.5 opacity-60"
      />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

/** Renders the options inside a nested menu with the same surface as its parent. */
function DropdownMenuSubContent({
  className,
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.SubContent
      data-slot="dropdown-menu-sub-content"
      sideOffset={sideOffset}
      className={cn(
        "z-50 min-w-36 origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md ease-out outline-none data-[state=closed]:animate-out data-[state=closed]:fill-mode-forwards data-[state=closed]:duration-120 data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-97 data-[state=open]:animate-in data-[state=open]:duration-220 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
        className
      )}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSwitchItem,
  DropdownMenuTrigger,
}

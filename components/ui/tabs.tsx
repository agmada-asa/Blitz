"use client"

/** Wraps the Radix tabs primitives in the shared shadcn presentation. */

import * as React from "react"
import { Tabs as TabsPrimitive } from "radix-ui"

import { SlidingPill } from "@/components/motion/sliding-pill"
import { useEasedHeight } from "@/hooks/use-eased-height"
import { cn } from "@/lib/utils"

/** The open tab and its row's name, for the background that slides between tabs. */
const OpenTab = React.createContext<{ value?: string; group: string }>({ group: "" })

/** Provides roving focus and selection state for a group of tab panels. */
function Tabs({
  className,
  value,
  defaultValue,
  onValueChange,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Root>) {
  const group = React.useId()
  const [own, setOwn] = React.useState(defaultValue)
  return (
    <OpenTab value={{ value: value ?? own, group }}>
      <TabsPrimitive.Root
        data-slot="tabs"
        className={cn("flex flex-col gap-2", className)}
        value={value ?? own}
        onValueChange={(next) => {
          setOwn(next)
          onValueChange?.(next)
        }}
        {...props}
      />
    </OpenTab>
  )
}

/** Renders the compact tab strip shared by source and other tabbed panels. */
function TabsList({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      data-slot="tabs-list"
      className={cn(
        "inline-flex h-9 w-fit items-center justify-center rounded-xl bg-muted p-1 text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

/** Renders one keyboard-accessible tab trigger with the active state styling. */
function TabsTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  const open = React.useContext(OpenTab)
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(
        "relative isolate inline-flex h-7 items-center justify-center rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 data-[state=active]:text-foreground",
        className
      )}
      {...props}
    >
      {open.value === props.value ? (
        <SlidingPill group={open.group} className="rounded-[inherit] shadow-sm" />
      ) : null}
      {children}
    </TabsPrimitive.Trigger>
  )
}

/** Mounts the content associated with a selected tab and preserves its focus semantics. */
function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("mt-2 outline-none", className)}
      {...props}
    />
  )
}

/**
 * Goes around the contents of tabs that differ in height, such as in a dialog.
 * The height eases from one to the next as the new one fades in.
 */
function TabPanels({ className, ...props }: React.ComponentProps<"div">) {
  const ref = useEasedHeight<HTMLDivElement>(React.useContext(OpenTab).value)
  return (
    <div
      ref={ref}
      data-slot="tab-panels"
      className={cn(
        "w-full motion-safe:*:animate-in motion-safe:*:duration-250 motion-safe:*:ease-out motion-safe:*:fade-in-0",
        className
      )}
      {...props}
    />
  )
}

export { TabPanels, Tabs, TabsContent, TabsList, TabsTrigger }

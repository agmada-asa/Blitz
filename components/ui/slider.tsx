"use client"

/** Provides the shared shadcn slider for bounded, keyboard-accessible choices. */

import * as React from "react"
import { Slider as SliderPrimitive } from "radix-ui"
import { cn } from "@/lib/utils"

/**
 * Renders a horizontal slider with a visible track and focusable thumb. The
 * thumb takes `aria-label` and `aria-valuetext` too, since it is what focus and
 * screen readers land on.
 * @param variant `media` is for a player: a thinner track and a small solid thumb.
 * @param available How much of the track can be moved to, from 0 to 1, shaded on it. Unset shades nothing.
 */
export function Slider({
  className,
  variant = "default",
  available,
  "aria-label": label,
  "aria-valuetext": valueText,
  ...props
}: React.ComponentProps<typeof SliderPrimitive.Root> & { variant?: "default" | "media"; available?: number }) {
  const media = variant === "media"
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      className={cn(
        "group/slider relative flex w-full touch-none items-center select-none",
        media && "h-6 cursor-pointer data-disabled:cursor-default",
        className
      )}
      {...props}
    >
      <SliderPrimitive.Track
        className={cn(
          "relative w-full grow overflow-hidden rounded-full",
          media ? "h-1.5 bg-foreground/15" : "h-2 bg-muted"
        )}
      >
        {available === undefined ? null : (
          <span
            aria-hidden="true"
            className="absolute h-full bg-foreground/25"
            style={{ width: `${Math.min(1, Math.max(0, available)) * 100}%` }}
          />
        )}
        <SliderPrimitive.Range className="absolute h-full bg-brand" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={label}
        aria-valuetext={valueText}
        className={cn(
          "block rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
          media
            ? "size-3.5 bg-brand transition-transform group-hover/slider:scale-115 motion-reduce:transition-none"
            : "size-5 border-2 border-brand bg-background shadow-sm"
        )}
      />
    </SliderPrimitive.Root>
  )
}

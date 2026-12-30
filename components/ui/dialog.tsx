"use client"

/** Wraps Radix dialog primitives in the shared shadcn dialog presentation. */

import * as React from "react"
import { Dialog as DialogPrimitive } from "radix-ui"

import { SheetGrip } from "@/components/motion/sheet-grip"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { CancelIcon } from "@/components/ui/icon"

/** Owns open state and context for one modal dialog. */
function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

/** Opens the nearest dialog using a semantic Radix trigger. */
function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

/** Mounts dialog content outside the surrounding layout tree. */
function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

/** Closes the nearest dialog while preserving the supplied control semantics. */
function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

/** Renders the modal backdrop and its reduced-duration transition. */
function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-black/50 ease-out data-closed:fill-mode-forwards data-open:animate-in data-open:duration-250 data-closed:duration-180 data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

/**
 * Makes a dialog grow out of whatever opened it, by scaling it about that
 * point. Runs as the dialog is added, before anything inside takes focus.
 */
function growFromOpener(content: HTMLElement | null): void {
  const opener = document.activeElement
  if (!content || !opener || opener === document.body || content.contains(opener)) return
  const { left, top, width, height } = opener.getBoundingClientRect()
  if (!width) return
  // The dialog is centred, so its own middle is the window's.
  const x = Math.round(left + width / 2 - window.innerWidth / 2)
  const y = Math.round(top + height / 2 - window.innerHeight / 2)
  content.style.setProperty("--dialog-origin", `calc(50% + ${x}px) calc(50% + ${y}px)`)
}

/** What a dialog does as focus moves into it and out again. */
type FocusHandlers = Pick<
  React.ComponentProps<typeof DialogPrimitive.Content>,
  "onOpenAutoFocus" | "onCloseAutoFocus"
>

/**
 * Gives focus back, when a dialog closes, to whatever had it before. Radix only
 * does that for a dialog opened by its own trigger.
 * @param handlers - The caller's own handlers, which run first.
 */
function useFocusReturn({ onOpenAutoFocus, onCloseAutoFocus }: FocusHandlers): FocusHandlers {
  const openerRef = React.useRef<Element | null>(null)
  return {
    onOpenAutoFocus: (event) => {
      openerRef.current = document.activeElement
      onOpenAutoFocus?.(event)
    },
    onCloseAutoFocus: (event) => {
      onCloseAutoFocus?.(event)
      const opener = openerRef.current
      if (event.defaultPrevented || !(opener instanceof HTMLElement)) return
      // An opener that has gone, such as a closed menu's item, is left to Radix.
      if (!opener.isConnected || opener === document.body) return
      event.preventDefault()
      opener.focus()
    },
  }
}

/**
 * A modal with a layout of its own, such as search: the backdrop, and content
 * with no size, padding or close button. It needs a `DialogTitle` and a way out.
 */
function DialogSurface({
  className,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  const focus = useFocusReturn({ onOpenAutoFocus, onCloseAutoFocus })
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-surface"
        className={cn(
          "fixed z-50 bg-popover text-popover-foreground ease-out outline-none data-closed:animate-out data-closed:fill-mode-forwards data-closed:duration-150 data-closed:fade-out-0 data-open:animate-in data-open:duration-200 data-open:fade-in-0",
          className
        )}
        {...props}
        {...focus}
      />
    </DialogPortal>
  )
}

/**
 * Renders modal content with an optional accessible close button. Closing gives
 * focus back to whatever had it before.
 *
 * @param props.container - A positioned element to open inside, such as a side
 *   pane. The dialog sits within it and dims only it. Without one it covers the window.
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  container,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  container?: HTMLElement | null
}) {
  const focus = useFocusReturn({ onOpenAutoFocus, onCloseAutoFocus })
  return (
    <DialogPortal container={container}>
      <DialogOverlay className={cn(container && "absolute")} />
      <DialogPrimitive.Content
        ref={container ? undefined : growFromOpener}
        data-slot="dialog-content"
        className={cn(
          "fixed z-50 grid w-full gap-5 overflow-y-auto bg-popover p-5 text-[15px] text-popover-foreground ring-1 ring-foreground/10 ease-out outline-none data-closed:fill-mode-forwards data-open:animate-in data-open:duration-350 data-open:fade-in-0 data-closed:animate-out data-closed:duration-180 data-closed:fade-out-0",
          // A sheet from the bottom on a phone, within reach of a thumb.
          "max-sm:inset-x-0 max-sm:bottom-0 max-sm:max-h-[88dvh] max-sm:rounded-t-3xl max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] max-sm:data-open:slide-in-from-bottom max-sm:data-closed:slide-out-to-bottom",
          // Centred on a computer, and clear of the window's buttons.
          "sm:top-1/2 sm:left-1/2 sm:max-h-[calc(100dvh-2*max(1rem,var(--window-top)))] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:origin-(--dialog-origin,center) sm:rounded-2xl sm:p-6 sm:data-open:zoom-in-95 sm:data-closed:zoom-out-95",
          container && "absolute",
          className
        )}
        {...props}
        {...focus}
      >
        {/* The dialog's own Escape, so one that can't be closed yet stays. */}
        <SheetGrip
          className="sm:hidden"
          onClose={(sheet) =>
            sheet.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
          }
        />
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close data-slot="dialog-close" asChild>
            <Button
              variant="ghost"
              className="absolute top-3 right-3 size-10 rounded-full"
              size="icon"
            >
              <CancelIcon />
              <span className="sr-only">Close</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

/** Groups a dialog title and description. */
function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

/** Groups dialog actions and can add a standard close action. */
function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        // One size for every dialog's buttons, whichever button size the caller used.
        // On a phone they share the row evenly, and wrap when their words don't fit.
        "flex flex-wrap gap-2 max-sm:[&_[data-slot=button]]:flex-1 sm:justify-end [&_[data-slot=button]]:h-11 [&_[data-slot=button]]:rounded-full [&_[data-slot=button]]:px-5 [&_[data-slot=button]]:text-[15px]",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

/** Labels a dialog for assistive technology. */
function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "pr-9 font-heading text-xl leading-tight font-semibold tracking-[-0.015em]",
        className
      )}
      {...props}
    />
  )
}

/** Adds the dialog's accessible supporting description. */
function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-[15px] leading-relaxed text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogSurface,
  DialogTitle,
  DialogTrigger,
}

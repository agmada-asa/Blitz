"use client"

/**
 * Chooses which of a project's cards to go through: a button naming the choice,
 * and a panel under it with the whole project and every unit to tick. A unit
 * without cards says why, with a button to create them once its lesson has
 * taught something.
 */

import { useRef, useState } from "react"

import { DrawnMark } from "@/components/motion/drawn-mark"
import { RollingLabel } from "@/components/motion/rolling-label"
import { Button } from "@/components/ui/button"
import { ArrowDownIcon, LoadingIcon } from "@/components/ui/icon"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { pickLabel, togglePick, type CardPick } from "@/lib/card-picks"
import { cn } from "@/lib/utils"

/** One unit in the panel. */
export type PickerUnit = {
  id: string
  title: string
  /** How many cards it has. */
  count: number
  /** Whether its lesson has taught anything to write cards from. */
  taught: boolean
  /** Whether cards are being written now. */
  creating: boolean
  /** Why its latest cards weren't written. */
  error?: string
}

/** Writes a number of cards out, such as "12 cards". */
function cardCount(count: number): string {
  return `${count} ${count === 1 ? "card" : "cards"}`
}

/** Says where a unit's cards stand. An attempt at newer ones never takes away those it has. */
function unitStatus({ count, creating, error, taught }: PickerUnit): string {
  if (count) return creating ? `${cardCount(count)}, creating new cards` : cardCount(count)
  if (creating) return "Creating cards"
  if (error) return error
  return taught ? "No cards yet" : "Lesson not started"
}

/** Props for the picker. */
type CardPickerProps = {
  units: readonly PickerUnit[]
  pick: CardPick
  /** What the button says, when it isn't the choice. */
  label?: string
  onPick: (pick: CardPick) => void
  /** Creates a unit's cards. */
  onCreate: (unitId: string) => void
  /** Called as the panel closes. `start` is true when that was the Start button. */
  onClose: (start: boolean) => void
  /** Puts focus on the cards after Start, so its next key turns one. */
  focusCards: () => void
}

/** Renders the button and its panel. */
export function CardPicker({ units, pick, label, onPick, onCreate, onClose, focusCards }: CardPickerProps) {
  const [open, setOpen] = useState(false)
  /** Whether the panel was closed with Start, for where focus goes next. */
  const started = useRef(false)
  const ready = units.filter((unit) => unit.count)
  const count = ready.reduce(
    (sum, unit) => sum + (pick === "all" || pick.has(unit.id) ? unit.count : 0),
    0
  )
  const total = ready.reduce((sum, unit) => sum + unit.count, 0)
  const text = label ?? pickLabel(pick, ready)

  /** Opens the panel, or closes it with the choice as it stands. */
  function change(next: boolean, start = false) {
    setOpen(next)
    started.current = start
    if (!next) onClose(start)
  }

  return (
    <Popover modal open={open} onOpenChange={(next) => change(next)}>
      {/* Fades the cards behind the panel. The header above and the bar below keep their colour. */}
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none fixed inset-0 z-10 bg-background/60 opacity-0 transition-opacity duration-250 motion-reduce:transition-none",
          open && "opacity-100"
        )}
      />
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={label ? "brand" : "secondary"}
          size="pill"
          aria-label={label ? undefined : `Cards to go through: ${text}`}
          className="min-w-0 shrink pr-3.5 pl-4.5 text-base"
        >
          <RollingLabel text={text} />
          <ArrowDownIcon
            aria-hidden="true"
            className="size-4.5 transition-[rotate] duration-250 ease-out group-aria-expanded/button:rotate-180 motion-reduce:transition-none"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align={label ? "center" : "start"}
        sideOffset={10}
        collisionPadding={16}
        aria-label="Cards to go through"
        onCloseAutoFocus={(event) => {
          if (!started.current) return
          event.preventDefault()
          focusCards()
        }}
        className="flex max-h-(--radix-popover-content-available-height) w-[min(480px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[22px] p-0 shadow-[0_18px_50px_rgb(0_0_0/0.3)]"
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          <PickerRow
            title="Whole project"
            detail={ready.length ? cardCount(total) : "No cards yet"}
            checked={pick === "all" && ready.length > 0}
            disabled={!ready.length}
            onPress={() => onPick("all")}
            large
          />
          <ul className="mt-1 grid gap-1">
            {units.map((unit) => (
              <li key={unit.id}>
                <PickerRow
                  title={unit.title}
                  detail={unitStatus(unit)}
                  failed={Boolean(unit.error && !unit.count && !unit.creating)}
                  checked={pick !== "all" && pick.has(unit.id)}
                  disabled={!unit.count}
                  onPress={() => onPick(togglePick(pick, unit.id, ready))}
                >
                  {unit.count ? null : unit.creating ? (
                    <LoadingIcon
                      aria-hidden="true"
                      className="mr-3.5 size-5 shrink-0 animate-spin text-brand motion-reduce:animate-none"
                    />
                  ) : unit.taught ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="pill-sm"
                      aria-label={`${unit.error ? "Try again" : "Create cards"} for ${unit.title}`}
                      onClick={() => onCreate(unit.id)}
                      className="mr-2"
                    >
                      {unit.error ? "Try again" : "Create"}
                    </Button>
                  ) : null}
                </PickerRow>
              </li>
            ))}
          </ul>
        </div>
        {ready.length ? (
          <div className="p-2 pt-1.5">
            <Button
              type="button"
              variant="brand"
              size="pill-lg"
              className="w-full"
              onClick={() => change(false, true)}
            >
              <RollingLabel text={`Start ${cardCount(count)}`} />
            </Button>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Renders one line to tick, with anything else to do about it beside it.
 * @param failed Announces the detail, for cards that couldn't be created.
 * @param large Sets it apart, for the choice that covers all the others.
 * @param children A button or spinner at the end, which isn't part of the tick.
 */
function PickerRow({
  title,
  detail,
  checked,
  disabled,
  failed = false,
  large = false,
  onPress,
  children,
}: {
  title: string
  detail: string
  checked: boolean
  disabled: boolean
  failed?: boolean
  large?: boolean
  onPress: () => void
  children?: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "flex items-center rounded-2xl transition-colors duration-250",
        large && "bg-muted",
        checked && "bg-brand/16",
        !checked && !disabled && (large ? "hover:bg-accent" : "hover:bg-muted")
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        disabled={disabled}
        onClick={onPress}
        className={cn(
          "flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-2xl px-3.5 py-2 text-left transition-[scale] duration-250 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:scale-98 active:duration-80 disabled:cursor-default disabled:active:scale-100 motion-reduce:active:scale-100",
          large ? "min-h-17" : "min-h-15"
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-6.5 shrink-0 place-items-center rounded-full text-brand-foreground ring-[1.5px] ring-inset transition-[background-color,box-shadow] duration-250",
            checked ? "bg-brand ring-brand" : "ring-input",
            disabled && "opacity-35"
          )}
        >
          {checked ? <DrawnMark kind="tick" className="size-3.5" /> : null}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block leading-snug break-words",
              large ? "text-lg font-semibold" : "text-base font-medium md:text-[17px]",
              disabled && "text-muted-foreground"
            )}
          >
            {title}
          </span>
          <span
            role={failed ? "alert" : undefined}
            className={cn("block text-[15px] leading-snug text-muted-foreground", failed && "text-destructive")}
          >
            {failed ? detail : <RollingLabel text={detail} />}
          </span>
        </span>
      </button>
      {children}
    </div>
  )
}

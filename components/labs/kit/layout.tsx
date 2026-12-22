/** The lab kit's layout and text components. Their props are described in `lib/labs/api.d.ts`. */
import katex from "katex"
import type { ReactNode } from "react"

import type * as Api from "@/lib/labs/api"
import { Badge as AppBadge } from "@/components/ui/badge"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { ArrowRightIcon } from "@/components/ui/icon"
import { Tabs as AppTabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { cn } from "@/lib/utils"

/** Props of a kit component, as `lib/labs/api.d.ts` declares them. */
export type PropsOf<Name extends keyof typeof Api> = (typeof Api)[Name] extends (props: infer Props) => unknown
  ? Props
  : never

/** Space between children for each gap size. */
const GAPS = { sm: "gap-2", md: "gap-4", lg: "gap-7" } as const

/** Background, border and text classes for a tone, on a soft surface. */
export const TONE_SURFACE: Record<Api.Tone, string> = {
  neutral: "border-border bg-muted/60 text-foreground",
  brand: "border-brand/40 bg-brand/10 text-foreground",
  good: "border-(--chart-3)/45 bg-(--chart-3)/12 text-foreground",
  warn: "border-(--chart-4)/50 bg-(--chart-4)/12 text-foreground",
  bad: "border-destructive/45 bg-destructive/10 text-foreground",
}

/** Text colour for a tone. */
export const TONE_TEXT: Record<Api.Tone, string> = {
  neutral: "text-foreground",
  brand: "text-brand",
  good: "text-(--chart-3)",
  warn: "text-(--chart-4)",
  bad: "text-destructive",
}

/** Returns the CSS colour for a tone, a series number or a part of the page. */
export const colour: typeof Api.colour = (name) => {
  if (typeof name === "number") return `var(--chart-${name})`
  return {
    neutral: "var(--muted-foreground)",
    brand: "var(--brand)",
    good: "var(--chart-3)",
    warn: "var(--chart-4)",
    bad: "var(--destructive)",
    text: "var(--foreground)",
    muted: "var(--muted-foreground)",
    border: "var(--border)",
    surface: "var(--card)",
    background: "var(--background)",
  }[name]
}

/** Children in a column, as wide as it is, except buttons, which keep their own width. */
export function Stack({ gap = "md", children }: PropsOf<"Stack">) {
  return (
    <div className={cn("flex min-w-0 flex-col *:min-w-0 *:data-[slot=button]:self-start", GAPS[gap])}>{children}</div>
  )
}

/** Children in a wrapping line. */
export function Row({ gap = "sm", align = "center", justify = "start", children }: PropsOf<"Row">) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap *:max-w-full",
        GAPS[gap],
        { start: "items-start", center: "items-center", end: "items-end" }[align],
        { start: "justify-start", center: "justify-center", between: "justify-between", end: "justify-end" }[justify]
      )}
    >
      {children}
    </div>
  )
}

/** Equal columns that reflow by their narrowest width. */
export function Columns({ min = 260, gap = "md", children }: PropsOf<"Columns">) {
  return (
    <div
      className={cn("grid min-w-0 *:min-w-0", GAPS[gap])}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))` }}
    >
      {children}
    </div>
  )
}

/** A main area beside a narrower one, stacked on a phone. */
export function Split({ main, side }: PropsOf<"Split">) {
  return (
    <div className="grid min-w-0 gap-6 *:min-w-0 md:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)] md:items-start">
      <div>{main}</div>
      <div>{side}</div>
    </div>
  )
}

/** A bordered group with an optional title line. */
export function Card({ title, note, action, children }: PropsOf<"Card">) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 *:data-[slot=button]:self-start sm:p-5">
      {title || note || action ? (
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            {title ? <h3 className="font-medium text-balance">{title}</h3> : null}
            {note ? <div className="mt-0.5 text-sm text-muted-foreground">{note}</div> : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  )
}

/** A section heading. */
export function Heading({ children }: { children?: ReactNode }) {
  return <h2 className="font-heading text-lg font-semibold tracking-tight text-balance">{children}</h2>
}

/** A paragraph. A div, so a lab can put other components inside. */
export function Text({ muted, strong, size = "md", children }: PropsOf<"Text">) {
  return (
    <div
      className={cn(
        "max-w-prose leading-relaxed break-words",
        { sm: "text-sm", md: "text-[0.95rem]", lg: "text-lg" }[size],
        muted && "text-muted-foreground",
        strong && "font-medium"
      )}
    >
      {children}
    </div>
  )
}

/**
 * Typeset maths. Output is MathML, which the browser draws with its own maths
 * font: KaTeX's HTML output needs font files the frame can't load.
 */
export function Maths({ tex, block = false }: PropsOf<"Maths">) {
  const html = katex.renderToString(tex, { output: "mathml", displayMode: block, throwOnError: false })
  return (
    <span
      className={block ? "block max-w-full overflow-x-auto py-1 text-center text-lg" : "text-[1.05em]"}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

/** A short status label. */
export function Badge({ tone = "neutral", children }: PropsOf<"Badge">) {
  return (
    <AppBadge variant="outline" className={cn("h-6 max-w-full", TONE_SURFACE[tone])}>
      {children}
    </AppBadge>
  )
}

/** A thin line between parts. */
export function Divider() {
  return <hr className="border-border" />
}

/** Sections shown one at a time; the strip scrolls when it is wider than a phone. */
export function Tabs({ tabs, value, onChange }: PropsOf<"Tabs">) {
  return (
    <AppTabs
      className="gap-4"
      {...(value === undefined ? { defaultValue: tabs[0]?.id } : { value })}
      onValueChange={(id) => onChange?.(id)}
    >
      <div className="max-w-full overflow-x-auto">
        <TabsList className="h-10">
          {tabs.map((tab) => (
            <TabsTrigger key={tab.id} value={tab.id} className="h-8">
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      {tabs.map((tab) => (
        <TabsContent key={tab.id} value={tab.id} className="mt-0 min-w-0">
          {tab.content}
        </TabsContent>
      ))}
    </AppTabs>
  )
}

/** Text that starts folded away. */
export function Disclosure({ title, open, children }: PropsOf<"Disclosure">) {
  return (
    <Collapsible defaultOpen={open} className="min-w-0 border-b border-border pb-3">
      <CollapsibleTrigger className="group flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-lg text-left text-[0.95rem] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ArrowRightIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90"
        />
        <span className="min-w-0">{title}</span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1 pl-6">{children}</CollapsibleContent>
    </Collapsible>
  )
}

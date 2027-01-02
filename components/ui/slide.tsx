"use client"

/**
 * Draws one slide of a PowerPoint presentation.
 *
 * The file is read in the browser by `lib/client/pptx-slides.ts`; this
 * component only draws the slide model. Font sizes and insets use container
 * query units, so each slide scales with its box like a picture.
 */
import type { CSSProperties } from "react"
import type { SlideDeck, SlideParagraph, SlideShape } from "@/lib/client/pptx-slides"
import { cn } from "@/lib/utils"

/** Converts points to a share of the slide width in container query units. */
function slideUnits(points: number, deck: SlideDeck): string {
  return `${((points / deck.widthPoints) * 100).toFixed(3)}cqw`
}

/** Positions an element over its box on the slide. */
function boxStyle(box: SlideShape["box"]): CSSProperties {
  return {
    left: `${box.x * 100}%`,
    top: `${box.y * 100}%`,
    width: `${box.width * 100}%`,
    height: `${box.height * 100}%`,
  }
}

/** Draws the paragraphs of a text box or table cell. */
function Paragraphs({
  paragraphs,
  deck,
}: {
  paragraphs: SlideParagraph[]
  deck: SlideDeck
}) {
  return paragraphs.map((paragraph, index) => (
    <p
      key={index}
      className="relative leading-[1.15] break-words whitespace-pre-wrap"
      style={{
        textAlign: paragraph.align,
        paddingLeft: slideUnits(paragraph.indent, deck),
        marginTop: index ? slideUnits(paragraph.spaceBefore, deck) : 0,
        // An empty paragraph keeps the height of its line.
        fontSize: slideUnits(paragraph.runs[0]?.size ?? 18, deck),
        minHeight: "1.15em",
      }}
    >
      {paragraph.bullet ? (
        <span
          aria-hidden
          data-quote-ignore
          className="absolute"
          style={{
            left: slideUnits(Math.max(0, paragraph.indent - 18), deck),
            color: paragraph.runs[0]?.color,
          }}
        >
          {paragraph.bullet}
        </span>
      ) : null}
      {paragraph.runs.map((run, runIndex) => (
        <span
          key={runIndex}
          style={{
            fontSize: slideUnits(run.size, deck),
            fontWeight: run.bold ? 700 : undefined,
            fontStyle: run.italic ? "italic" : undefined,
            textDecoration: run.underline ? "underline" : undefined,
            color: run.color,
          }}
        >
          {run.text}
        </span>
      ))}
    </p>
  ))
}

/** Draws one element of a slide. */
function Shape({ shape, deck }: { shape: SlideShape; deck: SlideDeck }) {
  if (shape.kind === "image")
    return (
      // eslint-disable-next-line @next/next/no-img-element -- object URLs from the file itself; next/image cannot optimise them.
      <img
        src={shape.src}
        alt={shape.alt}
        loading="lazy"
        className="absolute object-fill"
        style={boxStyle(shape.box)}
      />
    )
  if (shape.kind === "table")
    return (
      <table
        className="absolute table-fixed border-collapse"
        style={boxStyle(shape.box)}
      >
        <tbody>
          {shape.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                <td
                  key={cellIndex}
                  className="border border-black/20 align-top"
                  style={{
                    background: cell.fill,
                    padding: slideUnits(4, deck),
                  }}
                >
                  <Paragraphs paragraphs={cell.paragraphs} deck={deck} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    )
  return (
    <div
      className={cn(
        "absolute flex flex-col",
        shape.anchor === "middle" && "justify-center",
        shape.anchor === "bottom" && "justify-end"
      )}
      style={{
        ...boxStyle(shape.box),
        background: shape.fill,
        paddingTop: slideUnits(shape.insets.top, deck),
        paddingRight: slideUnits(shape.insets.right, deck),
        paddingBottom: slideUnits(shape.insets.bottom, deck),
        paddingLeft: slideUnits(shape.insets.left, deck),
      }}
    >
      <Paragraphs paragraphs={shape.paragraphs} deck={deck} />
    </div>
  )
}

/**
 * Draws one slide of a deck as wide as its box.
 * @param className - The frame around it, such as its corners and border.
 */
export function Slide({
  deck,
  slide,
  className,
}: {
  deck: SlideDeck
  slide: SlideDeck["slides"][number]
  className?: string
}) {
  return (
    <div
      className={cn(
        "relative w-full overflow-hidden bg-white bg-cover bg-center text-black [container-type:inline-size]",
        className
      )}
      style={{
        aspectRatio: deck.aspectRatio,
        backgroundColor: slide.background,
        backgroundImage: slide.backgroundImage ? `url("${slide.backgroundImage}")` : undefined,
      }}
    >
      {slide.shapes.map((shape, index) => (
        <Shape key={index} shape={shape} deck={deck} />
      ))}
    </div>
  )
}

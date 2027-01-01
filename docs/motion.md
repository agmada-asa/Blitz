# Motion

Parts of Blitz move from where they were to where they are, so a change is easy to follow. The timing and the shared pieces are in one place. Use them instead of new keyframes.

- **One curve.** Tailwind's `ease-out` and `EASE_OUT` in `lib/client/motion.ts` are the same. Short changes take 150 to 250 ms, things that travel 300 to 500 ms.
- **`play`** in `lib/client/motion.ts` runs keyframes from a layout effect. It does nothing under reduced motion, so the finished state must already be in the markup.
- **A page moves as one piece.** Nothing inside a page has a move of its own while the page slides in, or the two pull against each other. Between parts of the app the page goes the way the navigation's highlight does; within a part, further in comes from the right and back from the left (`lib/page-direction.ts`).
- **Nothing waits for an animation.** Buttons work while things move, and a new page can be pressed from its first frame. What leaves is a copy, or is `inert`, and has the `leaving-copy` class so it doesn't play its arrival again.

| Piece | For |
| --- | --- |
| `PageTransition`, `PageLeaving` (`components/motion/page-transition.tsx`) | A page or tab sliding in, and the old one leaving. `PageContainer` and `AskBlitzLayout` already use them |
| `SlidingPill`, made with `useCarried` | The background of the chosen tab or option. Its row needs to be a `nav`, or have the role `tablist` or `group` |
| `TabPanels` (`components/ui/tabs.tsx`), `useEasedHeight` | Tabs that differ in height, such as in a dialog |
| `RollingLabel` | Words that change in place. A `Button` that is only words does this by itself |
| `Fold` | Opening and closing something by its height |
| `LiveList` | Rows that open and close as they are added and removed. `PageList` is one |
| `NextStep` | One question following another |
| `DrawnMark` | A tick or cross that draws itself |
| `SheetGrip` | Dragging a phone's sheet closed |
| `fadeWindow` (`lib/client/fade-window.ts`) | A change of theme or accent |

A reply's words come in at a steady pace however unevenly they arrive (`hooks/use-smooth-text.ts`, `lib/reveal-text.ts`). The page doesn't follow them unless the learner asks (see [Where a chat scrolls](workspace-chat.md#where-a-chat-scrolls)).

## Side panes

On a computer a pane beside the page, such as Ask Blitz or a source, grows out of the right edge, and the page gets narrower with it. It takes 520 ms to open and 360 ms to close, on a curve of its own (`--pane-in`, `--pane-out` and `--pane-ease` in `app/navigation.css`).

- **The pane's contents keep still.** They are laid out at full width from the start, and `pane-growth` uncovers them by clipping. They fade in with `pane-contents`.
- **The page's width moves** only while `usePaneMotion` (`hooks/use-pane-motion.ts`) says a pane is opening or closing, through `pane-moves`, so dragging a pane's edge follows the pointer.
- **The line being read stays put.** `holdLine` (`lib/client/hold-line.ts`) keeps what was pressed, or what is being read, at the same height while the text around it wraps anew. It lets go as soon as the reader scrolls.

`SidePane` in `components/ui/pane-layout.tsx` does all of this. Chat has its own source pane (`components/chat/source-pane.tsx`), made of the same pieces. On a phone a pane is a sheet from the bottom, and under reduced motion it is there at once.

## A section that was already written

**Next** often shows a section that was [written ahead](teach.md#writing-ahead). It is laid out in full from the first frame, and `lib/client/section-reveal.ts` brings it in:

- The page glides to the heading on a spring, and lets go as soon as the reader scrolls.
- The words on the first screen fade in a phrase at a time, in reading order, within about a second. Questions, tables, code and displayed formulas rise into place. Further down, everything is already there.
- If it was only partly written, that part arrives the same way and the rest follows as it is written.

It isn't a pretend stream: it takes no longer for a long section, and can be read, answered or scrolled past straight away.

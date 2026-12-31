/**
 * Figures in exam questions: which there can be, what the model is told about
 * them, and how to spot one in a question. They are Markdown fences, a Mermaid
 * diagram or a graph (`lib/interactive-blocks.ts`), so they are stored in the
 * question's own text. `lib/server/exam-figures.ts` checks each one can be
 * drawn before a paper is saved, and `examMarkdownRenderer` draws them.
 */

/** Opens a figure's fence. */
const FIGURE_FENCE = /^[ \t]*(`{3,}|~{3,})[ \t]*(mermaid|graph)\b/im

/** A whole figure, with its fences. */
const FIGURE = /^[ \t]*(`{3,}|~{3,})[ \t]*(mermaid|graph)\b[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gim

/** Whether some Markdown has a diagram or a graph in it. */
export function hasFigure(markdown: string): boolean {
  return FIGURE_FENCE.test(markdown)
}

/** Names each figure in a question instead of giving its source, for showing the model what a paper is like. */
export function withoutFigureSource(markdown: string): string {
  return markdown.replace(FIGURE, (_figure, _fence, language: string) =>
    language.toLowerCase() === "graph" ? "[graph]" : "[diagram]"
  )
}

/**
 * Tells the model how to draw a figure, and when. For a past paper it copies
 * the paper's own; for a mock it writes them where a real paper would.
 */
export function figureRules(kind: "past" | "mock"): string {
  return [
    "FIGURES. A prompt can hold a figure as a fenced block with its own language, mermaid or graph. Blitz draws it; the student never sees its source. A modelAnswer or explanation can hold one too. Options, concept names and mark schemes can't, and no other kind of drawing, image or HTML is shown.",
    kind === "mock"
      ? "- When: give a question a figure wherever a real exam on this topic would print one, such as a tree, a graph of nodes, an automaton, a network, a pipeline, an ER or sequence diagram, a curve or plotted measurements. The student must have to read the figure to answer. Never add one as decoration, or to a question that is about words alone. Answers are typed, so never ask the student to draw or sketch: ask for the path, the order, the value, the missing label or a table instead."
      : "- When: redraw a figure of the paper only if you can see it, or the text gives every part of it, and it can be copied exactly: the same nodes, labels, directions, values and axes. Never guess a part, complete it or correct it.",
    "- The figure must not give the answer away: no title, label or note may name what the question asks for, such as the algorithm shown or which curve is which.",
    "- Refer to it in the question's words, such as \"In the network below\", and put it on its own lines, outside any list.",
    '- mermaid: flowchart, stateDiagram-v2, sequenceDiagram, erDiagram or classDiagram. Put every label that has a space or punctuation in double quotes, as in A["f(x) = 1"] and A -->|"0, 1"| B. Draw a weighted undirected edge as A ---|4| B. No styling, click actions, comments or init lines.',
    '- graph: a curve or data on axes, as JSON: {"x":{"label":"t (s)","min":0,"max":10},"y":{"label":"v (m/s)","min":0,"max":20},"functions":[{"label":"v","expr":"2*x"}],"points":[{"label":"Readings","data":[[0,1],[2,5]],"line":true}]}. Give functions, points or both, at most 6 in all. expr uses x with + - * / ^ and brackets, always writing multiplication as *, and pi, e, sin, cos, tan, exp, log (natural), log2, log10, sqrt, abs, floor, ceil, min and max.',
  ].join("\n")
}

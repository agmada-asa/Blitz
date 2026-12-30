/**
 * Counts which chat messages are drawn, so that typing or a streamed write going
 * back to redrawing the whole chat fails here, and so does a message that stays as
 * it was when something it shows has changed.
 *
 * The real message list and page hooks are bundled with everything around them
 * stubbed, and React draws them into a stand-in for the parts of the DOM it needs.
 */

import assert from "node:assert/strict"
import { createRequire } from "node:module"
import path from "node:path"
import test, { after } from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

import type { MessageRowProps } from "../components/chat/chat-messages.tsx"

const root = fileURLToPath(new URL("..", import.meta.url))

/** Just enough of a DOM node for React to build a tree in. */
class FakeNode {
  nodeType: number
  nodeName: string
  tagName: string
  ownerDocument: unknown
  childNodes: FakeNode[] = []
  parentNode: FakeNode | null = null
  style = { setProperty() {} }
  namespaceURI = "http://www.w3.org/1999/xhtml"
  /** Makes an element (type 1), text (3) or document (9). */
  constructor(nodeType: number, name: string, ownerDocument?: unknown) {
    this.nodeType = nodeType
    this.nodeName = this.tagName = name.toUpperCase()
    this.ownerDocument = ownerDocument
  }
  /** Adds a child at the end. */
  appendChild(child: FakeNode) {
    return this.insertBefore(child, null)
  }
  /** Adds a child before another, moving it if it is already placed. */
  insertBefore(child: FakeNode, before: FakeNode | null) {
    child.parentNode?.removeChild(child)
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length
    this.childNodes.splice(at, 0, child)
    child.parentNode = this
    return child
  }
  /** Takes a child out. */
  removeChild(child: FakeNode) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1)
    child.parentNode = null
    return child
  }
  /** React empties an element this way before filling it. */
  set textContent(_: string) {
    this.childNodes = []
  }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
}

const fakeDocument = Object.assign(new FakeNode(9, "#document"), {
  createElement: (name: string): FakeNode => new FakeNode(1, name, fakeDocument),
  createElementNS: (_: string, name: string): FakeNode => new FakeNode(1, name, fakeDocument),
  createTextNode: (): FakeNode => new FakeNode(3, "#text", fakeDocument),
  visibilityState: "visible",
  activeElement: null,
})
Object.assign(globalThis, {
  document: fakeDocument,
  window: Object.assign(globalThis, {
    HTMLIFrameElement: class {},
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: true }),
  }),
})

/** Props each stubbed component was last drawn with, by component, one entry per draw. */
const draws = new Map<string, Record<string, unknown>[]>()
Object.assign(globalThis, {
  drawn: (name: string, props: Record<string, unknown>) =>
    draws.set(name, [...(draws.get(name) ?? []), props]),
})

/** A component that only notes what it was drawn with. */
const stub = (...names: string[]) =>
  names
    .map((name) => `export const ${name} = (props) => (globalThis.drawn("${name}", props), null)`)
    .join("\n")

/** What stands in for each module around the message list. */
const STUBS: Record<string, string> = {
  "@/components/chat/annotated-assistant-message": stub("AnnotatedAssistantMessage"),
  "@/components/chat/attachment-list": stub("AttachmentList"),
  "@/components/chat/chat-message-chips": stub("UserMessageBody"),
  "@/components/chat/message-actions": stub("MessageActions"),
  "@/components/chat/provider-handoff-offer": stub("ContinuedWithNote", "ProviderHandoffOffer"),
  "@/components/chat/thought-trace": stub("ThoughtTrace"),
  "@/components/chat/turn-notices": stub("TurnNotices"),
  "@/components/ui/button": stub("Button"),
  "@/components/ui/icon": stub("LoadingIcon"),
  "@/components/ui/textarea": stub("Textarea"),
  "@/components/ui/markdown": "",
  "@/components/ui/interactive-blocks": `export const InteractiveBlocksProvider = (props) =>
    (globalThis.drawn("InteractiveBlocksProvider", props), props.children)`,
  "@/lib/utils": `export const cn = (...names) => {
    if (names[0] === "group leading-relaxed") globalThis.drawn("article", {})
    return ""
  }`,
  "convex/react": `export const useQuery = () => undefined
    const save = async () => 0
    export const useMutation = () => save`,
  "@/convex/_generated/api": `const any = new Proxy({}, { get: () => any }); export const api = any`,
}

/**
 * The message list as the chat screen holds it: every render makes new hook objects
 * and callbacks, as `ChatWorkspace` does on each key press and streamed write.
 */
const HARNESS = `
  import { createElement, memo } from "react"
  import { flushSync } from "react-dom"
  import { createRoot } from "react-dom/client"
  import { ChatMessages, MessageRow, useMessageEditing } from "@/components/chat/chat-messages"
  import { useChatPages } from "@/components/chat/use-chat-pages"
  export { mergeSavedChat } from "@/lib/saved-chat"

  function Screen(props) {
    const { chat } = props
    const editing = useMessageEditing()
    const pages = useChatPages({ chat, chatId: chat.id, projectId: undefined, embedded: false })
    props.hold.editing = editing
    return createElement(ChatMessages, {
      chat,
      embedded: false,
      replies: { running: props.running, send: async () => true, saveEdit: async () => {},
        continueReply: async () => {}, branchFrom: async () => {} },
      actionId: props.actionId,
      annotations: { items: props.drafts, expandedId: props.expandedId, add() {}, save() {}, remove() {}, toggle() {} },
      quizzes: {
        answersFor: (id) => props.answers[id],
        savingFor: (message) => props.saved[message.id] && { saved: { ...props.saved[message.id] } },
        answer: async () => ({ correct: true }),
        save: async () => {},
      },
      pages,
      liveEvents: props.liveEvents,
      editing,
      labProjects: props.projects.map((project) => ({ ...project })),
      defaultLabProjectId: undefined,
      onOpenSource: () => {},
      onEditing: () => {},
      onCopyFailed: () => {},
      onRevealing: (revealing) => { props.hold.revealing = revealing },
    })
  }

  export function mount(component) {
    const root = createRoot(document.createElement("div"))
    const Component = component === "row" ? MessageRow : Screen
    return {
      draw: (props) => flushSync(() => root.render(createElement(Component, props))),
      run: (change) => flushSync(change),
      unmount: () => flushSync(() => root.unmount()),
    }
  }
`

const bundle = await build({
  stdin: { contents: HARNESS, resolveDir: root, loader: "js" },
  bundle: true,
  write: false,
  format: "cjs",
  platform: "node",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "stubs",
      setup({ onResolve, onLoad }) {
        onResolve({ filter: /.*/ }, ({ path: name }) =>
          name in STUBS ? { path: name, namespace: "stub" } : undefined
        )
        onLoad({ filter: /.*/, namespace: "stub" }, ({ path: name }) => ({
          contents: STUBS[name],
          loader: "js",
          resolveDir: root,
        }))
      },
    },
  ],
  alias: { "@": path.resolve(root) },
})

type Mounted = {
  draw: (props: object) => void
  run: (change: () => void) => void
  unmount: () => void
}
const loaded = { exports: {} as Record<string, unknown> }
new Function("require", "module", "exports", bundle.outputFiles[0]!.text)(
  createRequire(import.meta.url),
  loaded,
  loaded.exports
)
const { mount, mergeSavedChat } = loaded.exports as {
  mount: (component: "row" | "screen") => Mounted
  mergeSavedChat: (transcript: object, writing: object[]) => object
}

const mounted: Mounted[] = []
after(() => mounted.forEach((screen) => screen.unmount()))

/** Forgets earlier draws, does something, and says how many messages it drew. */
function drawnBy(change: () => void): number {
  draws.clear()
  change()
  return draws.get("article")?.length ?? 0
}

const PAGE = '```viz #p Counter\n<p id="o"></p>\n```'

/** One saved message. */
const message = (index: number, extra: object = {}) => ({
  id: `m${index}`,
  role: index % 2 ? "assistant" : "user",
  content: `message ${index}`,
  status: "completed",
  createdAt: index,
  citations: [],
  citationsSpanFiles: false,
  annotations: [],
  agentRequests: [],
  providerEvents: [],
  notices: [],
  ...extra,
})

/** A chat of ten messages whose fourth reply holds an interactive page. */
const transcript = () => ({
  id: "chat",
  providerId: "codex",
  attachments: [] as object[],
  messages: Array.from({ length: 10 }, (_, index) =>
    message(index, index === 7 ? { content: PAGE } : {})
  ),
})

/** Puts a chat on screen; `draw` changes what it is given. */
function screen(chat: object = transcript()) {
  const view = mount("screen")
  mounted.push(view)
  const hold = {} as {
    editing: { begin: (id: string, text: string) => void; setText: (text: string) => void }
    /** Whether the list last said words are still coming in. */
    revealing?: boolean
  }
  let props: Record<string, unknown> = {
    chat,
    hold,
    running: false,
    drafts: [],
    answers: {},
    saved: {},
    liveEvents: [],
    projects: [],
    typed: 0,
  }
  const draw = (change: object = {}) => {
    props = { ...props, ...change }
    view.draw(props)
  }
  draw()
  return { hold, run: view.run, draw, drawn: (change: object) => drawnBy(() => draw(change)) }
}

test("typing draws no messages", () => {
  const { drawn } = screen()
  for (let typed = 1; typed <= 3; typed++) assert.equal(drawn({ typed }), 0)
})

test("a streamed write draws the reply being written and no other", () => {
  const saved = transcript()
  const reply = (content: string) =>
    message(11, { content, status: "running" })
  const chat = (content: string) => mergeSavedChat(saved, [reply(content)])
  const { drawn } = screen(chat("a"))
  drawn({ running: true })
  for (const content of ["ab", "abc", "abcd"])
    assert.equal(drawn({ chat: chat(content) }), 1)
  assert.equal(drawn({ typed: 1 }), 0)
})

test("a reply that ends after the next one has started doesn't say the next one is over", () => {
  const saved = transcript()
  const chat = (first: string, second: string) =>
    mergeSavedChat(saved, [message(11, { status: first }), message(13, { status: second })])
  const { hold, draw } = screen(mergeSavedChat(saved, [message(11, { status: "running" })]))
  assert.equal(hold.revealing, true)
  draw({ chat: chat("running", "running") })
  draw({ chat: chat("completed", "running") })
  assert.equal(hold.revealing, true)
  draw({ chat: chat("completed", "completed") })
  assert.equal(hold.revealing, false)
})

test("a reply starting or ending draws every message, so its buttons change", () => {
  const { drawn } = screen()
  assert.equal(drawn({ running: true }), 10)
  assert.equal(drawn({ running: false }), 10)
})

test("a finished message is drawn when what it shows changes, though its text doesn't", () => {
  const chat = transcript()
  const { drawn } = screen(chat)
  /** The chat with one message changed, as a new result from the database would be. */
  const withMessage = (index: number, extra: object) => ({
    ...chat,
    messages: chat.messages.map((item, at) => (at === index ? { ...item, ...extra } : item)),
  })
  const changes: [string, object][] = [
    ["a citation", withMessage(1, { citations: [{ id: "c1" }] })],
    ["files named on citations", withMessage(1, { citationsSpanFiles: true })],
    ["thinking", withMessage(1, { thought: "Because.", durationMs: 900 })],
    ["a notice", withMessage(1, { notices: [{ kind: "compaction" }] })],
    ["tool activity", withMessage(1, { providerEvents: [{ id: "e1" }] })],
    ["an answered request", withMessage(1, { agentRequests: [{ id: "r1" }] })],
    ["a handoff", withMessage(1, { continuedWith: { providerId: "claude" } })],
  ]
  for (const [name, next] of changes) {
    assert.ok(drawn({ chat: next }) >= 1, name)
    assert.ok(drawn({ chat }) >= 1, `${name}, removed`)
  }
  const attached = { ...chat, attachments: [{ id: "a1", label: "notes.pdf" }] }
  assert.equal(drawn({ chat: attached }), 1, "an attachment")
  drawn({ chat })

  const note = { id: "n1", number: 1, messageId: "m1", selectedText: "message", note: "why" }
  assert.ok(drawn({ drafts: [note] }) >= 1, "an annotation")
  assert.equal(drawn({ expandedId: "n1" }), 1, "an opened annotation")
  assert.ok(drawn({ drafts: [] }) >= 1, "an annotation removed")
  assert.equal(drawn({ answers: { m1: { q1: { correct: true } } } }), 1, "a quiz answer")
  assert.equal(drawn({ saved: { m1: { q1: { unitId: "u1" } } } }), 1, "a saved quiz")
  assert.equal(drawn({ saved: { m1: { q1: { unitId: "u2" } } } }), 1, "a quiz moved")
  assert.equal(drawn({ actionId: "m3" }), 1, "an action under way")
  assert.equal(drawn({ projects: [{ id: "p1", title: "Algorithms" }] }), 1, "a lab's projects")
})

test("copying, editing and a failed latest reply draw the message they are on", () => {
  const chat = transcript()
  const { drawn, hold, run } = screen(chat)
  draws.clear()
  assert.equal(drawnBy(() => run(() => hold.editing.begin("m2", "message 2"))), 1)
  assert.equal(drawnBy(() => run(() => hold.editing.setText("message 2!"))), 1)

  const failed = {
    ...chat,
    messages: chat.messages.map((item, at) =>
      at === 9 ? { ...item, status: "failed", content: "" } : item
    ),
  }
  drawn({ chat: failed })
  assert.equal(drawn({ chat: { ...failed, lastError: "It broke", lastErrorReason: "turn-failed" } }), 1)
  assert.equal(
    drawn({ chat: { ...failed, lastError: "Out of credit", lastErrorReason: "usage-limit" } }),
    1
  )
})

test("every prop of a message draws it again when it changes, and none when rebuilt the same", () => {
  const actions = {} as MessageRowProps["actions"]
  /** The props, made afresh each time. */
  const base = (): MessageRowProps => ({
    message: message(1) as unknown as MessageRowProps["message"],
    chatId: "chat" as MessageRowProps["chatId"],
    embedded: false,
    latest: false,
    running: false,
    pending: false,
    copied: false,
    today: 0,
    editText: undefined,
    editRemovesLater: false,
    attachments: [],
    mentions: [],
    drillHref: undefined,
    reply: { annotations: [], allAnnotations: [] },
    actions,
  })
  // Both lists are typed to name every prop, so a new one won't compile until it is here.
  const changes: { [Name in keyof Required<MessageRowProps>]: MessageRowProps[Name] } = {
    message: { ...base().message, content: "other" },
    chatId: "other" as MessageRowProps["chatId"],
    embedded: true,
    latest: true,
    running: true,
    pending: true,
    copied: true,
    today: 86_400_000,
    editText: "",
    editRemovesLater: true,
    attachments: [{ id: "a1" }] as unknown as MessageRowProps["attachments"],
    mentions: [{ type: "lesson", id: "u1", label: "Week 1" }],
    drillHref: "/drill",
    reply: undefined,
    actions: { copy: () => {} } as unknown as MessageRowProps["actions"],
  }
  type Reply = NonNullable<MessageRowProps["reply"]>
  const annotation = { id: "n1", messageId: "m1", selectedText: "m", note: "n" }
  const replyChanges: { [Name in keyof Required<Reply>]: Reply[Name] } = {
    annotations: [{ ...annotation, number: 1, isDraft: true }],
    allAnnotations: [annotation],
    expandedAnnotationId: "n1",
    liveEvents: [],
    quizSaving: { saved: {} } as unknown as Reply["quizSaving"],
    answeredQuizzes: {},
    findPage: () => undefined,
    labProjects: [],
    defaultLabProjectId: "p1",
    failure: { reason: "aborted", problem: null, providerId: "codex" } as Reply["failure"],
  }
  // Activity and pages are only there on some replies, so they are asked for by name.
  const view = mount("row")
  mounted.push(view)
  view.draw(base())
  const cases: [string, MessageRowProps][] = [
    ...Object.entries(changes).map(
      ([name, value]): [string, MessageRowProps] => [name, { ...base(), [name]: value }]
    ),
    ...Object.entries(replyChanges).map(([name, value]): [string, MessageRowProps] => [
      `reply.${name}`,
      { ...base(), reply: { ...base().reply!, [name]: value } },
    ]),
  ]
  for (const [name, props] of cases) {
    assert.equal(drawnBy(() => view.draw(props)), 1, name)
    assert.equal(drawnBy(() => view.draw(base())), 1, `${name}, back`)
    assert.equal(drawnBy(() => view.draw(base())), 0, `${name}, rebuilt the same`)
  }
})

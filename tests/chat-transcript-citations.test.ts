/** Checks that a transcript read carries only the citations its replies link to, without passage text. */
import assert from "node:assert/strict"
import test from "node:test"
import { resolveCitation, type ChatCitation, type CitationLink } from "../lib/citations.ts"

/** A stored record of any table. */
type Row = { _id: string; table: string; [key: string]: unknown }
/** The part of a transcript read these tests inspect. */
type Transcript = {
  messages: { content: string; citations: CitationLink[]; citationsSpanFiles: boolean }[]
}

/** Loads the real `workspaceChats.get` handler, resolving Convex's extensionless imports. */
async function getHandler() {
  type ResolveResult = { url: string; format?: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: {
      resolve: (
        specifier: string,
        context: unknown,
        next: (specifier: string, context: unknown) => ResolveResult
      ) => ResolveResult
    }) => { deregister: () => void }
  }
  const hook = registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context)
      } catch (error) {
        if (specifier.startsWith("."))
          for (const suffix of [".js", ".ts"]) {
            try {
              return next(specifier + suffix, context)
            } catch {
              /* Try the next extension. */
            }
          }
        throw error
      }
    },
  })
  try {
    const chats = (await import("../convex/workspaceChats.ts")) as unknown as {
      get: {
        _handler: (ctx: unknown, args: { chatId: string }) => Promise<Transcript>
      }
    }
    return chats.get._handler
  } finally {
    hook.deregister()
  }
}

/** A passage of about a kilobyte, as saved on the reply it was offered to. */
function passage(id: string, filename = "notes.pdf"): ChatCitation {
  return {
    id,
    filename,
    label: `Page ${id.split("_").pop()}`,
    text: "Passage text. ".repeat(72),
    startOffset: 0,
    endOffset: 1_008,
    page: 1,
    projectId: "projects_0",
    sourceId: "sources_0",
  }
}

/** Reads a transcript holding one assistant reply per entry, as a browser would. */
async function read(replies: { content: string; citations?: ChatCitation[]; status?: string }[]) {
  const get = await getHandler()
  const rows: Row[] = [{ _id: "chat", table: "workspaceChats", title: "Fixture", status: "idle" }]
  replies.forEach((reply, index) =>
    rows.push({
      _id: `message_${index}`,
      table: "workspaceChatMessages",
      chatId: "chat",
      role: "assistant",
      status: "completed",
      createdAt: index,
      ...reply,
    })
  )
  const db = {
    get: async (id: string) => rows.find((row) => row._id === id) ?? null,
    query: (table: string) => {
      const chain = {
        withIndex: () => chain,
        order: () => chain,
        collect: async () => rows.filter((row) => row.table === table),
      }
      return chain
    },
  }
  return { transcript: await get({ db }, { chatId: "chat" }), rows }
}

test("a transcript carries only linked citations, with no passage text", async () => {
  const manifest = [passage("c_1"), passage("c_2"), passage("c_3"), passage("c_30")]
  const { transcript, rows } = await read([
    {
      content:
        "One [Page 3](citation:c_3). Again [there](citation:c_3), [Page 1](<citation:c_1>) and [gone](citation:c_9).",
      citations: manifest,
    },
  ])
  const [message] = transcript.messages
  assert.deepEqual(message.citations, [
    { id: "c_1", filename: "notes.pdf", label: "Page 1" },
    { id: "c_3", filename: "notes.pdf", label: "Page 3" },
  ])
  assert.ok(!JSON.stringify(transcript).includes("Passage text"))
  // The stored manifest is what `chatCitations.read` opens from, so it stays whole.
  assert.deepEqual(rows[1].citations, manifest)
})

test("a link resolves as soon as a running reply has streamed it", async () => {
  const manifest = [passage("c_1")]
  const running = { citations: manifest, status: "running" }
  const half = await read([{ ...running, content: "Routing [Page 1](citation:c_" }])
  assert.deepEqual(half.transcript.messages[0].citations, [])
  const whole = await read([{ ...running, content: "Routing [Page 1](citation:c_1)" }])
  assert.equal(
    resolveCitation("citation:c_1", whole.transcript.messages[0].citations)?.label,
    "Page 1"
  )
})

test("a link whose underscores are escaped as Markdown still resolves", async () => {
  // The renderer unescapes the address, so this is a working link to the same passage.
  const { transcript } = await read([
    {
      content: "Routing [Page 1](citation:c\\_1\\_2) and [Page 3](citation:c_3).",
      citations: [passage("c_1_2"), passage("c_3"), passage("c")],
    },
  ])
  assert.deepEqual(
    transcript.messages[0].citations.map((citation: { id: string }) => citation.id),
    ["c_1_2", "c_3"]
  )
})

test("a chip still names its file when the uncited passages come from another", async () => {
  const { transcript } = await read([
    {
      content: "[Page 1](citation:c_1)",
      citations: [passage("c_1"), passage("c_2", "slides.pptx")],
    },
    {
      content: "[Page 1](citation:c_1) [Page 2](citation:c_2)",
      citations: [passage("c_1"), passage("c_2")],
    },
  ])
  assert.equal(transcript.messages[0].citations.length, 1)
  assert.equal(transcript.messages[0].citationsSpanFiles, true)
  assert.equal(transcript.messages[1].citationsSpanFiles, false)
})

test("a chat with no citations reads as empty lists", async () => {
  const { transcript } = await read([
    { content: "General knowledge." },
    { content: "A stale [link](citation:c_1).", citations: [] },
  ])
  for (const message of transcript.messages) {
    assert.deepEqual(message.citations, [])
    assert.equal(message.citationsSpanFiles, false)
  }
})

test("a long chat's transcript is many times smaller than its stored rows", async () => {
  const { transcript, rows } = await read(
    Array.from({ length: 23 }, (_, reply) => ({
      content: `${"An explanation of the idea. ".repeat(20)}[Page 1](citation:r${reply}_1) [Page 2](citation:r${reply}_2)`,
      citations: Array.from({ length: 40 }, (_, index) => passage(`r${reply}_${index}`)),
    }))
  )
  const stored = JSON.stringify(rows.slice(1)).length
  const sent = JSON.stringify(transcript).length
  assert.ok(sent * 8 <= stored, `sent ${sent} of ${stored} stored characters`)
})

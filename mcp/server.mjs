#!/usr/bin/env node
/**
 * Serves Blitz to agents outside the app (Codex, Claude and Gemini agents) over
 * MCP stdio, using the official SDK. The tools cover what a learner can add,
 * read, change and delete in the app: modules, units, sources, lessons, practice
 * questions, cards, exams, recordings, Find sources, `.blitz` files and chats.
 * Studying itself (lessons, answers, exams) stays in the app, and so does
 * making a lab, which needs the learner's agreement. The server also returns
 * the learner's guide to how Blitz works (BLITZ.md).
 *
 * The work is in `blitz.mjs` (progress, material and organising), `read.mjs`,
 * `make.mjs` and `remove.mjs`. Each tool declares how risky it is through
 * annotations. The progress reads also return their data as
 * `structuredContent`, so a client with a UI can use the tool an agent reads.
 * It needs Blitz running on this Mac and holds no state of its own.
 *
 * An optional local module, `host-plugin.mjs`, can add what one host's mini app
 * needs. Its tools are offered only to a client that says it can show MCP Apps,
 * because any other client wouldn't hide app-only tools from its model. A fresh
 * clone doesn't have the module and serves the tools below alone.
 *
 *   node mcp/server.mjs
 */

import { readFileSync } from "node:fs"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { z } from "zod"
import {
  addMaterial,
  BlitzError,
  connect,
  createModule,
  exams,
  listModules,
  ORGANISE_ACTIONS,
  organise,
  readModule,
  recentMaterial,
  today,
  updateUnit,
  weakConcepts,
} from "./blitz.mjs"
import {
  addPastPaper,
  CHAT_ACTIONS,
  findSources,
  importSources,
  makeCards,
  makeMockExam,
  makeQuestions,
  makeRecording,
  MOCK_MINUTES,
  openShared,
  organiseChat,
  PODCAST_MINUTES,
  retry,
  RETRY_KINDS,
  setGoal,
  share,
  SHARE_KINDS,
} from "./make.mjs"
import { listChats, listMade, readCards, readChat, readExam, readLesson, searchMaterial } from "./read.mjs"
import { DELETE_KINDS, remove, restartLesson } from "./remove.mjs"

/** The MCP Apps extension's name in a client's capabilities. */
const APPS_EXTENSION = "io.modelcontextprotocol/ui"

/** Read by the agent when it connects: what Blitz is and how its tools fit together. */
const INSTRUCTIONS =
  "Blitz is the user's study app on their Mac. It teaches their course material back in live Teach sessions, quizzes them on it and runs mock exams. " +
  "A module is a course (e.g. a university module); a unit is a week or a lecture within it. " +
  "To put new material in Blitz: list_modules, read_module to see the existing units, then add_material with an existing unit's title or a new one. " +
  "Downloads that need a sign-in (Canvas, Blackboard) must be saved to a local file first and added as files. " +
  "A unit that has already been taught doesn't use new files until its lesson is updated: add_material and read_module say when that's needed, and update_unit does it, keeping progress and past answers. " +
  "Adding a file that's already in the unit is skipped, so it's safe to add a week's files again. " +
  "To help the user decide what to study: today splits what's due by module, read_module lists gaps in a module's weeks, recent_material shows what's new and untaught, and weak_concepts what isn't sticking. " +
  "read_lesson, read_cards and search_material return the content itself, so use them to answer questions about the course, and read_exam to go through an exam the user has sat. " +
  "The make tools and find_sources run in the background on the user's AI plan, so start one only when the user asks; list_made (or exams, for papers) shows how it got on, and retry tries a failed one again. " +
  "organise renames, archives and moves things, but only when the user asks. " +
  "delete and restart_lesson can't be undone: use them only when the user has named exactly what to delete or start over, and prefer organise's archive_module when they only want a module out of the way. " +
  "Studying happens in the app: give the user the link to teach a unit, take a practice quiz, sit an exam or make a lab. " +
  "When the user asks how Blitz works or where something is in it, read how_blitz_works first. " +
  "Every other tool needs Blitz running on the Mac; if it isn't, say so rather than retrying."

/** Annotations for a tool that only reads Blitz. */
const READS = { readOnlyHint: true, openWorldHint: false }

/**
 * Annotations for a tool that changes the Library and nothing outside it.
 * `add_material` may fetch a public link, but what it changes is still only Blitz.
 */
const WRITES = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
}

/** Annotations for a tool whose change can't be undone, so a client asks the user first. */
const DESTROYS = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: false,
}

/** The arguments of a tool that works on one unit. */
const UNIT_INPUT = {
  module: z.string().describe("The module's title or id."),
  unit: z
    .string()
    .describe("The unit's title (or part of it, if only one matches) or id."),
}

/** The address links start from, reachable from the user's phone where possible. */
const links = z.string()

/** Shape of `today`'s structured result. */
const TODAY_OUTPUT = {
  links,
  xp: z.number(),
  goal: z.number(),
  streak: z.number(),
  longest: z.number(),
  goalMet: z.boolean(),
  answered: z.number(),
  sections: z.number(),
  due: z.number(),
  week: z.array(z.object({ day: z.string(), xp: z.number() })),
  dueByModule: z.array(
    z.object({ id: z.string(), title: z.string(), due: z.number() })
  ),
  resume: z
    .object({
      module: z.string(),
      moduleTitle: z.string(),
      unit: z.string(),
      unitTitle: z.string(),
      detail: z.string(),
    })
    .nullable(),
}

/** Shape of `list_modules`' structured result. */
const LIBRARY_OUTPUT = {
  links,
  modules: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      units: z.number(),
      finished: z.number(),
      next: z.string().nullable(),
      unsorted: z.boolean(),
      lastStudiedAt: z.number().nullable(),
      progress: z.number(),
      due: z.number(),
      archived: z.boolean(),
    })
  ),
}

/** One source in `read_module`'s structured result. */
const SOURCE = z.object({
  id: z.string(),
  name: z.string(),
  status: z.string(),
  unreadable: z.boolean(),
  error: z.string().nullable(),
  addedAt: z.number(),
})

/** Shape of `read_module`'s structured result. */
const MODULE_OUTPUT = {
  id: z.string(),
  title: z.string(),
  archived: z.boolean(),
  links,
  gaps: z
    .object({
      first: z.number(),
      last: z.number(),
      missing: z.array(z.number()),
      untaught: z.array(z.number()),
    })
    .nullable(),
  units: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      week: z.number().nullable(),
      taught: z.number(),
      started: z.boolean(),
      section: z.string().nullable(),
      sectionIndex: z.number().nullable(),
      sectionCount: z.number(),
      questions: z.number(),
      answered: z.number(),
      correct: z.number(),
      addedAt: z.number().nullable(),
      sources: z.array(SOURCE),
      update: z
        .object({
          newFiles: z.array(z.string()),
          running: z.boolean(),
          waitingSections: z.number(),
          error: z.string().nullable(),
        })
        .nullable(),
    })
  ),
  unsorted: z.array(SOURCE),
  references: z.array(SOURCE),
  practice: z.object({
    due: z.number(),
    missed: z.number(),
    unanswered: z.number(),
    weak: z.array(
      z.object({
        title: z.string(),
        unit: z.string(),
        accuracy: z.number().nullable(),
      })
    ),
  }),
}

/** Shape of `recent_material`'s structured result. */
const RECENT_OUTPUT = {
  links,
  days: z.number(),
  items: z.array(
    z.object({
      module: z.string(),
      moduleTitle: z.string(),
      unit: z.string().nullable(),
      unitTitle: z.string().nullable(),
      added: z.number(),
      addedAt: z.number(),
      taught: z.number(),
      started: z.boolean(),
      notInLesson: z.number(),
    })
  ),
}

/** Shape of `weak_concepts`' structured result. */
const WEAK_OUTPUT = {
  links,
  concepts: z.array(
    z.object({
      title: z.string(),
      module: z.string(),
      moduleTitle: z.string(),
      unit: z.string(),
      unitTitle: z.string(),
      accuracy: z.number().nullable(),
      attempts: z.number(),
    })
  ),
}

/** Shape of `exams`' structured result. */
const EXAMS_OUTPUT = {
  id: z.string(),
  title: z.string(),
  links,
  readiness: z.object({
    share: z.number(),
    concepts: z.number(),
    practised: z.number(),
  }),
  papers: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      kind: z.string(),
      status: z.string(),
      questions: z.number(),
      marks: z.number().nullable(),
      minutes: z.number().nullable(),
      best: z.number().nullable(),
      attempts: z.number(),
      inProgress: z.boolean(),
    })
  ),
}

/**
 * Words a failed tool for the agent. The app's own refusals, which Convex
 * carries as an error's `data`, read as they are; anything else says Blitz
 * failed, without Convex's request details or stack.
 */
function failureText(error) {
  if (error instanceof BlitzError) return error.message
  const reason = typeof error?.data === "string" ? error.data : error?.data?.message
  if (typeof reason === "string") return reason
  const message = error instanceof Error ? error.message : String(error)
  const thrown = message.match(/Uncaught Error: ([^\n]+)/)
  return `Blitz failed: ${thrown ? thrown[1].replace(/\s+at handler.*$/, "") : message}`
}

/**
 * Wraps a tool's work: connects to Blitz afresh, so a Blitz started after the
 * agent still works, and turns failures into results the agent can read.
 * Expected failures read as they are; anything else is reported without internals.
 *
 * @param work Takes the connection and arguments, and returns text, or text with its data.
 * @returns The tool's handler.
 */
function tool(work) {
  return async (args) => {
    try {
      const result = await work(await connect(), args)
      if (typeof result === "string")
        return { content: [{ type: "text", text: result }] }
      return {
        content: [{ type: "text", text: result.text }],
        structuredContent: result.data,
      }
    } catch (error) {
      return { content: [{ type: "text", text: failureText(error) }], isError: true }
    }
  }
}

/**
 * Reads the local module, which a fresh clone doesn't have. Any other failure
 * is reported on standard error, so a broken module doesn't look like a missing one.
 *
 * @returns The module, or null without one.
 */
async function localModule() {
  try {
    return await import("./host-plugin.mjs")
  } catch (error) {
    if (error?.code !== "ERR_MODULE_NOT_FOUND")
      console.error(`Couldn't load host-plugin.mjs: ${error}`)
    return null
  }
}

const server = new McpServer(
  {
    name: "blitz",
    title: "Blitz",
    version: "0.1.0",
    icons: [
      {
        src: `data:image/svg+xml;base64,${readFileSync(new URL("./icon.svg", import.meta.url)).toString("base64")}`,
        mimeType: "image/svg+xml",
        sizes: ["any"],
      },
    ],
  },
  { instructions: INSTRUCTIONS }
)

server.registerTool(
  "today",
  {
    description:
      "What Blitz shows on its Library today: streak, XP against the daily goal, concepts due for review, and the lesson to continue, with links.",
    annotations: READS,
    outputSchema: TODAY_OUTPUT,
  },
  tool((blitz) => today(blitz))
)

server.registerTool(
  "list_modules",
  {
    description:
      "Every module in the Library with its units' Teach progress, the next unit to study, and a link.",
    annotations: READS,
    outputSchema: LIBRARY_OUTPUT,
  },
  tool((blitz) => listModules(blitz))
)

server.registerTool(
  "how_blitz_works",
  {
    description:
      "The learner's guide to Blitz (BLITZ.md): its screens, projects and units, Teach, practice, exam mode, chat, audio, settings and phone use. Read it before explaining how Blitz works or where something is in the app.",
    annotations: READS,
  },
  // The guide ships beside this server, so it works even when Blitz isn't running.
  async () => {
    try {
      const text = readFileSync(new URL("../BLITZ.md", import.meta.url), "utf8")
      return { content: [{ type: "text", text }] }
    } catch {
      return {
        content: [{ type: "text", text: "This copy of Blitz has no BLITZ.md guide." }],
        isError: true,
      }
    }
  }
)

server.registerTool(
  "read_module",
  {
    description:
      "One module's learning path: each unit with its sources, how much has been taught and a link to teach it, plus sources not yet in a unit.",
    inputSchema: {
      module: z
        .string()
        .describe(
          "The module's title (or part of it, if only one matches) or id."
        ),
    },
    annotations: READS,
    outputSchema: MODULE_OUTPUT,
  },
  tool((blitz, args) => readModule(blitz, args.module))
)

server.registerTool(
  "create_module",
  {
    description:
      "Creates an empty module in the Library, e.g. for a new course.",
    inputSchema: {
      title: z
        .string()
        .describe('The module\'s title, e.g. "Software Engineering".'),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => createModule(blitz, args.title))
)

server.registerTool(
  "add_material",
  {
    description:
      "Adds lecture slides, notes, transcripts or readings to a unit, ready to teach: local files (PDF, PowerPoint, Word, Markdown, text, HTML, .vtt or .srt subtitles, CSV, JSON or code), " +
      "public links, and/or notes written out. Creates the unit when no existing unit has that title. Reports each item separately.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      unit: z
        .string()
        .describe(
          'An existing unit\'s title or id, or the title for a new unit, e.g. "Week 4: Normalisation".'
        ),
      files: z
        .array(z.string())
        .optional()
        .describe("Absolute paths of files on this Mac. Optional."),
      links: z
        .array(z.string())
        .optional()
        .describe("Public http(s) links to PDFs, slides or pages. Optional."),
      notes: z
        .string()
        .optional()
        .describe("Notes to add as a Markdown source. Optional."),
      notes_title: z
        .string()
        .optional()
        .describe("A title for the notes. Optional: their first line."),
      update_lesson: z
        .boolean()
        .optional()
        .describe(
          "Also update the unit's lesson from what was added, if it already has one. Optional: otherwise the reply says when an update is needed."
        ),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => addMaterial(blitz, args))
)

server.registerTool(
  "update_unit",
  {
    description:
      "Updates a unit's lesson from files added after it was planned: works out which sections they change, adds sections for new topics, and queues only those to be taught. Progress, answers and past lessons are kept. " +
      "Starts in the background and returns at once; read_module shows when it has finished.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      unit: z.string().describe("The unit's title (or part of it, if only one matches) or id."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => updateUnit(blitz, args))
)

server.registerTool(
  "recent_material",
  {
    description:
      "Material added to the Library recently: each unit that got new files, how many, and whether it's been taught or needs update_unit.",
    inputSchema: {
      days: z
        .number()
        .optional()
        .describe("How many days back to look, 1 to 60. Optional: 7."),
    },
    annotations: READS,
    outputSchema: RECENT_OUTPUT,
  },
  tool((blitz, args) => recentMaterial(blitz, args))
)

server.registerTool(
  "weak_concepts",
  {
    description:
      "The concepts the user keeps getting wrong, weakest first, across every module or one, with the unit each belongs to.",
    inputSchema: {
      module: z
        .string()
        .optional()
        .describe("A module's title or id. Optional: every module."),
      limit: z
        .number()
        .optional()
        .describe("How many to list, 1 to 50. Optional: 10."),
    },
    annotations: READS,
    outputSchema: WEAK_OUTPUT,
  },
  tool((blitz, args) => weakConcepts(blitz, args))
)

server.registerTool(
  "exams",
  {
    description:
      "A module's exam prep: how ready Blitz estimates the user is, and its past and mock papers with their best scores. read_exam has the questions of one they've sat. Sitting a paper happens in the app.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
    },
    annotations: READS,
    outputSchema: EXAMS_OUTPUT,
  },
  tool((blitz, args) => exams(blitz, args.module))
)

server.registerTool(
  "organise",
  {
    description:
      "Tidies the Library without deleting anything: rename_module, archive_module or restore_module (archiving keeps material, answers and review schedules); " +
      "create_unit, empty; rename_unit; move_unit to a position in the learning path; move_source to another unit, or out of every unit when no unit is given; " +
      "share_source with one more unit; make_reference, so a source backs up every unit; rename_source. " +
      "Use read_module first to see the names.",
    inputSchema: {
      action: z.enum(ORGANISE_ACTIONS).describe("What to change."),
      module: z.string().describe("The module's title or id."),
      unit: z
        .string()
        .optional()
        .describe(
          "rename_unit and move_unit: the unit's title or id. move_source: the unit it moves to; leave out to unsort it. share_source: the unit that should use it too."
        ),
      title: z
        .string()
        .optional()
        .describe("rename_module, rename_unit, rename_source and create_unit: the new title."),
      position: z
        .number()
        .optional()
        .describe("move_unit: the position to move to, counting from 1."),
      source: z
        .string()
        .optional()
        .describe(
          "The source actions: the source's id, or its file name (or part of it) when no other source shares it."
        ),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => organise(blitz, args))
)

server.registerTool(
  "read_lesson",
  {
    description:
      "What a unit's lesson says: its sections, which have been taught, and their text. For a long lesson, ask for one section.",
    inputSchema: {
      ...UNIT_INPUT,
      section: z
        .number()
        .optional()
        .describe("Only this section, by its number from 1. Optional: every section."),
    },
    annotations: READS,
  },
  tool((blitz, args) => readLesson(blitz, args))
)

server.registerTool(
  "search_material",
  {
    description:
      "Finds passages in the user's own course material, with the file and the page, slide or time each is from. Use it to answer from their sources.",
    inputSchema: {
      query: z.string().describe("What to look for: a few key words or a question."),
      module: z
        .string()
        .optional()
        .describe("A module's title or id. Optional: every module, with fewer passages from each."),
    },
    annotations: READS,
  },
  tool((blitz, args) => searchMaterial(blitz, args))
)

server.registerTool(
  "read_cards",
  {
    description: "A unit's cards: the question, the idea, and any example or common mistake.",
    inputSchema: UNIT_INPUT,
    annotations: READS,
  },
  tool((blitz, args) => readCards(blitz, args))
)

server.registerTool(
  "read_exam",
  {
    description:
      "An exam the user has sat: every question of their latest attempt with their answer, its marks and feedback, the right answer and the mark scheme. Use it to go through a mock exam or past paper with them. A paper they haven't sat isn't shown.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      paper: z.string().describe("The paper's title (or part of it, if only one matches) or id. exams lists them."),
      question: z
        .string()
        .optional()
        .describe('Only this question, by its label on the paper, such as "3" or "2b". Optional: every question.'),
    },
    annotations: READS,
  },
  tool((blitz, args) => readExam(blitz, args))
)

server.registerTool(
  "list_made",
  {
    description:
      "What Blitz has made for a module or is making now, with ids and links: practice questions and cards by unit, recordings, labs, and Find sources searches with their numbered results. Exam papers are in exams.",
    inputSchema: { module: z.string().describe("The module's title or id.") },
    annotations: READS,
  },
  tool((blitz, args) => listMade(blitz, args))
)

server.registerTool(
  "list_chats",
  {
    description: "The user's 60 most recent chats in Blitz, with their module, ids and links. Lessons aren't listed.",
    inputSchema: {
      archived: z.boolean().optional().describe("List archived chats instead. Optional."),
    },
    annotations: READS,
  },
  tool((blitz, args) => listChats(blitz, args))
)

server.registerTool(
  "read_chat",
  {
    description: "The latest messages of one of the user's chats in Blitz, oldest first.",
    inputSchema: {
      chat: z.string().describe("The chat's title (or part of it, if only one matches) or id."),
      limit: z.number().optional().describe("How many messages, 1 to 200. Optional: 20."),
    },
    annotations: READS,
  },
  tool((blitz, args) => readChat(blitz, args))
)

server.registerTool(
  "organise_chat",
  {
    description:
      "Changes one chat without deleting it: rename, pin, unpin, archive, restore, or file it under a module. A chat with files stored in the module it is in can't move.",
    inputSchema: {
      action: z.enum(CHAT_ACTIONS).describe("What to change."),
      chat: z.string().describe("The chat's title or id."),
      title: z.string().optional().describe("rename: the new title."),
      module: z.string().optional().describe("file: the module's title or id."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => organiseChat(blitz, args))
)

server.registerTool(
  "make_questions",
  {
    description:
      "Writes more practice questions for a unit from its material. Runs in the background on the user's AI plan.",
    inputSchema: {
      ...UNIT_INPUT,
      count: z.number().optional().describe("How many, 1 to 30. Optional: 15."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => makeQuestions(blitz, args))
)

server.registerTool(
  "make_cards",
  {
    description:
      "Writes a unit's cards from its lesson, replacing the ones it has, which can't be brought back. The unit needs at least one taught section. Runs in the background on the user's AI plan.",
    inputSchema: UNIT_INPUT,
    // The unit's present cards are gone once the new ones are written.
    annotations: DESTROYS,
  },
  tool((blitz, args) => makeCards(blitz, args))
)

server.registerTool(
  "make_mock_exam",
  {
    description:
      "Writes a mock exam from a module's units, in the style of its past papers when it has any. Runs in the background on the user's AI plan; exams shows when it's ready.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      units: z
        .array(z.string())
        .optional()
        .describe("Titles or ids of the units it covers. Optional: every unit with material."),
      minutes: z
        .literal(MOCK_MINUTES)
        .optional()
        .describe("How long it lasts: 30, 60 or 90. Optional: 60."),
      instructions: z
        .string()
        .optional()
        .describe('What the paper should be like, e.g. "only written questions". Up to 1,000 characters. Optional.'),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => makeMockExam(blitz, args))
)

server.registerTool(
  "add_past_paper",
  {
    description:
      "Adds a past exam paper, with its mark scheme if there is one, to a module's exams so the user can sit it. Scanned PDFs work with some AI providers. Its questions are read in the background on the user's AI plan.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      file: z.string().describe("Absolute path of the paper on this Mac: PDF, text or Markdown."),
      mark_scheme: z
        .string()
        .optional()
        .describe("Absolute path of its mark scheme or solutions. Optional."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => addPastPaper(blitz, args))
)

server.registerTool(
  "make_recording",
  {
    description:
      "Makes a podcast about a module or unit, or an audiobook that reads one source aloud. Runs in the background, one at a time for each module; a podcast's script is written on the user's AI plan.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      kind: z.enum(["podcast", "audiobook"]).describe("Which to make."),
      unit: z
        .string()
        .optional()
        .describe("podcast: the unit it covers. Optional: the whole module."),
      minutes: z
        .literal(PODCAST_MINUTES)
        .optional()
        .describe("podcast: 15, 30, 60 or 90. Optional: 15."),
      focus: z
        .string()
        .optional()
        .describe("podcast: what to concentrate on, up to 500 characters. Optional."),
      source: z.string().optional().describe("audiobook: the source's file name or id."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => makeRecording(blitz, args))
)

server.registerTool(
  "find_sources",
  {
    description:
      "Searches the web for sources on a topic for a module. Nothing is added: list_made shows the results, and import_sources adds the ones the user wants. Runs in the background on the user's AI plan.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      request: z
        .string()
        .describe('What to find, e.g. "worked examples of B+ tree deletion". Up to 2,000 characters.'),
    },
    annotations: { ...WRITES, openWorldHint: true },
  },
  tool((blitz, args) => findSources(blitz, args))
)

server.registerTool(
  "import_sources",
  {
    description:
      "Adds chosen results of a finished find_sources search to a unit. Show the user the results from list_made and let them choose first.",
    inputSchema: {
      module: z.string().describe("The module's title or id."),
      search: z.string().describe("The search's id, or what was asked for."),
      numbers: z.array(z.number()).describe("Which results to add, by their numbers in list_made."),
      unit: z
        .string()
        .optional()
        .describe("The unit to add them to, by title or id. Optional: a new unit for the search."),
    },
    annotations: { ...WRITES, openWorldHint: true },
  },
  tool((blitz, args) => importSources(blitz, args))
)

server.registerTool(
  "retry",
  {
    description:
      "Tries something again that failed: a source that couldn't be read, an exam paper, a recording or a Find sources search.",
    inputSchema: {
      kind: z.enum(RETRY_KINDS).describe("What failed."),
      module: z.string().describe("The module it's in, by title or id."),
      name: z.string().describe("Its title or id."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => retry(blitz, args))
)

server.registerTool(
  "share",
  {
    description:
      "Saves a module, unit, exam paper, lab or recording as a .blitz file on this Mac, for the user to send to someone else with Blitz. It leaves out answers, progress and chats. It never replaces a file, and nothing is sent.",
    inputSchema: {
      kind: z.enum(SHARE_KINDS).describe("What to share."),
      module: z.string().describe("The module, or the module it's in, by title or id."),
      name: z
        .string()
        .optional()
        .describe("The unit, paper, lab or recording, by title or id. Not needed for a module."),
      originals: z
        .boolean()
        .optional()
        .describe("Include the course files themselves, not only their text. Optional: left out."),
      folder: z.string().optional().describe("Where to save it. Optional: Downloads."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => share(blitz, args))
)

server.registerTool(
  "open_shared",
  {
    description: "Adds everything in a .blitz file someone shared to a module, or to a new one.",
    inputSchema: {
      file: z.string().describe("Absolute path of the .blitz file on this Mac."),
      module: z
        .string()
        .optional()
        .describe("The module to add it to, by title or id. Optional: a new one named after the file."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => openShared(blitz, args))
)

server.registerTool(
  "set_goal",
  {
    description: "Sets the user's daily XP goal, the hour of their desktop reminder, or both. Returns both.",
    inputSchema: {
      daily_goal: z.number().optional().describe("XP a day, 10 to 500. Optional."),
      reminder_hour: z
        .number()
        .nullable()
        .optional()
        .describe("The hour to remind them, 0 to 23, or null to turn the reminder off. Optional."),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => setGoal(blitz, args))
)

server.registerTool(
  "restart_lesson",
  {
    description:
      "Starts a unit's lesson over from a new plan the next time it's opened. The current lesson can't be brought back; answers and XP are kept. To add new files to a lesson, use update_unit instead.",
    inputSchema: {
      module: z.string().describe("The module's whole title or its id."),
      unit: z.string().describe("The unit's whole title or its id."),
    },
    annotations: DESTROYS,
  },
  tool((blitz, args) => restartLesson(blitz, args))
)

server.registerTool(
  "delete",
  {
    description:
      "Deletes a module, unit, source, exam paper, recording, lab, failed source search or chat. It can't be undone, so use it only when the user has asked to delete exactly this. " +
      "Deleting a module also takes its study out of the user's XP and streak. A unit's files are kept; a lab's folder goes with it. To put a module away, use organise's archive_module instead.",
    inputSchema: {
      kind: z.enum(DELETE_KINDS).describe("What to delete."),
      name: z.string().describe("Its whole title or its id. Part of a title isn't enough, and a chat needs its id from list_chats."),
      module: z
        .string()
        .optional()
        .describe("The module it's in, by whole title or id. Not needed for a module or a chat."),
      move_to: z
        .string()
        .optional()
        .describe("unit: the unit that takes its files and questions, by whole title or id. Optional: they're left unsorted."),
    },
    annotations: DESTROYS,
  },
  tool((blitz, args) => remove(blitz, args))
)

// The local module's tools stay off until the client has introduced itself. Their `enabled` flag
// is set directly, because `enable()` would announce a list change nobody needs.
const local = await localModule()
const appOnly = local?.register(server) ?? []
for (const item of appOnly) item.enabled = false
server.server.oninitialized = () => {
  const showsApps =
    server.server.getClientCapabilities()?.extensions?.[APPS_EXTENSION]
  if (showsApps) for (const item of appOnly) item.enabled = true
}

await server.connect(new StdioServerTransport())

#!/usr/bin/env node
/**
 * Serves Blitz to agents outside the app (Codex, Claude and Gemini agents) over
 * MCP stdio, using the official SDK: what's due today, the Library, a module's
 * units and gaps, recent material, weak concepts and exam papers; creating
 * modules, adding material to a unit, updating a unit's lesson from files that
 * arrived after it was planned, and tidying modules, units and sources. It also
 * returns the learner's guide to how Blitz works (BLITZ.md). Each
 * tool declares how risky it is through annotations. The reads also return
 * their data as `structuredContent`, so a client with a UI can use the tool an
 * agent reads.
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

/** The MCP Apps extension's name in a client's capabilities. */
const APPS_EXTENSION = "io.modelcontextprotocol/ui"

/** Read by the agent when it connects: what Blitz is and how its tools fit together. */
const INSTRUCTIONS =
  "Blitz is the user's study app on their Mac. It teaches their course material back in live Teach sessions, drills it and runs mock exams. " +
  "A module is a course (e.g. a university module); a unit is a week or a lecture within it. " +
  "To put new material in Blitz: list_modules, read_module to see the existing units, then add_material with an existing unit's title or a new one. " +
  "Downloads that need a sign-in (Canvas, Blackboard) must be saved to a local file first and added as files. " +
  "A unit that has already been taught doesn't use new files until its lesson is updated: add_material and read_module say when that's needed, and update_unit does it, keeping progress and past answers. " +
  "Adding a file that's already in the unit is skipped, so it's safe to add a week's files again. " +
  "To help the user decide what to study: today splits what's due by module, read_module lists gaps in a module's weeks, recent_material shows what's new and untaught, and weak_concepts what isn't sticking. " +
  "organise renames, archives and moves things, but only when the user asks. " +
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
      const text =
        error instanceof BlitzError
          ? error.message
          : `Blitz failed: ${error instanceof Error ? error.message : String(error)}`
      return { content: [{ type: "text", text }], isError: true }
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
      "Adds lecture slides, notes, transcripts or readings to a unit, ready to teach: local files (PDF, PowerPoint, Markdown, text, HTML), " +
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
      "A module's exam prep: how ready Blitz estimates the user is, and its past and mock papers with their best scores. Sitting a paper happens in the app.",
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
      "rename_unit; move_unit to a position in the learning path; move_source to another unit, or out of every unit when no unit is given. " +
      "Use read_module first to see the names.",
    inputSchema: {
      action: z.enum(ORGANISE_ACTIONS).describe("What to change."),
      module: z.string().describe("The module's title or id."),
      unit: z
        .string()
        .optional()
        .describe(
          "rename_unit and move_unit: the unit's title or id. move_source: the unit it moves to; leave out to unsort it."
        ),
      title: z
        .string()
        .optional()
        .describe("rename_module and rename_unit: the new title."),
      position: z
        .number()
        .optional()
        .describe("move_unit: the position to move to, counting from 1."),
      source: z
        .string()
        .optional()
        .describe(
          "move_source: the source's id, or its file name (or part of it) when no other source shares it."
        ),
    },
    annotations: WRITES,
  },
  tool((blitz, args) => organise(blitz, args))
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

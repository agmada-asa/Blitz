/** Defines the persisted Blitz data model and the indexes used by app queries. */

import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"
import { chatAccessField } from "./accessFields"
import { citationFields } from "./citationFields"
import { examAnswerFields, examQuestionFields, examResultFields } from "./examFields"
import { labAppFields, labAttachedFields } from "./labFields"
import { mentionFields } from "./mentionFields"
import { refreshDeckFields } from "./refreshFields"
import { reviewMemoryFields } from "./reviewFields"
import {
  contextCompactionFields,
  contextUsageFields,
  preparedBasisFields,
  providerEventFields,
  teachOutlineFields,
  teachPendingSectionFields,
  teachUpdateRecordFields,
  teachUpdateRunFields,
  teachRedoStyleField,
  teachSectionPlanFields,
  turnNoticeFields,
} from "./teachFields"
import { spokenVoice } from "./voiceFields"

/**
 * Question formats stored in the new learning-item table. The structured
 * formats (cloze, ordering, matching, code output) are answered with a list
 * of strings; see `lib/learning/core.ts` for how each is scored.
 */
const learningItemType = v.union(
  v.literal("explain"),
  v.literal("single-choice"),
  v.literal("multiple-answer"),
  v.literal("true-false"),
  v.literal("cloze"),
  v.literal("ordering"),
  v.literal("matching"),
  v.literal("code-output")
)

/** Stable option payload shared by choice learning items. */
const learningOption = v.object({
  id: v.string(),
  text: v.string(),
})

/** Immutable prompt snapshot and learner-owned answer state from the retired written practice. */
const writingActivityItem = v.object({
  itemId: v.id("learningItems"),
  title: v.string(),
  prompt: v.string(),
  sourceLabels: v.array(v.string()),
  reference: v.string(),
  answer: v.optional(v.string()),
  revealed: v.boolean(),
})

/** Bounded, user-visible research lifecycle event with no model internals. */
const researchActivityEvent = v.object({
  stage: v.union(
    v.literal("queued"),
    v.literal("running"),
    v.literal("searching"),
    v.literal("synthesizing"),
    v.literal("completed"),
    v.literal("failed")
  ),
  label: v.optional(v.string()),
  query: v.optional(v.string()),
  tool: v.optional(v.literal("web_search")),
  occurredAt: v.number(),
  elapsedMs: v.number(),
})

/** Convex schema for projects, uploaded sources, generated cards, and attempts. */
export default defineSchema({
  projects: defineTable({
    /** Transitional metadata retained for legacy standalone agent tasks. */
    agentAutonomy: v.optional(
      v.union(v.literal("approval"), v.literal("project"), v.literal("full"))
    ),
    agentInstructions: v.optional(v.string()),
    /** Five-step length preference copied into each new content generation job. */
    contentDepth: v.optional(v.number()),
    title: v.string(),
    /**
     * One of `PROJECT_COLOURS` in `lib/project-look.ts`, shown behind the project's icon. Unset on
     * projects made before looks existed, until the Library gives them one.
     */
    colour: v.optional(v.string()),
    /** One of the icon keys in `lib/project-look.ts`. Unset shows the first letters of the name. */
    icon: v.optional(v.string()),
    /** Set once the learner chooses an icon, or letters; after that Blitz never changes the icon. */
    iconChosen: v.optional(v.boolean()),
    /** Set while the project is archived; archived projects keep all their data and are hidden from the Library grid. */
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    /** Optional stable key for the project-local desktop workspace. */
    workspaceKey: v.optional(v.string()),
    /** Optional relative workspace directory retained for desktop clients. */
    workspaceRelativePath: v.optional(v.string()),
  }).index("by_createdAt", ["createdAt"]),

  /**
   * One teachable block of a module, such as a week or a lecture. Uploads are
   * grouped into units, and each unit has its own Teach session.
   */
  units: defineTable({
    projectId: v.id("projects"),
    title: v.string(),
    /** Whether the title was suggested by Blitz or set by the learner. */
    titleSource: v.union(v.literal("auto"), v.literal("user")),
    /** Position in the module's learning path; lower comes first. */
    order: v.number(),
    /** When the learner first started this unit in Teach or answered one of its questions. */
    startedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_project_order", ["projectId", "order"]),

  sources: defineTable({
    projectId: v.id("projects"),
    /** Unit this source teaches; unset for sources imported before units existed. */
    unitId: v.optional(v.id("units")),
    /**
     * When the source was filed in its current `unitId`, if later than its
     * upload: a file moved, or promoted from a shared unit, is new to that
     * unit's lesson from this time.
     */
    unitAddedAt: v.optional(v.number()),
    /**
     * `reference` marks a whole book or other very large source. It belongs to
     * the module rather than one unit, and Teach searches it for passages
     * relevant to whatever is being taught.
     */
    role: v.optional(v.literal("reference")),
    filename: v.string(),
    kind: v.union(
      v.literal("pdf"),
      v.literal("markdown"),
      v.literal("text"),
      v.literal("paste")
    ),
    extractedText: v.string(),
    originalUrl: v.optional(v.string()),
    /** Deterministic import identity used to make retries idempotent. */
    importFingerprint: v.optional(v.string()),
    status: v.union(
      v.literal("processing"),
      v.literal("ready"),
      v.literal("failed")
    ),
    summary: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    /** Project-local file key; never an absolute path. */
    relativeKey: v.optional(v.string()),
    /** MIME type reported by the upload adapter. */
    mimeType: v.optional(v.string()),
    /** Original file size in bytes, when available. */
    sizeBytes: v.optional(v.number()),
    /** Content hash used for duplicate detection and retry idempotency. */
    contentHash: v.optional(v.string()),
    /** True when original bytes are retained but no deterministic parser exists. */
    unsupported: v.optional(v.boolean()),
  })
    .index("by_project", ["projectId"])
    .index("by_project_fingerprint", ["projectId", "importFingerprint"])
    .index("by_project_contentHash", ["projectId", "contentHash"])
    .index("by_unit", ["unitId"])
    .index("by_project_role", ["projectId", "role"]),

  /**
   * Extra units a source also teaches, beyond its own `sources.unitId`. A
   * file such as a formula sheet can belong to several weeks without being
   * stored twice. Read a unit's sources through `convex/sourceUnits.ts`, which
   * combines both, rather than the `sources.by_unit` index alone.
   */
  sourceUnitLinks: defineTable({
    projectId: v.id("projects"),
    sourceId: v.id("sources"),
    unitId: v.id("units"),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_unit", ["unitId"])
    .index("by_source", ["sourceId"]),

  topics: defineTable({
    projectId: v.id("projects"),
    parentTopicId: v.optional(v.id("topics")),
    title: v.string(),
    excludedFromFeed: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId"]),

  concepts: defineTable({
    projectId: v.id("projects"),
    /** Unit whose Teach session introduced this concept. */
    unitId: v.optional(v.id("units")),
    topicId: v.optional(v.id("topics")),
    title: v.string(),
    /** Other source terms that refer to this same taught idea. */
    aliases: v.optional(v.array(v.string())),
    sourceIds: v.array(v.id("sources")),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_title", ["projectId", "title"]),


  learningItems: defineTable({
    projectId: v.id("projects"),
    conceptId: v.id("concepts"),
    /** Unit whose Teach session produced this item. */
    unitId: v.optional(v.id("units")),
    /**
     * Stable `<messageId>:<quizId>` identity for a question asked inside a
     * Teach session or saved from a chat reply, so answering or saving it
     * twice reuses one item.
     */
    teachKey: v.optional(v.string()),
    /**
     * `teach` for lesson quizzes, `bank` for generated practice questions,
     * `chat` for chat quizzes the learner saved to a unit, `exam` for choice
     * questions on an exam paper. Exam items stay out of the feed and drills
     * so a paper's answers are not shown before it is taken.
     */
    origin: v.optional(
      v.union(v.literal("teach"), v.literal("bank"), v.literal("chat"), v.literal("exam"))
    ),
    /**
     * Outcome and time of the latest answer, kept on the item so drills and
     * the feed can rank questions without reading every answer event.
     */
    lastOutcome: v.optional(v.union(v.literal("correct"), v.literal("incorrect"))),
    lastAnsweredAt: v.optional(v.number()),
    sourceIds: v.array(v.id("sources")),
    type: learningItemType,
    title: v.string(),
    body: v.string(),
    /** Optional longer explanation for the walkthrough card's back face. */
    deepExplanation: v.optional(v.string()),
    /** Last lesson rewrite; answer events continue to refer to this stable item. */
    updatedAt: v.optional(v.number()),
    /** Superseded lessons stay stored for study history but leave live views. */
    archivedAt: v.optional(v.number()),
    /** Source locations supplied by the agent for this lesson. */
    sourceReferences: v.optional(v.array(v.object({
      sourceId: v.id("sources"),
      locator: v.string(),
    }))),
    question: v.optional(v.string()),
    options: v.optional(v.array(learningOption)),
    correctOptionId: v.optional(v.string()),
    /**
     * Multiple-answer: the correct set. Ordering: every option id in the
     * correct order. Matching: the matching option id for each prompt.
     */
    correctOptionIds: v.optional(v.array(v.string())),
    correctAnswer: v.optional(v.boolean()),
    /** Matching: the left-hand items, each paired with one option. */
    matchPrompts: v.optional(v.array(v.string())),
    /**
     * Cloze: accepted answers for each numbered blank, in blank order.
     * Code output: a single entry listing the accepted outputs.
     */
    acceptedAnswers: v.optional(v.array(v.array(v.string()))),
    order: v.number(),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_project_order", ["projectId", "order"])
    .index("by_project_teachKey", ["projectId", "teachKey"])
    .index("by_unit", ["unitId"])
    // Finds a question by its wording; see `search.ts`.
    .searchIndex("search_question", {
      searchField: "question",
      filterFields: ["projectId"],
    }),

  /** One run that writes practice questions for a unit's question bank. */
  questionGenerations: defineTable({
    projectId: v.id("projects"),
    unitId: v.id("units"),
    status: v.union(
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed")
    ),
    requestedCount: v.number(),
    createdCount: v.number(),
    /** Questions dropped by validation. */
    rejectedCount: v.optional(v.number()),
    error: v.optional(v.string()),
    /** The questions came in a shared file rather than from a run here, so it isn't announced as finished work. */
    received: v.optional(v.boolean()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_unit_startedAt", ["unitId", "startedAt"])
    .index("by_startedAt", ["startedAt"])
    .index("by_project", ["projectId"]),

  /**
   * One run that writes a unit's refresher deck from its Teach lesson, and the
   * deck once it is ready. A unit keeps its newest decks; the latest ready one
   * is shown. While `running`, `startedAt` acts as the run's lease.
   */
  refreshDecks: defineTable({
    projectId: v.id("projects"),
    unitId: v.id("units"),
    status: v.union(v.literal("running"), v.literal("ready"), v.literal("failed")),
    /** Learner-facing reason a run failed. */
    error: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    /** Teach session the deck was written from. */
    chatId: v.optional(v.id("workspaceChats")),
    /** When the newest lesson reply used was written. */
    lessonAt: v.optional(v.number()),
    /** `refreshLessonKey` of the lesson used; the deck is out of date once the lesson's key differs. */
    lessonKey: v.optional(v.string()),
    /** Set on a deck that came in a `.blitz` file, written from the sender's copy of the lesson. */
    received: v.optional(v.boolean()),
    deck: v.optional(refreshDeckFields),
  })
    .index("by_unit_startedAt", ["unitId", "startedAt"])
    .index("by_unit_status_startedAt", ["unitId", "status", "startedAt"])
    .index("by_project", ["projectId"]),

  /** An app an agent built in a project's `Labs/` folder; see `labApps.ts`. */
  labs: defineTable({
    projectId: v.id("projects"),
    /** The unit whose material it was made from; unset for the whole module. */
    unitId: v.optional(v.id("units")),
    /** What the learner first asked for. */
    request: v.string(),
    /** What came with the request, kept so making it again takes the same things. */
    attached: v.optional(labAttachedFields),
    /** From its `lab.json`; unset until that has been written, which is when it can be opened. */
    title: v.optional(v.string()),
    summary: v.optional(v.string()),
    app: labAppFields,
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_project_createdAt", ["projectId", "createdAt"]),

  /**
   * A past paper imported from an upload, or a mock paper written from a
   * module's units. While `processing`, a background run extracts or writes
   * the questions; `runStartedAt` identifies that run and acts as its lease.
   */
  examPapers: defineTable({
    projectId: v.id("projects"),
    kind: v.union(v.literal("past"), v.literal("mock")),
    title: v.string(),
    status: v.union(v.literal("processing"), v.literal("ready"), v.literal("failed")),
    /** Learner-facing reason the last run failed. */
    error: v.optional(v.string()),
    /** Past papers: the uploaded paper, stored as a module source with no unit. */
    sourceId: v.optional(v.id("sources")),
    /** Past papers: optional uploaded solutions or mark scheme. */
    solutionsSourceId: v.optional(v.id("sources")),
    /** Mock papers: units the paper covers. */
    unitIds: v.optional(v.array(v.id("units"))),
    /** Mock papers: module sources attached to the request, which the paper draws on whichever unit they are in. */
    attachedSourceIds: v.optional(v.array(v.id("sources"))),
    /** Mock papers: optional learner guidance for length, question format, topics, or difficulty, capped at 1,000 characters. */
    generationGuidance: v.optional(v.string()),
    /**
     * Time allowed in minutes: stated on a past paper, or for a mock, fixed
     * when it was asked for or set from its instructions once it is written.
     */
    durationMinutes: v.optional(v.number()),
    /** Total marks printed on a past paper, when stated. */
    statedTotalMarks: v.optional(v.number()),
    /** Sum of question marks, set when the paper is ready. */
    totalMarks: v.optional(v.number()),
    /** Empty until the paper is ready. */
    questions: v.array(examQuestionFields),
    /** Questions dropped by validation. */
    rejectedCount: v.optional(v.number()),
    /** Past papers: the paper had no text layer and was read from its pages as a document. */
    readFromScan: v.optional(v.boolean()),
    /** Came in a shared file rather than from a run here, so it isn't announced as finished work. */
    received: v.optional(v.boolean()),
    runStartedAt: v.number(),
    finishedAt: v.optional(v.number()),
    createdAt: v.number(),
    /**
     * Set when the learner deletes a past paper. The row stays, emptied of
     * questions and attempts, so its uploaded files stay out of the module's
     * units; every exam view skips it. Deleted mock papers are removed.
     */
    deletedAt: v.optional(v.number()),
  })
    .index("by_project_createdAt", ["projectId", "createdAt"])
    .index("by_project_source", ["projectId", "sourceId"])
    .index("by_createdAt", ["createdAt"]),

  /**
   * One sitting of an exam paper. Answers autosave while `in_progress`, so a
   * reload resumes. On submit, choice questions are marked at once and
   * written answers wait for a background grading run.
   */
  examAttempts: defineTable({
    projectId: v.id("projects"),
    paperId: v.id("examPapers"),
    status: v.union(v.literal("in_progress"), v.literal("submitted")),
    durationMinutes: v.number(),
    startedAt: v.number(),
    /** Answers are accepted until shortly after this time. */
    deadlineAt: v.number(),
    updatedAt: v.number(),
    answers: v.array(examAnswerFields),
    submittedAt: v.optional(v.number()),
    /** Set when time ran out before the learner submitted. */
    autoSubmitted: v.optional(v.boolean()),
    /** One result per question, in paper order, once submitted. */
    results: v.optional(v.array(examResultFields)),
    gradingStatus: v.optional(
      v.union(
        v.literal("not_needed"),
        v.literal("running"),
        v.literal("completed"),
        v.literal("failed")
      )
    ),
    /** Identifies the grading run and acts as its lease. */
    gradingStartedAt: v.optional(v.number()),
    gradingError: v.optional(v.string()),
    /** When the latest grading run finished or failed. */
    gradedAt: v.optional(v.number()),
    /** Marks awarded so far and marks available on the paper. */
    awardedMarks: v.optional(v.number()),
    availableMarks: v.optional(v.number()),
  })
    .index("by_paper_startedAt", ["paperId", "startedAt"])
    .index("by_submittedAt", ["submittedAt"])
    .index("by_project", ["projectId"]),

  writingActivities: defineTable({
    projectId: v.id("projects"),
    topicId: v.optional(v.id("topics")),
    requestId: v.string(),
    status: v.union(v.literal("active"), v.literal("completed")),
    items: v.array(writingActivityItem),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project_requestId", ["projectId", "requestId"])
    .index("by_project_topic_createdAt", ["projectId", "topicId", "createdAt"])
    .index("by_project_createdAt", ["projectId", "createdAt"]),

  studyEvents: defineTable({
    clientEventId: v.string(),
    itemId: v.id("learningItems"),
    conceptId: v.id("concepts"),
    projectId: v.id("projects"),
    occurredAt: v.number(),
    receivedAt: v.number(),
    eventType: v.union(
      v.literal("answer"),
      v.literal("skip"),
      v.literal("exposure")
    ),
    answer: v.optional(v.union(v.string(), v.boolean(), v.array(v.string()))),
    outcome: v.optional(v.union(v.literal("correct"), v.literal("incorrect"))),
    /** `guess` when the learner marked a right answer as a guess. */
    confidence: v.optional(v.union(v.literal("sure"), v.literal("guess"))),
    /**
     * `recall` when the learner answered from memory before seeing options
     * and graded themselves; such events have no `answer`.
     */
    answerMode: v.optional(v.literal("recall")),
  })
    .index("by_project_clientEventId", ["projectId", "clientEventId"])
    .index("by_project_concept_occurredAt", [
      "projectId",
      "conceptId",
      "occurredAt",
    ])
    .index("by_item_occurredAt", ["itemId", "occurredAt"])
    .index("by_eventType_occurredAt", ["eventType", "occurredAt"]),

  /**
   * Learning milestones other than answers, used for XP and streaks: a Teach
   * section reached, or a unit finished.
   */
  learningActivity: defineTable({
    kind: v.union(v.literal("section"), v.literal("unit")),
    projectId: v.id("projects"),
    unitId: v.id("units"),
    /** Section id for `section` milestones, so one section counts once. */
    sectionId: v.optional(v.string()),
    occurredAt: v.number(),
  })
    .index("by_occurredAt", ["occurredAt"])
    .index("by_unit_kind", ["unitId", "kind"])
    // Milestones outlive a deleted unit, so project deletion finds them here.
    .index("by_project", ["projectId"]),

  /** Personal study preferences for this installation. */
  studyPreferences: defineTable({
    scope: v.literal("global"),
    /** XP that counts as a completed day for the streak. */
    dailyGoalXp: v.number(),
    /**
     * Local hour (0–23) after which the desktop app reminds the learner if the
     * goal is not met; null turns reminders off, unset uses the default.
     */
    reminderHour: v.optional(v.union(v.number(), v.null())),
    /**
     * When the first-run walkthrough was finished or dismissed; unset means it
     * has never been seen on this installation.
     */
    walkthroughSeenAt: v.optional(v.number()),
    /** The newest version whose What's new tour was seen, such as `1.5.0`; unset means none has been. */
    whatsNewSeenVersion: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_scope", ["scope"]),

  conceptReviews: defineTable({
    projectId: v.id("projects"),
    conceptId: v.id("concepts"),
    /** Distinct question items with at least one valid recorded answer. */
    answeredQuestionCount: v.optional(v.number()),
    attemptCount: v.number(),
    correctCount: v.number(),
    incorrectCount: v.number(),
    consecutiveCorrect: v.number(),
    lastAttemptAt: v.optional(v.number()),
    dueAt: v.number(),
    lastOutcome: v.optional(
      v.union(v.literal("correct"), v.literal("incorrect"))
    ),
    /** FSRS memory after the latest answer (see `lib/learning/fsrs.ts`). */
    memory: v.optional(reviewMemoryFields),
    updatedAt: v.number(),
  })
    .index("by_project_concept", ["projectId", "conceptId"])
    .index("by_project_dueAt", ["projectId", "dueAt"]),

  preparationJobs: defineTable({
    projectId: v.id("projects"),
    sourceId: v.id("sources"),
    sourceTextSnapshot: v.string(),
    sourceFilename: v.string(),
    sourceKind: v.union(
      v.literal("pdf"),
      v.literal("markdown"),
      v.literal("text"),
      v.literal("paste")
    ),
    status: v.union(
      v.literal("queued"),
      v.literal("leased"),
      v.literal("failed"),
      v.literal("completed")
    ),
    nextChunkOrdinal: v.number(),
    totalChunks: v.optional(v.number()),
    /** Approved research topic filter copied into the immutable job snapshot. */
    learningScope: v.optional(v.string()),
    /** Provider selection copied into the immutable generation snapshot. */
    providerId: v.optional(v.string()),
    providerInstanceId: v.optional(v.string()),
    generationModel: v.optional(v.string()),
    generationEffort: v.optional(v.string()),
    /** Number of generated learning items committed so far; absent on legacy jobs. */
    generatedItemCount: v.optional(v.number()),
    workerId: v.optional(v.string()),
    leaseToken: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    attemptCount: v.number(),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project_source", ["projectId", "sourceId"]),

  /** Durable ingestion lifecycle for original files and derived chunks. */
  ingestionJobs: defineTable({
    projectId: v.id("projects"),
    sourceId: v.id("sources"),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed")
    ),
    sourceHash: v.optional(v.string()),
    /** Prevents concurrent request and recovery workers from indexing one upload. */
    leaseToken: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project_createdAt", ["projectId", "createdAt"])
    .index("by_source", ["sourceId"])
    .index("by_status_createdAt", ["status", "createdAt"]),

  /** Bounded searchable source section with deterministic attribution. */
  sourceChunks: defineTable({
    projectId: v.id("projects"),
    sourceId: v.id("sources"),
    /** Denormalized label avoids reading the large source body during retrieval. */
    sourceFilename: v.optional(v.string()),
    ingestionJobId: v.optional(v.id("ingestionJobs")),
    ordinal: v.number(),
    text: v.string(),
    textHash: v.string(),
    startOffset: v.number(),
    endOffset: v.number(),
    sectionTitle: v.optional(v.string()),
    references: v.array(
      v.object({
        kind: v.optional(
          v.union(v.literal("page"), v.literal("slide"), v.literal("time"))
        ),
        label: v.string(),
        value: v.string(),
        startOffset: v.number(),
        endOffset: v.number(),
      })
    ),
    createdAt: v.number(),
  })
    .index("by_project_source_ordinal", ["projectId", "sourceId", "ordinal"])
    .index("by_source_ordinal", ["sourceId", "ordinal"])
    .index("by_project", ["projectId"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["projectId", "sourceId"],
    }),

  /** Optional bounded outline entries used to orient retrieval. */
  sourceOutlines: defineTable({
    projectId: v.id("projects"),
    sourceId: v.id("sources"),
    ordinal: v.number(),
    title: v.string(),
    startChunkOrdinal: v.number(),
    endChunkOrdinal: v.number(),
    createdAt: v.number(),
  })
    .index("by_source_ordinal", ["sourceId", "ordinal"])
    .index("by_project_source", ["projectId", "sourceId"]),

  /** Files created by local agents, tracked without storing their contents. */
  artifacts: defineTable({
    projectId: v.id("projects"),
    relativeKey: v.string(),
    kind: v.union(v.literal("file"), v.literal("directory")),
    mimeType: v.optional(v.string()),
    sizeBytes: v.optional(v.number()),
    contentHash: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("deleted")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project_updatedAt", ["projectId", "updatedAt"])
    .index("by_project_key", ["projectId", "relativeKey"]),

  /** Bounded lifecycle metadata for a project-local agent task. */
  agentTasks: defineTable({
    /** Legacy task snapshots; new agent turns belong to workspace chats. */
    autonomy: v.optional(
      v.union(v.literal("approval"), v.literal("project"), v.literal("full"))
    ),
    additionalInstructions: v.optional(v.string()),
    cancelRequested: v.optional(v.boolean()),
    expiresAt: v.optional(v.number()),
    response: v.optional(v.string()),
    threadId: v.optional(v.string()),
    turnId: v.optional(v.string()),

    projectId: v.id("projects"),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed")
    ),
    title: v.string(),
    request: v.string(),
    artifactIds: v.optional(v.array(v.id("artifacts"))),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_project_updatedAt", ["projectId", "updatedAt"]),

  /** One global record for the provider, model, and reasoning choices used by each AI task. */
  aiModelSettings: defineTable({
    /** Per-provider chat access from before levels, which older chats still go by. */
    providerApprovalPolicies: v.optional(v.record(v.string(), v.string())),
    /** Access level new chats start with (`lib/chat-access.ts`); omitted until one is chosen. */
    chatAccess: v.optional(v.string()),
    scope: v.literal("global"),
    researchProvider: v.optional(v.string()),
    replyProvider: v.optional(v.string()),
    cardGenerationProvider: v.optional(v.string()),
    researchModel: v.string(),
    replyModel: v.string(),
    cardGenerationModel: v.string(),
    researchEffort: v.optional(v.string()),
    replyEffort: v.optional(v.string()),
    cardGenerationEffort: v.optional(v.string()),
    /** The choice for labs; missing while they follow the reply choice. */
    labProvider: v.optional(v.string()),
    labModel: v.optional(v.string()),
    labEffort: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_scope", ["scope"]),

  /**
   * One global record for the spending caps on background tasks while a
   * provider is signed in with an API key (`lib/spending-limits.ts`). Absent
   * until the learner saves limits; the defaults apply until then.
   */
  spendingLimits: defineTable({
    scope: v.literal("global"),
    /** Most one background turn may spend, in US dollars. */
    maxTaskUsd: v.number(),
    /** Most model round trips one background turn may take. */
    maxTaskSteps: v.number(),
    updatedAt: v.number(),
  }).index("by_scope", ["scope"]),

  /** One global record for the voices: podcast hosts in order, and the narrator. */
  audioVoiceSettings: defineTable({
    scope: v.literal("global"),
    voiceIds: v.array(spokenVoice),
    /** Reads audiobooks, lessons and replies. Absent until chosen, when the first host reads them. */
    narratorVoiceId: v.optional(spokenVoice),
    updatedAt: v.number(),
  }).index("by_scope", ["scope"]),

  /**
   * Work on the Codex and Claude Code threads behind chats, done by the
   * background worker (`lib/server/runtime-threads.ts`): give a thread its
   * chat's title, or delete it once its chat is gone. A job stays here until
   * it succeeds or has failed three times.
   */
  runtimeThreadJobs: defineTable({
    kind: v.union(v.literal("rename"), v.literal("delete")),
    /** `codex` or `claude-code`. */
    providerId: v.string(),
    threadId: v.string(),
    /** Chat whose folder the thread runs in, for a rename. */
    chatId: v.optional(v.string()),
    /** Project whose folder the thread runs in, when it is not the chat's own. */
    projectId: v.optional(v.string()),
    /** Title for a rename. */
    title: v.optional(v.string()),
    attempts: v.number(),
    createdAt: v.number(),
  })
    .index("by_createdAt", ["createdAt"])
    .index("by_thread", ["threadId"]),

  /** General Blitz sessions opened from the top-level Chat tab. */
  workspaceChats: defineTable({
    /** Optional owning project. Chats can exist independently of projects. */
    projectId: v.optional(v.id("projects")),
    /**
     * Set while the chat is in a project Blitz picked and the learner hasn't.
     * Files added to it stay the chat's own, so they never hold it there.
     */
    isAutoFiled: v.optional(v.boolean()),
    /**
     * Set once the learner took the chat out of a project, until they choose
     * one for it. Its agent may still work in that project's folder, which
     * must not file the chat there again.
     */
    isTakenOut: v.optional(v.boolean()),
    /** `teach` marks a unit's Teach session; ordinary chats leave it unset. */
    purpose: v.optional(v.literal("teach")),
    /** Unit taught by a Teach session. */
    unitId: v.optional(v.id("units")),
    /** Lesson outline the tutor proposed in its first Teach reply. */
    teachOutline: v.optional(teachOutlineFields),
    /** Skip, skim, or teach per section, set from the pre-check. */
    teachSectionPlan: v.optional(teachSectionPlanFields),
    /** Zero-based index of the section being taught; the outline length once complete. */
    teachSectionIndex: v.optional(v.number()),
    /** Ids of the outline sections actually taught. */
    teachTaughtSectionIds: v.optional(v.array(v.string())),
    /**
     * Sections a shared lesson arrived with already written, and `done` for its
     * recap. Unset on lessons written here. See `receivedLessons.ts`.
     */
    teachReceivedSectionIds: v.optional(v.array(v.string())),
    /**
     * Unit sources this session's outline reflects. Absent on sessions planned
     * before lesson updates existed, which fall back to the session's start date.
     */
    teachCoveredSourceIds: v.optional(v.array(v.id("sources"))),
    /** The latest lesson update, while it runs or after it failed. */
    teachUpdateRun: v.optional(teachUpdateRunFields),
    /** Sections to teach because new files changed or added them. */
    teachPendingSections: v.optional(v.array(teachPendingSectionFields)),
    /** Finished lesson updates, oldest first. */
    teachUpdates: v.optional(v.array(teachUpdateRecordFields)),
    /** New sources a finished update found that the live session has not yet been sent. */
    teachUnsentSourceIds: v.optional(v.array(v.id("sources"))),
    /** Summaries of the updates the live session has not yet been told about. */
    teachUnsentSummaries: v.optional(v.array(v.string())),
    /**
     * Ordinary chat holding the learner's questions beside this Teach session,
     * kept apart so asking never disturbs the lesson's own conversation.
     */
    teachSideChatId: v.optional(v.id("workspaceChats")),
    title: v.string(),
    /** What the agent may do before it asks; chats from before levels go by the fields below. */
    agentAccess: v.optional(chatAccessField),
    /** Commands the learner allowed for the rest of this chat, word for word. */
    agentAllowedCommands: v.optional(v.array(v.string())),
    /** Whether the agent has full access, kept in step with `agentAccess`. */
    agentAutonomy: v.optional(
      v.union(v.literal("approval"), v.literal("project"), v.literal("full"))
    ),
    /** Whether the saved session began with full access, which it is told about; older chats go by `agentAutonomy`. */
    agentSessionFull: v.optional(v.boolean()),
    agentInstructions: v.optional(v.string()),
    workingProjectId: v.optional(v.id("projects")),
    /** Plan first, before it became an access level; older chats may still have it. */
    agentPlanFirst: v.optional(v.boolean()),
    /** Version of the app-owned interactive tool set attached to the provider session. */
    agentRequestToolsVersion: v.optional(v.number()),
    /** Which of Blitz's rules the saved session was last given; absent when that isn't known. */
    agentRulesVersion: v.optional(v.string()),
    /** Manual history state. Optional keeps chats created before this feature readable. */
    isUnread: v.optional(v.boolean()),
    isPinned: v.optional(v.boolean()),
    isArchived: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    branchedFromChatId: v.optional(v.id("workspaceChats")),
    branchedFromMessageId: v.optional(v.id("workspaceChatMessages")),
    /**
     * Chat whose local folder this chat's agent works in. A branch shares its
     * source's folder, so a copied Claude Code session (kept per folder) can
     * be resumed. Absent means the chat's own folder.
     */
    workspaceFolderId: v.optional(v.string()),
    /**
     * Runtime session to copy on the next turn, instead of replaying the
     * transcript: a branch copies its source's through the turn it was
     * branched at, and a chat with an edited message copies its own through
     * the turn before that. Cleared once the copy is bound; a failed copy
     * falls back to replay.
     */
    forkSource: v.optional(
      v.object({ sessionId: v.string(), throughTurnId: v.string() })
    ),
    /**
     * The chat's own runtime thread from before a message was edited, which
     * still holds what the edit removed. Kept until the new session is bound,
     * which may copy it, then deleted. A branch that has still to copy that
     * thread is handed it here instead, to delete once it has run.
     */
    replacedThread: v.optional(
      v.object({ providerId: v.string(), threadId: v.string() })
    ),
    /** Context usage after the last turn, for the Teach context meter. */
    contextUsage: v.optional(contextUsageFields),
    /** Compactions of this chat's context, newest last, bounded. */
    contextCompactions: v.optional(v.array(contextCompactionFields)),
    /**
     * Set by a compaction; the next Teach turn restates the unit material,
     * outline, and plan, then clears it.
     */
    contextRestatePending: v.optional(v.boolean()),
    /** The reply whose turn last restated the context after a compaction. */
    contextRestatedMessageId: v.optional(v.id("workspaceChatMessages")),
    /** When a Compact now request started; new turns wait while it is recent. */
    compactingSince: v.optional(v.number()),
    /** Provider snapshot for new sessions; absent on legacy Codex chats. */
    providerId: v.optional(v.string()),
    providerInstanceId: v.optional(v.string()),
    providerSessionId: v.optional(v.string()),
    providerModel: v.optional(v.string()),
    providerEffort: v.optional(v.string()),
    codexThreadId: v.optional(v.string()),
    codexContextReady: v.optional(v.boolean()),
    /**
     * Provider and session the chat moved away from, set when the learner
     * continues on another provider after a usage limit. The next turn seeds
     * its new session with that session's transcript, then this is cleared.
     */
    providerHandoff: v.optional(
      v.object({
        fromProviderId: v.string(),
        fromSessionId: v.optional(v.string()),
      })
    ),
    status: v.union(
      v.literal("idle"),
      v.literal("running"),
      v.literal("failed")
    ),
    activeMessageId: v.optional(v.id("workspaceChatMessages")),
    /** Recovery copy shown in chat after the last turn failed. */
    lastError: v.optional(v.string()),
    /** Stable category of the last failure, such as `turn-failed` or `transport`. */
    lastErrorReason: v.optional(v.string()),
    /** Underlying error message for diagnosis; never shown in chat. */
    lastErrorDetail: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_updatedAt", ["updatedAt"])
    .index("by_project_updatedAt", ["projectId", "updatedAt"])
    .index("by_pinned_updatedAt", ["isPinned", "updatedAt"])
    .index("by_archived_updatedAt", ["isArchived", "updatedAt"])
    .index("by_unit_updatedAt", ["unitId", "updatedAt"])
    .index("by_fork_session", ["forkSource.sessionId"])
    // Finds a chat by its title, however old it is; see `search.ts`.
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["projectId"],
    }),

  /**
   * Written sections of a lesson that came in a `.blitz` file, kept until the
   * learner reaches each one. `receivedLessons.next` then puts it in the lesson.
   */
  receivedLessonParts: defineTable({
    chatId: v.id("workspaceChats"),
    /** The outline section it teaches, or `done` for the recap. */
    sectionId: v.string(),
    content: v.string(),
    citations: v.array(citationFields),
  }).index("by_chat_section", ["chatId", "sectionId"]),

  /**
   * A lesson's next section, written while the learner reads the one before it,
   * at most one per chat. `preparedSections.take` puts it in the lesson when
   * they press Next. It was written on a copy of the lesson's session, so
   * throwing it away leaves the lesson as it was.
   */
  preparedSections: defineTable({
    chatId: v.id("workspaceChats"),
    /** The outline section it teaches, or `done` for the recap. */
    sectionId: v.string(),
    /** The reply it follows. It is only used while that is still the latest. */
    after: v.id("workspaceChatMessages"),
    /** The lesson as it was written from; see `preparedSections.due`. */
    basis: preparedBasisFields,
    content: v.string(),
    thought: v.optional(v.string()),
    citations: v.array(citationFields),
    durationMs: v.optional(v.number()),
    /** Written to be read aloud, so it is only for a voice lesson. */
    spoken: v.optional(v.boolean()),
    providerId: v.string(),
    /** The copied session, which becomes the lesson's own once the section is used. */
    providerSessionId: v.string(),
    providerTurnId: v.string(),
    /** New IDs of the turns the copy came with, for the replies they wrote. */
    copiedTurns: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
    contextUsage: v.optional(contextUsageFields),
    /** Whether its turn sent the unit's material again after a compaction. */
    restated: v.boolean(),
    /** Whether its turn told the session about a lesson update. */
    updateDelivered: v.boolean(),
    createdAt: v.number(),
  }).index("by_chat", ["chatId"]),

  /** User and assistant messages retained for a general Blitz session. */
  workspaceChatMessages: defineTable({
    /** Immutable passages allowed as links in this reply, retained across branches. */
    citations: v.optional(v.array(citationFields)),
    chatId: v.id("workspaceChats"),
    clientMessageId: v.string(),
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.string(),
    /** Cumulative internal thought, reasoning, or commentary trace for assistant messages. */
    thought: v.optional(v.string()),
    /** Bounded provider tool lifecycle records retained for the assistant activity timeline. */
    providerEvents: v.optional(v.array(providerEventFields)),
    /** Wall-clock duration of the completed turn in milliseconds. */
    durationMs: v.optional(v.number()),
    status: v.union(
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed")
    ),
    providerTurnId: v.optional(v.string()),
    codexTurnId: v.optional(v.string()),
    /** Provider that took this reply over from another at a usage limit, shown above it. */
    continuedWith: v.optional(
      v.object({
        providerId: v.string(),
        fromProviderId: v.string(),
      })
    ),
    /** Pending or decided agent request attached to this assistant turn. */
    agentApproval: v.optional(
      v.object({
        id: v.string(),
        /** Native provider request identifier, when the provider exposes one. */
        providerRequestId: v.optional(v.string()),
        method: v.string(),
        /** Composer control family; omitted on legacy approval records. */
        kind: v.optional(
          v.union(
            v.literal("approval"),
            v.literal("question"),
            v.literal("form"),
            v.literal("url")
          )
        ),
        /** Human-readable title shown in the composer request panel. */
        title: v.optional(v.string()),
        /** Optional prompt shown above structured controls. */
        prompt: v.optional(v.string()),
        /** Serialized bounded questions, form fields, or URL metadata. */
        input: v.optional(v.string()),
        details: v.string(),
        status: v.union(
          v.literal("pending"),
          v.literal("approved"),
          v.literal("denied"),
          v.literal("expired"),
          v.literal("cancelled")
        ),
        expiresAt: v.number(),
        /** Serialized user response consumed by the waiting provider turn. */
        response: v.optional(v.string()),
        createdAt: v.optional(v.number()),
      })
    ),
    /** Bounded interaction history retained after each request is consumed. */
    agentRequests: v.optional(
      v.array(
        v.object({
          id: v.string(),
          providerRequestId: v.optional(v.string()),
          method: v.string(),
          kind: v.optional(
            v.union(
              v.literal("approval"),
              v.literal("question"),
              v.literal("form"),
              v.literal("url")
            )
          ),
          title: v.optional(v.string()),
          prompt: v.optional(v.string()),
          input: v.optional(v.string()),
          details: v.string(),
          status: v.union(
            v.literal("pending"),
            v.literal("approved"),
            v.literal("denied"),
            v.literal("expired"),
            v.literal("cancelled")
          ),
          expiresAt: v.number(),
          response: v.optional(v.string()),
          completedAt: v.optional(v.number()),
          createdAt: v.optional(v.number()),
        })
      )
    ),
    /** Immutable user annotations attached to this turn. */
    annotations: v.optional(
      v.array(
        v.object({
          id: v.string(),
          number: v.optional(v.number()),
          messageId: v.string(),
          selectedText: v.string(),
          note: v.string(),
          createdAt: v.number(),
        })
      )
    ),
    /** Refusals, denied tools, and safety checks that explain a short reply. */
    notices: v.optional(v.array(turnNoticeFields)),
    /** For a Teach reply redone in place, the style it was asked for. */
    redoStyle: v.optional(teachRedoStyleField),
    /**
     * The earlier Teach reply this one replaces. The lesson shows this reply
     * in that one's place and hides the replaced reply and this reply's request.
     */
    replacesMessageId: v.optional(v.id("workspaceChatMessages")),
    /**
     * For a Teach reply redone in place, the section it teaches, so a redo
     * that stopped before writing anything is asked for the same section again.
     */
    redoSectionId: v.optional(v.string()),
    /** Bounded steering notes provided by the user to guide an interrupted continuation. */
    steeringNotes: v.optional(
      v.array(
        v.object({
          text: v.string(),
          steeredAt: v.number(),
        })
      )
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_chat_createdAt", ["chatId", "createdAt"])
    // Splits a chat's saved messages from the reply being written, so reading
    // one (`workspaceChats.transcript`) never depends on writes to the other.
    .index("by_chat_status", ["chatId", "status"])
    .index("by_clientMessageId", ["clientMessageId"])
    // Finds the lesson reply that stands in another's place.
    .index("by_replaces", ["replacesMessageId"])
    // Finds words inside lessons and chats; see `search.ts`.
    .searchIndex("search_content", {
      searchField: "content",
      filterFields: ["chatId"],
    }),

  /** Context items introduced by one message in a general Codex thread. */
  workspaceChatAttachments: defineTable({
    documentId: v.optional(v.id("chatDocuments")),
    chatId: v.id("workspaceChats"),
    clientMessageId: v.string(),
    kind: v.union(
      v.literal("card"),
      v.literal("project"),
      v.literal("file"),
      v.literal("link")
    ),
    label: v.string(),
    mimeType: v.optional(
      v.union(
        v.literal("image/png"),
        v.literal("image/jpeg"),
        v.literal("image/webp"),
        v.literal("image/gif")
      )
    ),
    projectId: v.optional(v.id("projects")),
    itemId: v.optional(v.id("learningItems")),
    text: v.optional(v.string()),
    url: v.optional(v.string()),
    /**
     * What the message mentions with `@` and this item's `label`. A project is
     * saved as a `project`, and anything else as a `file` holding its text.
     */
    mention: v.optional(mentionFields),
    createdAt: v.number(),
  })
    .index("by_chat_createdAt", ["chatId", "createdAt"])
    // Finds whether a chat was sent a file, which its project may own.
    .index("by_document_chat", ["documentId", "chatId"]),

  /** Where the learner has got to in one interactive page of a chat or lesson. */
  vizStates: defineTable({
    chatId: v.id("workspaceChats"),
    /** The page's id, or a mark made from its HTML; see `lib/viz-pages.ts`. */
    key: v.string(),
    /** How many times replies had written or changed the page when this was saved. */
    version: v.number(),
    /** The page's own values, as JSON. */
    state: v.string(),
    /** The page's status, such as "2 of 6 done". */
    note: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_chat_key", ["chatId", "key"]),

  /** Ad hoc chat uploads retain originals without entering study generation. */
  chatDocuments: defineTable({
    /** Project owner for legacy/project-scoped uploads; absent for drafts. */
    projectId: v.optional(v.id("projects")),
    /** Opaque server-issued token accepted only until the document is bound. */
    ownerToken: v.optional(v.string()),
    /** Chat owner assigned when a draft is first sent. */
    chatId: v.optional(v.id("workspaceChats")),
    filename: v.string(),
    relativeKey: v.string(),
    /**
     * Page-marked full text stored beside the original when `text` holds only
     * a preview, such as a textbook too long for the preview limit.
     */
    textKey: v.optional(v.string()),
    mimeType: v.string(),
    text: v.string(),
    sizeBytes: v.number(),
    createdAt: v.number(),
  })
    .index("by_project", ["projectId"])
    .index("by_chat", ["chatId"]),

  researchProposals: defineTable({
    projectId: v.id("projects"),
    requestId: v.string(),
    request: v.string(),
    /** Provider selection copied into the immutable planning snapshot. */
    providerId: v.optional(v.string()),
    providerInstanceId: v.optional(v.string()),
    researchModel: v.optional(v.string()),
    researchEffort: v.optional(v.string()),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("ready"),
      v.literal("failed")
    ),
    scope: v.string(),
    topics: v.array(v.string()),
    sources: v.array(
      v.object({
        url: v.string(),
        title: v.string(),
        reason: v.string(),
        verification: v.union(
          v.literal("suggested-unverified"),
          v.literal("checked")
        ),
      })
    ),
    generatedNotes: v.array(
      v.object({
        label: v.literal("generated"),
        title: v.string(),
        description: v.string(),
        reason: v.string(),
      })
    ),
    /** Optional bounded activity timeline for active and completed research. */
    activity: v.optional(v.array(researchActivityEvent)),
    /**
     * Unit created for this research's imports when the learner chose a new
     * unit. Created with the first imported source and reused by later ones.
     */
    unitId: v.optional(v.id("units")),
    workerId: v.optional(v.string()),
    leaseToken: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_project_requestId", ["projectId", "requestId"])
    .index("by_project_createdAt", ["projectId", "createdAt"])
    .index("by_status_createdAt", ["status", "createdAt"]),

  researchProposalImports: defineTable({
    proposalId: v.id("researchProposals"),
    projectId: v.id("projects"),
    sourceIndex: v.number(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("imported"),
      v.literal("failed")
    ),
    /**
     * Unit the import is filed into. Set to the learner's pick when applied
     * and to the unit actually used once imported; absent before imports
     * were filed into units, and on queued rows going to a new unit.
     */
    unitId: v.optional(v.id("units")),
    sourceId: v.optional(v.id("sources")),
    preparationJobId: v.optional(v.id("preparationJobs")),
    /** Durable multi-part import checkpoint; absent on legacy single-part rows. */
    partCount: v.optional(v.number()),
    completedPartCount: v.optional(v.number()),
    partSourceIds: v.optional(v.array(v.id("sources"))),
    partPreparationJobIds: v.optional(v.array(v.id("preparationJobs"))),
    workerId: v.optional(v.string()),
    leaseToken: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    failureCategory: v.optional(
      v.union(
        v.literal("site-refused"),
        v.literal("not-found"),
        v.literal("unsupported-format"),
        v.literal("needs-ocr"),
        v.literal("too-large"),
        v.literal("timeout"),
        v.literal("invalid-url"),
        v.literal("download-failed")
      )
    ),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_proposal_sourceIndex", ["proposalId", "sourceIndex"])
    .index("by_status_createdAt", ["status", "createdAt"]),
})

"use client"

/**
 * A unit's page: its Lesson, and its Test, Cards and Listen tabs beside it.
 * Each tab stays loaded once opened, so moving between them never loses a
 * place, and the address holds the tab so back and reload work.
 *
 * The Lesson is a live, source-grounded tutor session with its contents at the
 * top, citations that open the original material, quizzes that count as study
 * evidence, and one button that moves it along. The session itself is a
 * workspace chat (`purpose: "teach"`), so replies stream through `/api/chat`
 * and render from Convex as they are saved. Nothing is written until the
 * Lesson tab is opened. `?find=<topic>` opens the lesson where it covers a
 * topic, such as one answered incorrectly in a test.
 *
 * Opening a new session prewarms the reply provider. Where the provider
 * supports it, the unit's menu shows how full the session's context is (with
 * Compact now in its dialog).
 *
 * When files arrive after the lesson was planned, a line under the header
 * offers to update it (`teach-update-notice.tsx`). The update queues the
 * sections it changes, so the Next button works through them with no extra
 * controls.
 *
 * Questions go to a side chat on the right rather than into the lesson: an
 * ordinary chat of its own, so the lesson's conversation stays on its plan and
 * a question can be asked while the tutor is writing. A passage picked from
 * the lesson (`teach-ask-overlay.tsx`) is quoted into it, and a suggested
 * question picked under a section is asked there with that section attached.
 * On desktop the side panel's left edge drags to resize it, and the width is
 * remembered in this browser.
 */

import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useVoiceSession, VoiceBar, VoiceError, voiceCutNote, type VoiceReply } from "@/components/voice/voice-conversation"
import { useSpeech } from "@/components/voice/speech-setup"
import type { LessonVoice } from "@/components/chat/chat-workspace"
import { spokenReplyText } from "@/components/learn/teach-voice"
import { useMutation, useQuery } from "convex/react"
import { EmptyPage } from "@/components/page-container"
import { ProviderHandoffOffer } from "@/components/chat/provider-handoff-offer"
import { TeachAskOverlay } from "@/components/learn/teach-ask-overlay"
import {
  LearningSidePane,
  type LearningSidePaneTab,
} from "@/components/projects/learning-side-pane"
import {
  ReadRepliesToggle,
  useReadRepliesSetting,
  useReplyReader,
} from "@/components/learn/teach-voice"
import type { FunctionReturnType } from "convex/server"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useCloseWhenHidden } from "@/hooks/use-close-when-hidden"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import { usePaneWidth } from "@/hooks/use-pane-width"

import type {
  LearningSourceSelection,
  SourceSelection,
} from "@/components/chat/source-pane"
import {
  TeachContextDetails,
  TeachContextMeter,
} from "@/components/learn/teach-context-meter"
import { TeachDock, type TeachDockState } from "@/components/learn/teach-dock"
import { TeachLesson } from "@/components/learn/teach-lesson"
import { TeachUpdateNotice } from "@/components/learn/teach-update-notice"
import { sectionSegments, TeachOutlineList } from "@/components/learn/teach-outline"
import { UnitCards } from "@/components/learn/unit-cards"
import { UnitComplete } from "@/components/learn/unit-complete"
import { EndSessionDialog, RestartLessonDialog, UnitSourcesDialog } from "@/components/learn/unit-dialogs"
import {
  readUnitTab,
  UnitHeader,
  type RenderUnitHeader,
  type UnitContext,
} from "@/components/learn/unit-header"
import { UnitListen } from "@/components/learn/unit-listen"
import { UnitTest } from "@/components/learn/unit-test"
import { projectHref, unitHref, type UnitTab } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ResizeHandle } from "@/components/ui/resize-handle"
import { ArrowDownIcon } from "@/components/ui/icon"
import { Skeleton } from "@/components/ui/skeleton"
import { isHandoffReason } from "@/lib/provider-handoff"
import { cn } from "@/lib/utils"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ChatCitation } from "@/lib/citations"
import { findInLesson, setLessonHighlight, type LessonPassage } from "@/lib/client/lesson-passage-dom"
import { openShare } from "@/lib/client/share"
import { sittingStart } from "@/lib/client/teach-sitting"
import { MAX_LESSON_SECTION_CHARACTERS } from "@/lib/lesson-passage"
import { inlineMathToText } from "@/lib/math-text"
import {
  compactTeachSession,
  createClientMessageId,
  prewarmTeachSession,
  sendTeachTurn,
} from "@/lib/client/teach-turn"
import { startTeachUpdate } from "@/lib/client/teach-update"
import { providerThreadFeatures } from "@/lib/provider-thread-features"
import { receivedLessonIntro } from "@/lib/share/words"
import type { QuizBlock } from "@/lib/interactive-blocks"
import {
  isTeachPrecheck,
  parseTeachOutline,
  parseTeachPlan,
  parseTeachSectionMarker,
  stripTeachMarkers,
  TEACH_QUICK_REPLIES,
  teachJumpMessage,
  type TeachOutline,
  type TeachRedoStyle,
  type TeachSectionPlan,
} from "@/lib/teach"
import {
  arrangeTeachReplacements,
  followTeachReplies,
  isTeachUpdateRunning,
  nextTeachTarget,
  receivedTeachTarget,
  replacesCountedReply,
  type TeachReplyMarker,
} from "@/lib/teach-updates"

/** How long a Compact now request holds a session, matching the server's lease. */
const COMPACTION_LEASE_MS = 5 * 60 * 1_000

/** Where the side panel's dragged width is saved in this browser. */
const SIDE_PANE_WIDTH_KEY = "blitz.teach.sidePaneWidth"

/** The side panel's narrowest width, matching its `min-w-96` class. */
const SIDE_PANE_MIN_WIDTH = 384

/**
 * Room the lesson keeps beside a dragged side panel, matching the panel's
 * `max-w-[calc(100%-30rem)]` class.
 */
const LESSON_MIN_WIDTH = 480

/** How long a topic found in the lesson stays highlighted. */
const FOUND_HIGHLIGHT_MS = 4_000

/** Scrolls an element into view, respecting the reduced-motion preference. */
function reveal(
  element: Element | null,
  block: ScrollLogicalPosition = "start"
) {
  if (!element) return
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  element.scrollIntoView({ block, behavior: reduce ? "auto" : "smooth" })
}

/**
 * Loads a unit and renders its page, or a not-found state.
 * @param unitId The unit to open.
 */
export function TeachSession({ unitId }: { unitId: string }) {
  const unit = useQuery(api.units.get, { unitId: unitId as Id<"units"> })
  if (unit === undefined)
    return (
      <div role="status" aria-label="Loading the unit">
        <div className="flex h-14 items-center border-b-[3px] border-muted px-5 md:h-[67px]">
          <Skeleton className="h-5 w-40" />
        </div>
        <div className="mx-auto max-w-[760px] space-y-4 px-5 pt-14">
          <Skeleton className="h-12 w-3/4" />
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="mt-8 h-40 w-full rounded-2xl" />
        </div>
      </div>
    )
  if (unit === null)
    return (
      <main>
        <EmptyPage title="Unit not found" detail="It may have been removed from its project.">
          <Button asChild variant="secondary" size="pill">
            <Link href="/">Back to Library</Link>
          </Button>
        </EmptyPage>
      </main>
    )
  // Another unit starts afresh, with none of this one's tabs or chats.
  return <LoadedTeachSession key={unit.id} unit={unit} />
}

/** Unit data returned by `units.get`. */
type LoadedUnit = NonNullable<FunctionReturnType<typeof api.units.get>>

/**
 * A spoken question for the side chat. `before` is set once it is sent: the messages already in the
 * chat then, so the first reply not among them is its answer.
 */
type VoiceAsk = NonNullable<LessonVoice["ask"]> & { before?: string[] }

/** Runs the page for a loaded unit. */
function LoadedTeachSession({ unit }: { unit: LoadedUnit }) {
  const params = useSearchParams()
  const tab = readUnitTab(params.get("tab"))
  /** The topic to open the lesson at, until it has been found. */
  const find = params.get("find")
  const inLesson = tab === "lesson"
  // Tabs load when first opened and stay loaded, so each keeps its place.
  const [opened, setOpened] = useState<ReadonlySet<UnitTab>>(() => new Set([tab]))
  if (!opened.has(tab)) setOpened(new Set([...opened, tab]))
  const lessonOpened = opened.has("lesson")
  const context: UnitContext = useMemo(
    () => ({
      id: unit.id,
      projectId: unit.projectId,
      projectTitle: unit.projectTitle,
      title: unit.title,
    }),
    [unit.id, unit.projectId, unit.projectTitle, unit.title]
  )
  const startTeach = useMutation(api.units.startTeach)
  const restartTeach = useMutation(api.units.restartTeach)
  const [chatId, setChatId] = useState<Id<"workspaceChats">>()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const [source, setSource] = useState<
    SourceSelection | LearningSourceSelection
  >()
  const [sideChatOpen, setSideChatOpen] = useState(false)
  const [sideTab, setSideTab] = useState<LearningSidePaneTab>("chat")
  /** The side panel's width once the user drags it, remembered between visits. */
  const sideWidth = usePaneWidth(SIDE_PANE_WIDTH_KEY)
  /** The lesson and its side panel, measured so a wide panel never squeezes the lesson. */
  const rowRef = useRef<HTMLDivElement>(null)
  /** Passage waiting in the side chat's composer. */
  const [quote, setQuote] = useState<LessonPassage & { id: string }>()
  const setTeachSideChat = useMutation(api.workspaceChats.setTeachSideChat)
  const [confirmRestart, setConfirmRestart] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)
  const unitOptionsRef = useRef<HTMLButtonElement>(null)
  /** Returns keyboard focus to the menu after one of its dialogs closes. */
  const focusUnitOptions = useCallback((event: Event) => {
    event.preventDefault()
    requestAnimationFrame(() => unitOptionsRef.current?.focus())
  }, [])
  // When this sitting began; End session summarises from here.
  const [sittingStartedAt] = useState(() =>
    typeof window === "undefined" ? 0 : sittingStart(String(unit.id), Date.now())
  )
  const now = useMinuteClock()
  const [showJump, setShowJump] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const columnRef = useRef<HTMLDivElement>(null)
  const startingRef = useRef(false)
  const autoStartedRef = useRef<string | undefined>(undefined)
  const revealNextReplyRef = useRef(false)
  const restoredRef = useRef(false)
  /** Clears the highlight on a topic that was looked for. */
  const foundTimer = useRef<number | undefined>(undefined)
  const abortRef = useRef<AbortController | undefined>(undefined)
  const prewarmedRef = useRef<string | undefined>(undefined)
  const [compactRequested, setCompactRequested] = useState(false)
  const [compactError, setCompactError] = useState("")

  // Opens the unit's session, creating it on first visit or after a restart.
  const sessionChatId = unit.teach?.chatId
  useEffect(() => {
    if (sessionChatId || !lessonOpened) return
    if (startingRef.current) return
    startingRef.current = true
    startTeach({ unitId: unit.id })
      .then((result) => setChatId(result.chatId))
      .catch(() => setError("This unit could not be opened. Try again."))
      .finally(() => {
        startingRef.current = false
      })
  }, [sessionChatId, lessonOpened, startTeach, unit.id])
  const activeChatId = sessionChatId ?? chatId

  const chat = useQuery(
    api.workspaceChats.get,
    activeChatId ? { chatId: activeChatId } : "skip"
  )
  const answered = useQuery(
    api.teach.answeredQuizzes,
    activeChatId ? { chatId: activeChatId } : "skip"
  )
  const messages = useMemo(() => chat?.messages ?? [], [chat?.messages])
  const lastMessage = messages.at(-1)
  const running = chat?.status === "running" || sending
  const features = providerThreadFeatures(chat?.providerId)
  const compacting =
    compactRequested ||
    Boolean(chat?.compactingSince && chat.compactingSince > now - COMPACTION_LEASE_MS)
  const hasReadableMaterial = unit.sources.some((source) => source.hasText)
  const lessonUpdate = unit.teach?.update ?? null
  const updating = isTeachUpdateRunning(lessonUpdate?.run, now)
  const [startingUpdate, setStartingUpdate] = useState(false)
  const [updateStartError, setUpdateStartError] = useState<string | null>(null)

  /** Starts updating the lesson from its new files; progress arrives from Convex. */
  const updateLesson = useCallback(async () => {
    setStartingUpdate(true)
    setUpdateStartError(null)
    setUpdateStartError(await startTeachUpdate(String(unit.id)))
    setStartingUpdate(false)
  }, [unit.id])

  const dismissTeachUpdate = useMutation(api.teachUpdates.dismissFailure)
  const [dismissingUpdate, setDismissingUpdate] = useState(false)

  /**
   * Clears the update error: one that only this page saw (the update could
   * not start) and any failed update saved on the lesson. If clearing the
   * saved one fails, its error stays and says so.
   */
  const dismissUpdateError = useCallback(async () => {
    setUpdateStartError(null)
    const run = lessonUpdate?.run
    if (run?.status !== "failed") return
    setDismissingUpdate(true)
    try {
      await dismissTeachUpdate({ unitId: unit.id, startedAt: run.startedAt })
    } catch {
      setUpdateStartError("This message could not be dismissed. Try again.")
    } finally {
      setDismissingUpdate(false)
    }
  }, [dismissTeachUpdate, lessonUpdate?.run, unit.id])

  // Starts the reply provider while the session opens, so the first reply
  // comes sooner. The server prewarms only a session with no thread yet.
  useEffect(() => {
    if (!activeChatId || !hasReadableMaterial || !lessonOpened) return
    if (prewarmedRef.current === activeChatId) return
    prewarmedRef.current = activeChatId
    prewarmTeachSession(activeChatId)
  }, [activeChatId, hasReadableMaterial, lessonOpened])

  // The saved outline wins; until the first reply finishes, read it live.
  const outline: TeachOutline | null = useMemo(() => {
    if (unit.outline) return unit.outline
    const first = messages.find((message) => message.role === "assistant")
    return first ? (parseTeachOutline(first.content) ?? null) : null
  }, [unit.outline, messages])
  // Hands-free: new replies are read aloud while the learner has it on.
  const speech = useSpeech()
  const [wantsReplies, setReadReplies] = useReadRepliesSetting()
  const readReplies = wantsReplies && speech.ready

  const lessonUpdates = useMemo(() => chat?.teachUpdates ?? [], [chat?.teachUpdates])
  const lastUpdateAt = lessonUpdates.at(-1)?.at ?? 0
  // Each reply's section marker, read once for everything below.
  const replyMarkers: TeachReplyMarker[] = useMemo(() => {
    const counted = messages.map((message) => ({
      id: message.id,
      status: message.status,
      createdAt: message.createdAt,
      content: message.content,
      replacesMessageId: message.replacesMessageId,
      redoSectionId: message.redoSectionId,
    }))
    return messages.flatMap((message, index) => {
      if (message.role !== "assistant") return []
      const marker = parseTeachSectionMarker(message.content)
      if (!marker) return []
      // A redo that taught another section than the one asked for counts for
      // nothing, as the server records it.
      if (
        message.redoSectionId &&
        !(marker.kind === "section" && marker.id === message.redoSectionId)
      )
        return []
      // A section taught again in place counts as taught without moving the
      // learner, as the server records it, when its slot already moved them
      // (see `replacesCountedReply`). A redo that stopped isn't recorded on
      // the server until it is resumed and finishes, so it doesn't move the
      // learner here either.
      const stoppedRedo =
        Boolean(message.replacesMessageId) &&
        message.status !== "completed" &&
        message.status !== "running"
      const inPlace =
        stoppedRedo || replacesCountedReply(counted[index], counted) ? { inPlace: true } : {}
      return [
        marker.kind === "done"
          ? { id: message.id, createdAt: message.createdAt, done: true, ...inPlace }
          : { id: message.id, createdAt: message.createdAt, sectionId: marker.id, ...inPlace },
      ]
    })
  }, [messages])
  // The latest section marker is the current section; every marker seen is a
  // taught section. Reading them from messages keeps progress live while a
  // reply streams; the saved values cover anything not loaded. Markers older
  // than the latest lesson update no longer move the learner.
  const savedPending = unit.teach?.update?.pendingSections
  const { sectionIndex, taughtSectionIds, pendingSections } = useMemo(() => {
    if (!outline)
      return {
        sectionIndex: 0,
        taughtSectionIds: new Set(unit.teach?.taughtSectionIds ?? []),
        pendingSections: [],
      }
    const followed = followTeachReplies(
      {
        sectionIndex: Math.max(0, unit.teach?.sectionIndex ?? 0),
        taughtSectionIds: unit.teach?.taughtSectionIds ?? [],
        pending: savedPending ?? [],
        lastUpdateAt,
        sections: outline.sections,
      },
      replyMarkers
    )
    return {
      sectionIndex: followed.sectionIndex,
      taughtSectionIds: followed.taughtSectionIds,
      pendingSections: followed.pending,
    }
  }, [outline, replyMarkers, lastUpdateAt, savedPending, unit.teach?.sectionIndex, unit.teach?.taughtSectionIds])
  const complete =
    Boolean(outline) && sectionIndex >= (outline?.sections.length ?? 0)

  // The saved plan wins; until the planning reply finishes, read it live.
  const plan: TeachSectionPlan | null = useMemo(() => {
    if (unit.plan) return unit.plan
    if (!outline) return null
    for (const message of messages) {
      if (message.role !== "assistant") continue
      const found = parseTeachPlan(message.content, outline)
      if (found) return found
    }
    return null
  }, [unit.plan, outline, messages])
  // The section the Next button teaches, decided as the server decides it.
  const target = outline
    ? nextTeachTarget({ outline, plan, taughtSectionIds, pending: pendingSections, sectionIndex })
    : null
  const nextTitle = target?.kind === "section" ? target.section.title : null
  // A section that came in a `.blitz` file needs no agent, so a failed reply
  // doesn't hold it up. Judged from the saved progress alone, as the server
  // does: a reply that stopped part way has shown its section but not taught it.
  const receivedNextId =
    outline &&
    receivedTeachTarget(
      TEACH_QUICK_REPLIES.next,
      {
        outline,
        plan,
        taughtSectionIds: new Set(unit.teach?.taughtSectionIds),
        pending: savedPending ?? [],
        sectionIndex: Math.max(0, unit.teach?.sectionIndex ?? 0),
      },
      new Set(unit.teach?.received?.sectionIds),
      false
    )
  const receivedNext = outline?.sections.find(({ id }) => id === receivedNextId)?.title
  // The pre-check waits for `Start lesson` or `Skip`.
  const awaitingPlan =
    lastMessage?.role === "assistant" &&
    lastMessage.status === "completed" &&
    isTeachPrecheck(lastMessage.content)
  const precheckAnswered = awaitingPlan
    ? Object.keys(answered?.[lastMessage.id] ?? {}).length
    : 0

  // A lesson that came in a `.blitz` file opens on its contents, with what is
  // written so far, until the learner takes its quick check or skips it.
  const received = unit.teach?.received && !unit.teach.received.started ? unit.teach.received : null
  const [checkOpened, setCheckOpened] = useState(false)
  const holding = Boolean(
    received &&
      outline &&
      chat &&
      !running &&
      !checkOpened &&
      !precheckAnswered &&
      lastMessage?.status === "completed" &&
      lastMessage.id === messages.find((message) => message.role === "assistant")?.id
  )
  const unwritten = received
    ? new Set(outline?.sections.map(({ id }) => id).filter((id) => !received.sectionIds.includes(id)))
    : undefined

  /** Shows the quick check a shared lesson came with. */
  function openCheck() {
    flushSync(() => setCheckOpened(true))
    reveal(document.querySelector(`[data-message-id="${lastMessage?.id}"]`))
  }

  /** Sends a quick reply or resumes a paused reply. */
  const send = useCallback(
    async (message: string, continuationOf?: string, spoken = false, after?: string) => {
      if (!activeChatId || sending || chat?.status === "running") return false
      setSending(true)
      setError("")
      revealNextReplyRef.current = true
      const controller = new AbortController()
      abortRef.current = controller
      const result = await sendTeachTurn({
        chatId: activeChatId,
        spoken,
        message,
        ...(continuationOf ? { continuationOf } : {}),
        ...(after ? { after } : {}),
        signal: controller.signal,
      })
      abortRef.current = undefined
      setSending(false)
      // Another tab or device already moved the lesson on; nothing went wrong.
      const movedOn = !result.ok && Boolean(after && result.movedOn)
      if (!result.ok && !result.paused && !movedOn) setError(result.error)
      return result.ok || Boolean(result.paused) || movedOn
    },
    [activeChatId, sending, chat?.status]
  )

  // Starts teaching as soon as a new session opens; the learner chose this unit.
  useEffect(() => {
    if (!lessonOpened || !chat || chat.status !== "idle" || chat.messages.length) return
    // Never teach from a title alone: wait until the unit has readable material.
    if (!unit.sources.some((source) => source.hasText)) return
    if (autoStartedRef.current === chat.id) return
    autoStartedRef.current = chat.id
    // Send after this effect so the request's state updates are not synchronous here.
    queueMicrotask(() => void send(TEACH_QUICK_REPLIES.start))
  }, [chat, lessonOpened, send, unit.sources])

  // The planning reply only plans; Blitz then starts on the first section the
  // plan keeps. The server reads the plan from that reply if it isn't saved
  // yet, and a reply that brought no plan still moves on, to section 1 in full.
  // A reload before it moves on sends it then. The server refuses the send
  // once the planning reply is no longer the latest, so a second tab or
  // device can't teach a section twice.
  const continuedPlanRef = useRef<string | undefined>(undefined)
  const planRequest = messages.at(-2)
  useEffect(() => {
    if (!lessonOpened || !chat || chat.status !== "idle" || sending) return
    if (
      lastMessage?.role !== "assistant" ||
      lastMessage.status !== "completed" ||
      planRequest?.role !== "user" ||
      planRequest.content.trim() !== TEACH_QUICK_REPLIES.precheckDone ||
      continuedPlanRef.current === lastMessage.id
    )
      return
    if (parseTeachSectionMarker(lastMessage.content)) return
    continuedPlanRef.current = lastMessage.id
    const planReply = lastMessage.id
    queueMicrotask(() => void send(TEACH_QUICK_REPLIES.next, undefined, false, planReply))
  }, [chat, lessonOpened, sending, lastMessage, planRequest, send])

  // Brings a new reply's opening into view once it appears, or once the
  // learner comes back to the lesson from another tab.
  const lastAssistantId = [...messages]
    .reverse()
    .find((message) => message.role === "assistant")?.id
  useEffect(() => {
    if (!inLesson || !lastAssistantId || !revealNextReplyRef.current) return
    revealNextReplyRef.current = false
    // The first reply plans the lesson, whose title and contents are above it.
    if (messages.length < 3) return
    reveal(document.querySelector(`[data-message-id="${lastAssistantId}"]`))
  }, [inLesson, lastAssistantId, messages.length])

  // The last reply in the lesson as shown. A section taught again in place is
  // the newest reply but sits earlier, so "latest" means the end of the lesson.
  const lastShownReplyId = useMemo(
    () =>
      arrangeTeachReplacements(messages).findLast(({ show }) => show?.role === "assistant")
        ?.show?.id,
    [messages]
  )

  // Returning to a unit resumes at the latest reply. This runs once, when the
  // lesson first shows, so it never competes with revealing a new reply. A
  // topic to find comes first, each time one is asked for, and then leaves the
  // address so a reload carries on from where the learner is.
  useEffect(() => {
    if (!inLesson || !chat) return
    const restored = restoredRef.current
    restoredRef.current = true
    if (find) {
      const address = new URL(window.location.href)
      address.searchParams.delete("find")
      window.history.replaceState(null, "", address)
      const found = columnRef.current && findInLesson(columnRef.current, find)
      if (found) {
        const range = document.createRange()
        range.selectNodeContents(found)
        setLessonHighlight(range)
        window.clearTimeout(foundTimer.current)
        foundTimer.current = window.setTimeout(() => setLessonHighlight(null), FOUND_HIGHLIGHT_MS)
        found.scrollIntoView({ block: "center" })
        return
      }
    }
    if (restored || chat.messages.length < 3 || !lastShownReplyId) return
    document
      .querySelector(`[data-message-id="${lastShownReplyId}"]`)
      ?.scrollIntoView({ block: "start" })
  }, [inLesson, chat, find, lastShownReplyId])
  useEffect(() => () => window.clearTimeout(foundTimer.current), [])

  /** Pauses the reply being written; the saved text stays and can be continued. */
  const pause = useCallback(async () => {
    const active = [...messages]
      .reverse()
      .find(
        (message) =>
          message.role === "assistant" && message.status === "running"
      )
    if (!activeChatId || !active) return
    const response = await fetch("/api/chat/pause", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId: activeChatId, messageId: active.id }),
    }).catch(() => null)
    abortRef.current?.abort()
    if (!response?.ok) setError("The reply could not be paused. Try again.")
  }, [activeChatId, messages])

  /** Compacts the session's context now, from the context sheet. */
  const compactNow = useCallback(async () => {
    if (!activeChatId || compacting) return
    setCompactRequested(true)
    setCompactError("")
    const failure = await compactTeachSession(activeChatId)
    setCompactRequested(false)
    if (failure) setCompactError(failure)
  }, [activeChatId, compacting])

  /** Scores a lesson quiz on the server and records it as study evidence. */
  const answerQuiz = useCallback(
    async (
      messageId: string,
      block: QuizBlock,
      selectedOptionIds: string[],
      confidence?: "guess"
    ) => {
      if (!activeChatId) return null
      const response = await fetch("/api/teach/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: activeChatId,
          messageId,
          quizId: block.id,
          selectedOptionIds,
          clientEventId: createClientMessageId(),
          ...(confidence ? { confidence } : {}),
        }),
      })
      const payload = (await response.json().catch(() => null)) as {
        correct?: unknown
        error?: unknown
      } | null
      if (!response.ok || typeof payload?.correct !== "boolean")
        throw new Error(
          typeof payload?.error === "string"
            ? payload.error
            : "Your answer could not be saved."
        )
      return { correct: payload.correct }
    },
    [activeChatId]
  )

  /** Shows a source in the side panel, leaving an open side chat one tab away. */
  const showSource = useCallback(
    (selection: SourceSelection | LearningSourceSelection) => {
      setSource(selection)
      setSideTab("source")
    },
    []
  )

  const openCitation = useCallback(
    (messageId: string, citation: ChatCitation) => {
      if (!activeChatId) return
      showSource({
        chatId: activeChatId,
        messageId: messageId as Id<"workspaceChatMessages">,
        citationId: citation.id,
      })
    },
    [activeChatId, showSource]
  )

  /** Opens the side chat, quoting a passage from the lesson when one was picked. */
  const openSideChat = useCallback((passage?: LessonPassage) => {
    if (passage) setQuote({ ...passage, id: createClientMessageId() })
    setSideChatOpen(true)
    setSideTab("chat")
  }, [])

  /** Closes the side chat, leaving an open source showing. */
  const closeSideChat = useCallback(() => {
    setSideChatOpen(false)
    setQuote(undefined)
    setSideTab("source")
  }, [])

  /** Closes whichever side panel tab is showing, revealing the other if there is one. */
  const closeSideTab = useCallback(() => {
    if (source && sideTab === "source") {
      setSource(undefined)
      setSideTab("chat")
    } else closeSideChat()
  }, [closeSideChat, sideTab, source])

  /** Closes the whole side panel, as dismissing it on a phone does. */
  const closeSidePanel = useCallback(() => {
    setSource(undefined)
    setSideChatOpen(false)
    setQuote(undefined)
  }, [])

  const clearQuote = useCallback(() => setQuote(undefined), [])

  // A suggested question picked under a section, waiting for the side chat to send it.
  const [followUp, setFollowUp] = useState<{ id: number; text: string; messageId: string } | null>(null)
  const followUpCount = useRef(0)

  /** Asks a section's suggested question in the side chat, keeping the lesson to lesson content. */
  const askFollowUp = useCallback(
    (messageId: string, text: string) => {
      setFollowUp({ id: ++followUpCount.current, text, messageId })
      openSideChat()
    },
    [openSideChat]
  )

  /** The side chat sent the suggestion, or left it in its composer; either way it is settled. */
  const onFollowUpAsked = useCallback((id: number) => {
    setFollowUp((current) => (current?.id === id ? null : current))
  }, [])

  /** A side chat started before the lesson had a session to remember it on. */
  const earlySideChat = useRef<Id<"workspaceChats"> | undefined>(undefined)

  /** Remembers a new side chat on this session, so it reopens with the lesson. */
  const rememberSideChat = useCallback(
    (sideChatId: Id<"workspaceChats">) => {
      if (!activeChatId) {
        earlySideChat.current = sideChatId
        return
      }
      void setTeachSideChat({ chatId: activeChatId, sideChatId }).catch(
        (failure: unknown) =>
          console.warn("Could not save the side chat", {
            message: failure instanceof Error ? failure.message : "Unknown error",
          })
      )
    },
    [activeChatId, setTeachSideChat]
  )

  useEffect(() => {
    if (!activeChatId || !earlySideChat.current) return
    rememberSideChat(earlySideChat.current)
    earlySideChat.current = undefined
  }, [activeChatId, rememberSideChat])

  // Answers draw on the section the question is about: a picked suggestion's
  // section, then the quoted passage's, otherwise the latest one.
  const askedFrom = followUp?.messageId ?? quote?.messageId
  const askedReply = askedFrom
    ? messages.find((message) => message.id === askedFrom)
    : messages.findLast((message) => message.role === "assistant")
  const askedSection = useMemo(() => {
    if (!askedReply) return undefined
    const marker = parseTeachSectionMarker(askedReply.content)
    const title =
      marker?.kind === "section"
        ? outline?.sections.find((section) => section.id === marker.id)?.title
        : undefined
    const text = stripTeachMarkers(askedReply.content)
      .trim()
      .slice(0, MAX_LESSON_SECTION_CHARACTERS)
    return text ? { title: title ?? unit.title, text } : undefined
  }, [askedReply, outline, unit.title])

  // A voice lesson. The tutor reads the lesson aloud as it writes it, and "next" moves on. Anything
  // else the learner says goes to the side chat, so the lesson holds only lesson content; its answer
  // is read, then the lesson carries on from the sentence it was stopped at.
  const [voiceAsk, setVoiceAsk] = useState<VoiceAsk | null>(null)
  /** The learner said "next" while this message was the latest; nothing is read until a newer one. */
  const [nextFrom, setNextFrom] = useState<string | null>(null)
  const nextHeld = nextFrom !== null && lastMessage?.id === nextFrom
  /** The "next" already sent, so it goes once. */
  const nextSent = useRef<string | null>(null)
  const askCount = useRef(0)
  /** The side chat had been open before voice asked something, so it stays open afterwards. */
  const keepSideChat = useRef(false)
  // The answer is read from the saved side chat, so it carries on if the panel is closed meanwhile.
  const sideChat = useQuery(
    api.workspaceChats.get,
    voiceAsk?.before && chat?.teachSideChatId ? { chatId: chat.teachSideChatId } : "skip"
  )
  const sideAnswer = voiceAsk?.before
    ? sideChat?.messages.find((message) => message.role === "assistant" && !voiceAsk.before?.includes(message.id))
    : undefined
  const lessonReply: VoiceReply =
    lastMessage?.role === "assistant"
      ? { id: lastMessage.id, text: spokenReplyText(lastMessage.content, outline), complete: lastMessage.status !== "running" }
      : null
  const voice = useVoiceSession({
    busy: false,
    readOnStart: true,
    onTurn: async (text, cut) => {
      if (text === TEACH_QUICK_REPLIES.next || /^(next|next section|go on|continue|carry on)[.!?]?$/i.test(text.trim())) {
        setVoiceAsk(null); setNextFrom(lastMessage?.id ?? "")
        return
      }
      if (!voiceAsk) keepSideChat.current = sideChatOpen
      const note = !cut?.heard ? "" : voiceAsk
        ? voiceCutNote(cut)
        : `The learner paused the lesson being read aloud to ask this, just after hearing: "${cut.heard.slice(-1500)}".`
      setVoiceAsk({ id: ++askCount.current, text, note })
      openSideChat()
    },
    // After "next", nothing is read until the next section starts.
    reply: nextHeld
      ? null
      : voiceAsk
        ? sideAnswer ? { id: sideAnswer.id, text: sideAnswer.content, complete: sideAnswer.status !== "running" } : null
        : lessonReply,
    onReplyDone: (id) => {
      if (!voiceAsk || id !== sideAnswer?.id) return
      // The answer has been read: back to the lesson. A phone's full-screen side chat closes so the
      // lesson shows again, unless the learner had it open already.
      setVoiceAsk(null)
      if (!keepSideChat.current && !window.matchMedia("(min-width: 1024px)").matches) closeSidePanel()
    },
  })
  /** The side chat sent the question, or couldn't, in which case the lesson carries on. */
  const report = voice.report
  const currentAsk = useRef(voiceAsk)
  // A layout effect, so it is current before the side chat's own effect sends the ask and reports back.
  useLayoutEffect(() => { currentAsk.current = voiceAsk })
  const onAsked = useCallback((id: number, sent: boolean, before?: string[]) => {
    // A send settles only when its reply stream ends, by which time the answer may have been read.
    if (currentAsk.current?.id !== id) return
    setVoiceAsk((ask) => (ask?.id !== id ? ask : sent ? { ...ask, before: before ?? [] } : null))
    if (!sent) report("Your question didn't reach the side chat. Ask it again.")
  }, [report])
  const voiceOn = voice.phase !== "off"
  // Only the Lesson tab has the control that stops it.
  const replyReader = useReplyReader(readReplies && !voiceOn && inLesson, messages, outline)
  const say = voice.say
  const nextByVoice = useCallback(() => say(TEACH_QUICK_REPLIES.next), [say])
  const voiceBar = (
    <VoiceBar
      session={voice}
      hint={'Questions go to the side chat. Say "next" for the next section.'}
      onNext={activeChatId ? nextByVoice : undefined}
    />
  )
  // While the side chat shows, the bar sits under it, beside the conversation it is having.
  const voiceBarInChat = voiceOn && sideChatOpen && (!source || sideTab === "chat")
  // "Next" goes to the tutor once the section being written has finished.
  useEffect(() => {
    if (!nextHeld || !voiceOn || running || sending || nextSent.current === nextFrom) return
    nextSent.current = nextFrom
    // A failed reply is resumed, as the dock does; moving on from it could
    // repeat its section if its progress wasn't saved. A section that needs no
    // reply is shown instead, as the dock offers.
    const failed =
      lastMessage?.role === "assistant" && lastMessage.status === "failed" && !receivedNext
    void send(
      failed ? "" : TEACH_QUICK_REPLIES.next,
      failed ? nextFrom : undefined,
      true,
      failed ? undefined : nextFrom
    )
      .then((sent) => {
        // A resumed reply keeps its id, so the next "next" must be free to go.
        if (sent && failed) nextSent.current = null
        if (sent) return
        // Saying "next" again retries it; the dock that shows send errors is hidden during voice.
        nextSent.current = null
        report("The next section didn't start. Say next again.")
      })
      .finally(() => setNextFrom(null))
  }, [nextHeld, nextFrom, voiceOn, running, sending, send, report, lastMessage, receivedNext])
  /** Starts voice afresh, without a question or "next" left from an earlier session. */
  const startVoice = voice.start
  const voiceStarter = useMemo(
    () => ({ ...voice, start: () => { setVoiceAsk(null); setNextFrom(null); startVoice() } }),
    [voice, startVoice]
  )
  // Leaving the lesson ends a voice lesson, whose controls are on it.
  const stopVoice = voice.stop
  useEffect(() => {
    if (!inLesson) stopVoice()
  }, [inLesson, stopVoice])
  useCloseWhenHidden(inLesson, closeSidePanel)

  /** Scrolls to a section already taught. */
  const openSection = useCallback(
    (index: number) => {
      const section = outline?.sections[index]
      if (!section) return
      reveal(document.getElementById(`teach-section-${section.id}`))
    },
    [outline]
  )

  /** Asks the tutor to jump ahead to a section. */
  const jumpToSection = useCallback(
    (index: number) => {
      const section = outline?.sections[index]
      if (!section) return
      void send(teachJumpMessage(index, section))
    },
    [outline, send]
  )

  /**
   * Teaches a section again in a new style. The new version replaces the
   * section's reply where it stands, so the learner's place in the lesson
   * does not move. The new reply is brought into view as it starts.
   */
  const teachAgain = useCallback(
    async (messageId: string, style: TeachRedoStyle) => {
      if (!activeChatId || sending || chat?.status === "running") return
      setSending(true)
      setError("")
      revealNextReplyRef.current = true
      const controller = new AbortController()
      abortRef.current = controller
      const result = await sendTeachTurn({
        chatId: activeChatId,
        message: "",
        redo: { messageId, style },
        signal: controller.signal,
      })
      abortRef.current = undefined
      setSending(false)
      if (!result.ok && !result.paused) setError(result.error)
    },
    [activeChatId, sending, chat?.status]
  )

  // The reply the outline opens for each section: the latest one written for
  // it, which a section taught again in place also shows in its old slot.
  // A reply still being written can't be taught again; one that stopped can.
  const sectionReplies = useMemo(() => {
    const finished = new Set<string>(
      messages.filter((message) => message.status !== "running").map((message) => message.id)
    )
    const replies = new Map<string, { id: string; finished: boolean }>()
    for (const marker of replyMarkers)
      if (marker.sectionId)
        replies.set(marker.sectionId, { id: marker.id, finished: finished.has(marker.id) })
    return replies
  }, [replyMarkers, messages])

  // Shows a "latest" button when the learner has scrolled away from the end.
  const onScroll = useCallback(() => {
    const element = scrollRef.current
    if (!element) return
    setShowJump(
      element.scrollHeight - element.scrollTop - element.clientHeight > 600
    )
  }, [])

  // While a reply is written it names its section, which for a section taught
  // again isn't the one that comes next. Until its marker arrives, a reply to
  // Next is the section that comes next.
  const writing =
    lastMessage?.role === "assistant" && lastMessage.status === "running" ? lastMessage : undefined
  const writingMarker = writing && parseTeachSectionMarker(writing.content)
  const writingTitle =
    writingMarker?.kind === "section"
      ? outline?.sections.find((section) => section.id === writingMarker.id)?.title
      : writingMarker?.kind === "done"
        ? "the recap"
        : writing &&
            !writing.replacesMessageId &&
            messages.at(-2)?.content.trim() === TEACH_QUICK_REPLIES.next
          ? (nextTitle ?? "the recap")
          : undefined
  const noMaterial = Boolean(chat) && !hasReadableMaterial && !messages.length
  const dockState: TeachDockState = !chat
    ? { kind: "starting" }
    : noMaterial
      ? { kind: "none" }
      : running
        ? outline
          ? { kind: "writing", section: writingTitle }
          : { kind: "starting" }
        : compacting
          ? { kind: "compacting" }
        : updating
          ? { kind: "updating" }
        : lastMessage?.role === "assistant" && lastMessage.status === "failed"
          ? {
              kind: "paused",
              hasText: Boolean(lastMessage.content.trim()),
              ...(receivedNext ? { next: receivedNext } : {}),
            }
          : awaitingPlan
            ? { kind: "precheck", answered: precheckAnswered }
            : complete
              ? { kind: "none" }
              : { kind: "ready", next: nextTitle }
  /** The lesson's model is no longer on the learner's account, so they choose what carries on. */
  const modelGone = dockState.kind === "paused" && chat?.lastErrorReason === "model-unavailable"

  const sideOpen = sideChatOpen || Boolean(source)
  // Nothing has been started while the lesson is still being planned or checked.
  const shownIndex = outline && (taughtSectionIds.size || sectionIndex) ? sectionIndex : -1
  // The lesson's own title, when it says more than the unit's.
  const subtitle =
    outline && !unit.title.toLowerCase().includes(outline.title.trim().toLowerCase())
      ? inlineMathToText(outline.title)
      : null

  /** The unit's menu, shown on whichever tab is open. */
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={unitOptionsRef}
          variant="ghost"
          size="icon"
          className="size-11 rounded-full text-muted-foreground"
          aria-label="Unit options"
        >
          <span aria-hidden="true" className="text-xl leading-none">
            ⋯
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-60">
        {inLesson && dockState.kind === "writing" ? (
          <DropdownMenuItem onSelect={() => void pause()} className="min-h-11">
            Pause writing
          </DropdownMenuItem>
        ) : null}
        {inLesson && chat && !voiceOn && speech.listen ? (
          <DropdownMenuItem onSelect={() => speech.whenReady(voiceStarter.start)} disabled={!activeChatId || noMaterial} className="min-h-11">
            Voice lesson
          </DropdownMenuItem>
        ) : null}
        {inLesson && chat ? (
          <ReadRepliesToggle enabled={readReplies} onChange={setReadReplies} reader={replyReader} />
        ) : null}
        <DropdownMenuItem onSelect={() => setSourcesOpen(true)} className="min-h-11">
          Sources
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => openShare({ kind: "unit", projectId: unit.projectId, id: unit.id, title: unit.title })}
          className="min-h-11"
        >
          Share unit
        </DropdownMenuItem>
        {features.contextUsage && chat?.contextUsage ? (
          <DropdownMenuItem onSelect={() => setContextOpen(true)} className="group min-h-11">
            Session context
            <TeachContextMeter usage={chat.contextUsage} compacting={compacting} />
          </DropdownMenuItem>
        ) : null}
        {chat && messages.length ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="min-h-11" disabled={running} onSelect={() => setConfirmRestart(true)}>
              Restart lesson
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setSummaryOpen(true)} className="min-h-11">
              End session
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  /** Draws the header for one of the other tabs, with the menu on whichever is open. */
  function tabHeader(own: UnitTab, options: Parameters<RenderUnitHeader>[0]) {
    return <UnitHeader unit={context} tab={own} menu={own === tab ? menu : null} {...options} />
  }

  return (
    <>
    {/* `overflow-hidden` keeps the lesson exactly one screen tall, so
        scrolling a reply into view never scrolls the page behind it. */}
    <div hidden={!inLesson} className="flex h-dvh min-h-0 flex-col overflow-hidden text-foreground md:h-svh">
      <UnitHeader
        unit={context}
        tab="lesson"
        menu={inLesson ? menu : null}
        live={voiceOn}
        progress={
          outline
            ? sectionSegments({ outline, sectionIndex: shownIndex, taughtSectionIds, plan })
            : []
        }
        onSegment={(key) => reveal(document.getElementById(`teach-section-${key}`))}
        ask={{
          open: sideChatOpen,
          onClick: () => (sideChatOpen ? closeSideChat() : openSideChat()),
        }}
      />
      {lessonUpdate ? (
        <TeachUpdateNotice
          className="mx-auto w-full max-w-[760px] shrink-0 px-5 py-2.5"
          newFileCount={lessonUpdate.newSources.length}
          runningFileCount={lessonUpdate.run?.sourceCount ?? 0}
          running={updating}
          error={
            updateStartError ??
            (lessonUpdate.run?.status === "failed" ? lessonUpdate.run.error : null)
          }
          blocked={running || compacting}
          starting={startingUpdate}
          onUpdate={() => void updateLesson()}
          onDismiss={() => void dismissUpdateError()}
          dismissing={dismissingUpdate}
        />
      ) : null}
      <div ref={rowRef} className="flex min-h-0 flex-1">
        <main aria-label="Lesson" className="relative min-w-0 flex-1">
          {/* `relative` contains KaTeX's absolutely positioned accessible copies. */}
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className={cn(
              "relative h-full overflow-y-auto transition-opacity duration-300",
              // While the learner talks, the lesson steps back so the caption is the focus.
              (voice.phase === "hearing" || voice.phase === "thinking") && "opacity-55"
            )}
          >
            {/* The bottom padding lets the last lines scroll clear of the button
                floating over them. */}
            <div
              ref={columnRef}
              className="mx-auto w-full max-w-[760px] px-5 pt-8 pb-40 md:pt-14"
            >
              <header>
                <h1 className="font-heading text-[36px] leading-[1.08] font-semibold tracking-[-0.032em] text-balance break-words md:text-[52px]">
                  {unit.title}
                </h1>
                {received && outline ? (
                  <p className="mt-3 text-lg leading-normal text-pretty text-muted-foreground md:text-xl">
                    {receivedLessonIntro(received.sectionIds.length, outline.sections.length, awaitingPlan)}
                  </p>
                ) : subtitle ? (
                  <p className="mt-3 text-lg leading-normal text-pretty text-muted-foreground md:text-xl">
                    {subtitle}
                  </p>
                ) : null}
                {outline ? (
                  <div className="mt-7 md:mt-9">
                    <TeachOutlineList
                      outline={outline}
                      sectionIndex={shownIndex}
                      taughtSectionIds={taughtSectionIds}
                      plan={plan}
                      unwritten={unwritten}
                      pending={pendingSections}
                      busy={running || updating}
                      sectionReplies={sectionReplies}
                      onOpenSection={openSection}
                      onJumpToSection={jumpToSection}
                      onTeachAgain={(messageId, style) => void teachAgain(messageId, style)}
                    />
                  </div>
                ) : null}
              </header>
              <div className="mt-12 md:mt-18">
                {noMaterial ? (
                  <>
                    <p className="text-lg text-pretty text-muted-foreground">
                      This unit has no readable files yet. Add some for the lesson to be taught from.
                    </p>
                    <Button asChild variant="brand" size="pill" className="mt-5">
                      <Link href={projectHref(String(unit.projectId))}>Add material</Link>
                    </Button>
                  </>
                ) : holding ? null : chat ? (
                  <TeachLesson
                    messages={messages}
                    outline={outline}
                    answered={answered}
                    onCitation={openCitation}
                    onQuizAnswer={answerQuiz}
                    onFollowUp={askFollowUp}
                    compactions={chat.contextCompactions}
                    updates={lessonUpdates}
                    replyMarkers={replyMarkers}
                  />
                ) : (
                  <div className="space-y-3" aria-hidden="true">
                    <Skeleton className="h-8 w-2/3" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-5/6" />
                  </div>
                )}
              </div>
              {complete && chat && !running ? (
                <UnitComplete unit={context} nextUnit={unit.nextUnit} />
              ) : null}
            </div>
          </div>
          {chat && inLesson ? (
            <TeachAskOverlay
              scrollRef={scrollRef}
              columnRef={columnRef}
              heldRange={quote?.range}
              onAsk={openSideChat}
            />
          ) : null}

          {/* The lesson's controls float over the bottom of the text, centred at the
              dock's own width. A short fade behind them keeps them readable; only the
              controls themselves take clicks, so the text beside them stays selectable. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-linear-to-t from-background from-40% to-transparent pt-12 [&>*]:pointer-events-auto">
            {showJump ? (
              <div className="mx-auto mb-2 w-fit">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    reveal(
                      lastShownReplyId
                        ? document.querySelector(
                            `[data-message-id="${lastShownReplyId}"]`
                          )
                        : null
                    )
                  }
                  className="h-10 rounded-full bg-background px-4 text-[15px] shadow-md dark:bg-background dark:hover:bg-muted"
                >
                  Latest
                  <ArrowDownIcon aria-hidden="true" />
                </Button>
              </div>
            ) : null}
            {dockState.kind === "paused" &&
            chat &&
            isHandoffReason(chat.lastErrorReason) &&
            lastMessage?.role === "assistant" ? (
              <div
                className={cn(
                  "mx-auto w-full max-w-[760px] px-5",
                  modelGone && "pb-[max(1.125rem,env(safe-area-inset-bottom))] md:pb-6"
                )}
              >
                <ProviderHandoffOffer
                  chatId={chat.id}
                  messageId={lastMessage.id}
                  providerId={chat.providerId}
                  reason={chat.lastErrorReason}
                  problem={chat.lastError}
                  disabled={sending}
                  onContinue={async () => { await send("", lastMessage.id) }}
                />
              </div>
            ) : null}
            {(voiceOn && !voiceBarInChat) || voice.error ? (
              // It takes the dock's place, at the width of the lesson.
              <div className="mx-auto w-full max-w-[760px] px-5 pt-2 pb-[max(1.125rem,env(safe-area-inset-bottom))]">
                <VoiceError session={voice} />
                {voiceOn && !voiceBarInChat ? voiceBar : null}
              </div>
            ) : null}
            {/* Trying again on a model the account can't use only fails, so the offer takes the button's place. */}
            {voiceOn || modelGone ? null : holding && !error && !updating && !compacting ? (
              <div className="mx-auto flex w-full max-w-[508px] gap-2.5 px-5 pb-[max(1.125rem,env(safe-area-inset-bottom))] md:pb-6">
                {awaitingPlan ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="pill-lg"
                      onClick={() => void send(TEACH_QUICK_REPLIES.skipPrecheck, undefined, false, lastMessage?.id)}
                      className="min-w-0 flex-1"
                    >
                      Skip
                    </Button>
                    <Button type="button" variant="brand" size="pill-lg" onClick={openCheck} className="min-w-0 flex-1">
                      Quick check
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="brand"
                    size="pill-lg"
                    onClick={() => void send(TEACH_QUICK_REPLIES.next, undefined, false, lastMessage?.id)}
                    className="min-w-0 flex-1"
                  >
                    Start lesson
                  </Button>
                )}
              </div>
            ) : (
              <TeachDock
                state={dockState}
                error={error}
                active={inLesson}
                // Tied to the reply on screen, so a stale tab can't move the lesson twice.
                onSend={(message) => void send(message, undefined, false, lastMessage?.id)}
                onResume={() =>
                  lastMessage?.role === "assistant"
                    ? void send("", lastMessage.id)
                    : undefined
                }
              />
            )}
          </div>
        </main>

      {sideOpen ? (
        <div
          // The max width keeps a saved width from crowding the lesson after the window shrinks.
          className="contents lg:relative lg:block lg:h-full lg:w-[min(36vw,480px)] lg:max-w-[calc(100%-30rem)] lg:min-w-96 lg:shrink-0"
          style={sideWidth.width === null ? undefined : { width: sideWidth.width }}
        >
          {/* Only the desktop panel resizes; on smaller screens it is a full-screen dialog. */}
          <ResizeHandle
            label="Resize side panel"
            min={SIDE_PANE_MIN_WIDTH}
            max={() => (rowRef.current?.clientWidth ?? window.innerWidth) - LESSON_MIN_WIDTH}
            onResize={sideWidth.resize}
            onResizeEnd={sideWidth.save}
            onReset={sideWidth.reset}
            className="hidden lg:block"
          />
          <LearningSidePane
            sourceSelection={source}
            chatOpen={sideChatOpen}
            chatLesson={{
              projectId: unit.projectId,
              ...(quote
                ? {
                    quote: {
                      id: quote.id,
                      messageId: quote.messageId,
                      text: quote.text,
                    },
                  }
                : {}),
              ...(askedSection ? { section: askedSection } : {}),
              ask: followUp ? { id: followUp.id, text: followUp.text } : null,
              onAsked: onFollowUpAsked,
              onQuoteCleared: clearQuote,
              onChatStarted: rememberSideChat,
              ...(voiceOn
                ? {
                    voice: {
                      ask: voiceAsk && !voiceAsk.before ? { id: voiceAsk.id, text: voiceAsk.text, note: voiceAsk.note } : null,
                      onAsked,
                      bar: voiceBarInChat ? voiceBar : null,
                    },
                  }
                : {}),
            }}
            lessonChatId={chat?.teachSideChatId ?? undefined}
            activeTab={source ? sideTab : "chat"}
            onTabChange={setSideTab}
            onCloseTab={closeSideTab}
            onClose={closeSidePanel}
            onOpenSource={showSource}
          />
        </div>
      ) : null}
      </div>
    </div>

      {opened.has("test") ? (
        <div hidden={tab !== "test"}>
          <UnitTest unit={context} active={tab === "test"} header={(options) => tabHeader("test", options)} />
        </div>
      ) : null}
      {opened.has("cards") ? (
        <div hidden={tab !== "cards"}>
          <UnitCards
            unit={context}
            complete={complete}
            active={tab === "cards"}
            header={(options) => tabHeader("cards", options)}
          />
        </div>
      ) : null}
      {opened.has("listen") ? (
        <div hidden={tab !== "listen"}>
          <UnitListen unit={context} active={tab === "listen"} header={(options) => tabHeader("listen", options)} />
        </div>
      ) : null}

      <UnitSourcesDialog
        open={sourcesOpen}
        onOpenChange={setSourcesOpen}
        onCloseAutoFocus={focusUnitOptions}
        projectId={String(unit.projectId)}
        sources={unit.sources}
        // Beside the lesson, or on its own page from the other tabs.
        onOpen={
          inLesson
            ? (item) =>
                showSource({
                  kind: "learning",
                  projectId: unit.projectId,
                  sourceId: item.id,
                  filename: item.filename,
                })
            : undefined
        }
      />
      <EndSessionDialog
        open={summaryOpen}
        onOpenChange={setSummaryOpen}
        onCloseAutoFocus={focusUnitOptions}
        unit={context}
        since={sittingStartedAt}
      />

      {features.contextUsage && chat?.contextUsage ? (
        <TeachContextDetails
          open={contextOpen}
          onOpenChange={setContextOpen}
          onCloseAutoFocus={focusUnitOptions}
          usage={chat.contextUsage}
          compacting={compacting}
          canCompact={features.compact && !running}
          onCompact={() => void compactNow()}
          error={compactError}
        />
      ) : null}

      <RestartLessonDialog
        open={confirmRestart}
        onOpenChange={setConfirmRestart}
        onCloseAutoFocus={focusUnitOptions}
        onRestart={() => {
          setChatId(undefined)
          restoredRef.current = false
          restartTeach({ unitId: unit.id })
            // Restarting from another tab shows the lesson it starts.
            .then(() => {
              if (!inLesson)
                window.history.pushState(null, "", unitHref(String(unit.projectId), String(unit.id)))
            })
            .catch(() => setError("The lesson could not be restarted. Try again."))
        }}
      />
    </>
  )
}

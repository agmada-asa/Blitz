"use client"

/**
 * A unit's page: its Lesson, and its Practice, Cards and Listen tabs beside it.
 * Each tab stays loaded once opened, so moving between them never loses a
 * place, and the address holds the tab so back and reload work.
 *
 * The Lesson is a live, source-grounded tutor session with its contents at the
 * top, citations that open the original material, quizzes that count as study
 * evidence, and one button that moves it along. The session itself is a
 * workspace chat (`purpose: "teach"`), so replies stream through `/api/chat`
 * and render from Convex as they are saved. Nothing is written until the
 * Lesson tab is opened. `?find=<topic>` opens the lesson where it covers a
 * topic, such as one answered incorrectly in practice, and `?section=` with
 * `&words=` opens it at a place found in search. Find in this lesson takes the
 * tabs' place in the header.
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

import { DashboardSpeed01Icon, Mic01Icon, PauseIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { VoiceBar, VoiceError } from "@/components/voice/voice-conversation"
import { useSpeech } from "@/components/voice/speech-setup"
import { useMutation, useQuery } from "convex/react"
import { EmptyPage } from "@/components/page-container"
import { PageHeaderSkeleton } from "@/components/page-header"
import { ProviderHandoffOffer } from "@/components/chat/provider-handoff-offer"
import { useSavedChat } from "@/components/chat/use-saved-chat"
import { TeachAskOverlay } from "@/components/learn/teach-ask-overlay"
import {
  ReadRepliesToggle,
  useReadRepliesSetting,
  useReplyReader,
} from "@/components/learn/teach-voice"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { PageLeaving, PageTransition } from "@/components/motion/page-transition"
import { PanelShown } from "@/components/motion/panel-shown"
import { dropFromAddress } from "@/hooks/use-arrival"
import { useCentreGlide } from "@/hooks/use-centre-glide"
import { useCloseWhenHidden } from "@/hooks/use-close-when-hidden"
import { useMinuteClock } from "@/hooks/use-minute-clock"

import { LessonSidePanel, useLessonSidePanel } from "@/components/learn/lesson-side-panel"
import {
  TeachContextDetails,
  TeachContextMeter,
} from "@/components/learn/teach-context-meter"
import { TeachDock, type TeachDockState } from "@/components/learn/teach-dock"
import { TeachLesson } from "@/components/learn/teach-lesson"
import { TeachUpdateNotice } from "@/components/learn/teach-update-notice"
import { sectionSegments, TeachOutlineList } from "@/components/learn/teach-outline"
import { useLessonProgress, type LoadedUnit } from "@/components/learn/use-lesson-progress"
import { useLessonVoice } from "@/components/learn/use-lesson-voice"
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
import { useReadingProgress } from "@/components/progress/use-reading-progress"
import { projectHref, unitHref, type UnitTab } from "@/components/projects/project-page"
import { FindBar, FindMenuItem } from "@/components/search/find-bar"
import { useSearchControls } from "@/components/search/search-provider"
import { useFind } from "@/components/search/use-find"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ArrowDownIcon,
  CheckCircleIcon,
  MoreIcon,
  RestartIcon,
  ShareIcon,
  SourcesIcon,
} from "@/components/ui/icon"
import { PAGE_COLUMN, PaneLayout } from "@/components/ui/pane-layout"
import { Skeleton } from "@/components/ui/skeleton"
import { isHandoffReason } from "@/lib/provider-handoff"
import { cn } from "@/lib/utils"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { CitationLink } from "@/lib/citations"
import { arriveAt } from "@/lib/client/find-text"
import { findInLesson, setLessonHighlight } from "@/lib/client/lesson-passage-dom"
import { glideToTop } from "@/lib/client/section-reveal"
import { openShare } from "@/lib/client/share"
import { sittingStart } from "@/lib/client/teach-sitting"
import { inlineMathToText } from "@/lib/math-text"
import {
  compactTeachSession,
  createClientMessageId,
  prewarmTeachSession,
  sendTeachTurn,
} from "@/lib/client/teach-turn"
import { startTeachUpdate } from "@/lib/client/teach-update"
import { providerThreadFeatures } from "@/lib/provider-thread-features"
import { linkedWordsMatcher } from "@/lib/search"
import { receivedLessonIntro } from "@/lib/share/words"
import type { QuizBlock } from "@/lib/interactive-blocks"
import {
  isTeachPrecheck,
  parseTeachSectionMarker,
  TEACH_QUICK_REPLIES,
  teachJumpMessage,
  type TeachRedoStyle,
} from "@/lib/teach"
import { arrangeTeachReplacements, isTeachUpdateRunning } from "@/lib/teach-updates"

/** How long a Compact now request holds a session, matching the server's lease. */
const COMPACTION_LEASE_MS = 5 * 60 * 1_000

/** How long after something is sent the button says the tutor is on it, in milliseconds. */
const WAITING_AFTER_MS = 350

/**
 * How long after a section lands Next is ignored, in milliseconds. A section
 * written ahead is there between the two clicks of a double click, and the
 * second would skip it.
 */
const NEXT_AGAIN_MS = 700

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

/** Lists the replies of a section: the one that opens it, and any after it until another begins. */
function repliesFrom(opening: Element): Element[] {
  const replies = [...(opening.parentElement?.querySelectorAll("article[data-message-id]") ?? [opening])]
  const from = replies.slice(Math.max(0, replies.indexOf(opening)))
  const next = from.findIndex((reply, index) => index > 0 && reply.id.startsWith("teach-section-"))
  return next < 0 ? from : from.slice(0, next)
}

/** Renders a unit's page, whichever of its tabs is showing as it is left. */
export function TeachSession({ unitId }: { unitId: string }) {
  return (
    <PageLeaving>
      <UnitPage unitId={unitId} />
    </PageLeaving>
  )
}

/**
 * Loads a unit and renders its page, or a not-found state.
 * @param unitId The unit to open.
 */
function UnitPage({ unitId }: { unitId: string }) {
  const unit = useQuery(api.units.get, { unitId: unitId as Id<"units"> })
  if (unit === undefined)
    return (
      <div role="status" aria-label="Loading the unit">
        <PageHeaderSkeleton />
        <PageTransition className="mx-auto max-w-[760px] space-y-4 px-5 pt-14">
          <Skeleton className="h-12 w-3/4" />
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="mt-8 h-40 w-full rounded-2xl" />
        </PageTransition>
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

/** Runs the page for a loaded unit. */
function LoadedTeachSession({ unit }: { unit: LoadedUnit }) {
  const params = useSearchParams()
  const tab = readUnitTab(params.get("tab"))
  /** The topic to open the lesson at, until it has been found. */
  const find = params.get("find")
  // Where a search result opens the lesson: one of its sections, and the words to light up.
  const searchedSection = params.get("section")
  const searchedWords = params.get("words")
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
  /** What was sent has taken long enough to say so. A section written ahead is there sooner. */
  const [waiting, setWaiting] = useState(false)
  /** The reply that was the latest when something was last sent, so one after it is the answer. */
  const [movedFrom, setMovedFrom] = useState<string | null>()
  const [error, setError] = useState("")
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
  /** Holds the lesson's replies, which the header's line follows the learner through. */
  const lessonRef = useRef<HTMLDivElement>(null)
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

  const chat = useSavedChat(activeChatId)
  const answered = useQuery(
    api.teach.answeredQuizzes,
    activeChatId ? { chatId: activeChatId } : "skip"
  )
  const messages = useMemo(() => chat?.messages ?? [], [chat?.messages])
  const lastMessage = messages.at(-1)
  const running = chat?.status === "running" || (sending && waiting)
  const lastAssistantId = messages.findLast((message) => message.role === "assistant")?.id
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

  // Hands-free: new replies are read aloud while the learner has it on.
  const speech = useSpeech()
  const [wantsReplies, setReadReplies] = useReadRepliesSetting()
  const readReplies = wantsReplies && speech.ready

  const lessonUpdates = useMemo(() => chat?.teachUpdates ?? [], [chat?.teachUpdates])
  const lastUpdateAt = lessonUpdates.at(-1)?.at ?? 0
  const {
    outline,
    plan,
    replyMarkers,
    sectionIndex,
    taughtSectionIds,
    pendingSections,
    complete,
    nextTitle,
    receivedNext,
  } = useLessonProgress(unit, messages, lastUpdateAt)
  /** Whether the lesson was still going at some point while this page was open. */
  const [wasTeaching, setWasTeaching] = useState(false)
  if (outline && !complete && !wasTeaching) setWasTeaching(true)
  const panel = useLessonSidePanel({
    lessonChatId: activeChatId,
    messages,
    outline,
    unitTitle: unit.title,
  })
  const mainRef = useRef<HTMLElement>(null)
  const panelOpen = Boolean(panel.chatOpen || panel.source)
  useCentreGlide(mainRef, panelOpen)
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

  /** Whether the latest reply is a section, the only kind the next one is written behind. */
  const afterSection =
    lastMessage?.role === "assistant" && parseTeachSectionMarker(lastMessage.content)?.kind === "section"

  /** Sends a quick reply or resumes a paused reply. */
  const send = useCallback(
    async (message: string, continuationOf?: string, spoken = false, after?: string) => {
      if (!activeChatId || sending || chat?.status === "running") return false
      setSending(true)
      setMovedFrom(lastAssistantId ?? null)
      const mayBeWritten = afterSection && message === TEACH_QUICK_REPLIES.next
      if (!mayBeWritten) setWaiting(true)
      const wait = window.setTimeout(() => setWaiting(true), WAITING_AFTER_MS)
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
      window.clearTimeout(wait)
      setWaiting(false)
      setSending(false)
      // Another tab or device already moved the lesson on; nothing went wrong.
      const movedOn = !result.ok && Boolean(after && result.movedOn)
      if (!result.ok && !result.paused && !movedOn) setError(result.error)
      return result.ok || Boolean(result.paused) || movedOn
    },
    [activeChatId, sending, chat?.status, lastAssistantId, afterSection]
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
  const firstReply = messages.length < 3
  useEffect(() => {
    if (!inLesson || !lastAssistantId || !revealNextReplyRef.current) return
    revealNextReplyRef.current = false
    // The first reply plans the lesson, whose title and contents are above it.
    if (firstReply) return
    reveal(document.querySelector(`[data-message-id="${lastAssistantId}"]`))
  }, [inLesson, lastAssistantId, firstReply])

  /** Whether the reply that is arriving is still being written, for the page to follow it to the top. */
  const stillWritingRef = useRef(false)
  useLayoutEffect(() => {
    stillWritingRef.current = chat?.status === "running"
  }, [chat?.status])
  const glideRef = useRef<() => void>(undefined)
  useEffect(() => () => glideRef.current?.(), [])
  /** When a section that was already written last landed. */
  const arrivedAtRef = useRef(-Infinity)
  /** Whether a press on Next is the second click of the one that brought this section. */
  const pressedTwice = (): boolean => performance.now() - arrivedAtRef.current < NEXT_AGAIN_MS
  /** Glides to a section that was already written, as its words come in. */
  const onArrive = useCallback(
    (reply: HTMLElement) => {
      arrivedAtRef.current = performance.now()
      revealNextReplyRef.current = false
      glideRef.current?.()
      if (!firstReply) glideRef.current = glideToTop(reply, () => stillWritingRef.current)
    },
    [firstReply]
  )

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
  // topic to find, or a place found in search, comes first, each time one is
  // asked for, and then leaves the address so a reload carries on from where
  // the learner is.
  useEffect(() => {
    if (!inLesson || !chat) return
    const restored = restoredRef.current
    restoredRef.current = true
    if (searchedSection || searchedWords) {
      dropFromAddress(["section", "words"])
      const heading = searchedSection ? document.getElementById(`teach-section-${searchedSection}`) : null
      if (heading) reveal(heading)
      const matcher = linkedWordsMatcher(searchedWords)
      const places = heading ? repliesFrom(heading) : columnRef.current ? [columnRef.current] : []
      if ((matcher && places.some((place) => arriveAt(place, matcher))) || heading) return
    }
    if (find) {
      dropFromAddress(["find"])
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
  }, [inLesson, chat, find, lastShownReplyId, searchedSection, searchedWords])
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

  const { showSource } = panel
  /** Shows the source a reply cites beside the lesson. */
  const openCitation = useCallback(
    (messageId: string, citation: CitationLink) => {
      if (!activeChatId) return
      showSource({
        chatId: activeChatId,
        messageId: messageId as Id<"workspaceChatMessages">,
        citationId: citation.id,
      })
    },
    [activeChatId, showSource]
  )

  const voice = useLessonVoice({
    chat,
    outline,
    receivedNext,
    busy: running || sending || compacting,
    showing: inLesson,
    panel,
    send,
  })
  /** The reply that answered the last press here, once there is one. */
  const askedId = movedFrom !== undefined && lastAssistantId !== movedFrom ? lastAssistantId : undefined
  // Only the Lesson tab has the control that stops it.
  const replyReader = useReplyReader(readReplies && !voice.on && inLesson, messages, outline, askedId)
  const voiceBar = (
    <VoiceBar
      session={voice.session}
      hint={'Questions go to the side chat. Say "next" for the next section.'}
      onNext={activeChatId ? () => { if (!pressedTwice()) voice.next() } : undefined}
    />
  )
  // While the side chat shows, the bar sits under it, beside the conversation it is having.
  const voiceBarInChat = voice.on && panel.chatShowing
  useCloseWhenHidden(inLesson, panel.close)

  const finder = useFind({
    place: "lesson",
    rootRef: columnRef,
    main: true,
    enabled: inLesson && Boolean(chat) && messages.length > 0,
  })
  // What is asked from search over the lesson goes beside it, never into it.
  const { registerAsk } = useSearchControls()
  const { askFromSearch } = panel
  useEffect(() => {
    if (!inLesson) return
    return registerAsk({ projectId: String(unit.projectId), ask: askFromSearch })
  }, [askFromSearch, inLesson, registerAsk, unit.projectId])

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
      setWaiting(true)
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
      setWaiting(false)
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

  const sectionIds = useMemo(() => outline?.sections.map(({ id }) => id) ?? [], [outline])
  const reading = useReadingProgress(lessonRef, sectionIds, "teach-section-")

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
  /** A new lesson's first message goes by itself, so there is nothing to press until it has failed. */
  const unsent = Boolean(chat) && !messages.length && !noMaterial && !error
  const dockState: TeachDockState = !chat || unsent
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
          size="icon-pill"
          className="text-muted-foreground"
          aria-label="Unit options"
        >
          <MoreIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-60"
        onCloseAutoFocus={(event) => {
          // The find bar was opened from here, so the keyboard belongs in it.
          if (!finder.isOpen) return
          event.preventDefault()
          finder.focus()
        }}
      >
        <DropdownMenuGroup>
          {inLesson && messages.length ? <FindMenuItem find={finder} /> : null}
          <DropdownMenuItem onSelect={() => setSourcesOpen(true)}>
            <SourcesIcon aria-hidden="true" />
            Sources
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => openShare({ kind: "unit", projectId: unit.projectId, id: unit.id, title: unit.title })}
          >
            <ShareIcon aria-hidden="true" />
            Share unit
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuGroup>
          {inLesson && dockState.kind === "writing" ? (
            <DropdownMenuItem onSelect={() => void pause()}>
              <HugeiconsIcon icon={PauseIcon} aria-hidden="true" />
              Pause writing
            </DropdownMenuItem>
          ) : null}
          {inLesson && chat && !voice.on && speech.listen ? (
            <DropdownMenuItem onSelect={() => speech.whenReady(voice.start)} disabled={!activeChatId || noMaterial}>
              <HugeiconsIcon icon={Mic01Icon} aria-hidden="true" />
              Voice lesson
            </DropdownMenuItem>
          ) : null}
          {inLesson && chat ? (
            <ReadRepliesToggle enabled={readReplies} onChange={setReadReplies} reader={replyReader} />
          ) : null}
        </DropdownMenuGroup>
        <DropdownMenuGroup>
          {features.contextUsage && chat?.contextUsage ? (
            <DropdownMenuItem onSelect={() => setContextOpen(true)} className="group">
              <HugeiconsIcon icon={DashboardSpeed01Icon} aria-hidden="true" />
              Session context
              <TeachContextMeter usage={chat.contextUsage} compacting={compacting} />
            </DropdownMenuItem>
          ) : null}
          {chat && messages.length ? (
            <>
              <DropdownMenuItem disabled={running} onSelect={() => setConfirmRestart(true)}>
                <RestartIcon aria-hidden="true" />
                Restart lesson
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setSummaryOpen(true)}>
                <CheckCircleIcon aria-hidden="true" />
                End session
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuGroup>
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
    <PanelShown shown={inLesson} step={0}>
    <PaneLayout
      hidden={!inLesson}
      className="h-[calc(100dvh-var(--window-strip))] min-h-0 overflow-hidden text-foreground md:h-svh"
      open={panelOpen}
      width={panel.width}
      header={
        <UnitHeader
          unit={context}
          tab="lesson"
          menu={inLesson ? menu : null}
          live={voice.on}
          find={finder.isOpen ? <FindBar find={finder} className="md:w-104" /> : undefined}
          progress={
            outline
              ? sectionSegments({ outline, sectionReplies, received: unit.teach?.received?.sectionIds })
              : []
          }
          reading={reading}
          onSegment={(key) => reveal(document.getElementById(`teach-section-${key}`))}
          ask={{
            open: panel.chatOpen,
            onClick: () => (panel.chatOpen ? panel.closeChat() : panel.openChat()),
          }}
        />
      }
      notice={
        lessonUpdate ? (
          <TeachUpdateNotice
            className="mx-auto w-full max-w-[760px] shrink-0 px-5 py-2.5 nav-sidebar:relative nav-sidebar:z-20 nav-sidebar:w-[calc(100%-2*var(--page-gap))] nav-sidebar:max-w-[720px] nav-sidebar:rounded-2xl nav-sidebar:floating"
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
        ) : null
      }
      pane={
        <LessonSidePanel
          panel={panel}
          projectId={unit.projectId}
          sideChatId={chat?.teachSideChatId ?? undefined}
          voice={
            voice.on
              ? { ask: voice.ask, onAsked: voice.onAsked, bar: voiceBarInChat ? voiceBar : null }
              : undefined
          }
        />
      }
    >
      <PageTransition className={cn(PAGE_COLUMN, "relative flex min-h-0 flex-1 overflow-x-clip")}>
        <main ref={mainRef} aria-label="Lesson" className="relative min-w-0 flex-1">
          {/* `absolute` also contains KaTeX's absolutely positioned accessible copies. */}
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className={cn(
              "wide-room absolute inset-0 overflow-y-auto transition-opacity duration-300 nav-sidebar:under-header",
              // While the learner talks, the lesson steps back so the caption is the focus.
              (voice.session.phase === "hearing" || voice.session.phase === "thinking") && "opacity-55"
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
                  <div data-find-skip="" className="mt-7 md:mt-9">
                    <TeachOutlineList
                      outline={outline}
                      sectionIndex={shownIndex}
                      taughtSectionIds={taughtSectionIds}
                      plan={plan}
                      unwritten={unwritten}
                      pending={pendingSections}
                      busy={running || updating || compacting}
                      sectionReplies={sectionReplies}
                      onOpenSection={openSection}
                      onJumpToSection={jumpToSection}
                      onTeachAgain={(messageId, style) => void teachAgain(messageId, style)}
                    />
                  </div>
                ) : null}
              </header>
              <div ref={lessonRef} className="mt-12 md:mt-18">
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
                    chatId={chat.id}
                    messages={messages}
                    outline={outline}
                    answered={answered}
                    onCitation={openCitation}
                    onQuizAnswer={answerQuiz}
                    onFollowUp={panel.askFollowUp}
                    compactions={chat.contextCompactions}
                    updates={lessonUpdates}
                    replyMarkers={replyMarkers}
                    arrivingId={askedId}
                    onArrive={onArrive}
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
                <UnitComplete unit={context} nextUnit={unit.nextUnit} justFinished={wasTeaching} />
              ) : null}
            </div>
          </div>
          {chat && inLesson ? (
            <TeachAskOverlay
              scrollRef={scrollRef}
              columnRef={columnRef}
              heldRange={panel.quote?.range}
              // A voice lesson's bar takes the place of the box to type in.
              typing={!voice.on}
              onAsk={panel.openChat}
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
            {(voice.on && !voiceBarInChat) || voice.session.error ? (
              // It takes the dock's place, at the width of the lesson.
              <div className="mx-auto w-full max-w-[760px] px-5 pt-2 pb-[max(1.125rem,env(safe-area-inset-bottom))]">
                <VoiceError session={voice.session} />
                {voice.on && !voiceBarInChat ? voiceBar : null}
              </div>
            ) : null}
            {/* Trying again on a model the account can't use only fails, so the offer takes the button's place. */}
            {voice.on || modelGone ? null : holding && !error && !updating && !compacting ? (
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
                onSend={(message) => {
                  if (!pressedTwice()) void send(message, undefined, false, lastMessage?.id)
                }}
                onResume={() =>
                  lastMessage?.role === "assistant"
                    ? void send("", lastMessage.id)
                    : undefined
                }
              />
            )}
          </div>
        </main>
      </PageTransition>
    </PaneLayout>
    </PanelShown>

      {opened.has("test") ? (
        <PanelShown shown={tab === "test"} step={1}>
          <div hidden={tab !== "test"}>
            <UnitTest unit={context} active={tab === "test"} header={(options) => tabHeader("test", options)} />
          </div>
        </PanelShown>
      ) : null}
      {opened.has("cards") ? (
        <PanelShown shown={tab === "cards"} step={2}>
          <div hidden={tab !== "cards"}>
            <UnitCards
              unit={context}
              complete={complete}
              active={tab === "cards"}
              header={(options) => tabHeader("cards", options)}
            />
          </div>
        </PanelShown>
      ) : null}
      {opened.has("listen") ? (
        <PanelShown shown={tab === "listen"} step={3}>
          <div hidden={tab !== "listen"}>
            <UnitListen unit={context} active={tab === "listen"} header={(options) => tabHeader("listen", options)} />
          </div>
        </PanelShown>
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
                panel.showSource({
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

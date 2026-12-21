"use client"

/**
 * Owns the Review screen: a weakness-weighted run of questions and recaps on
 * studied material, shown one card at a time in the same frame as a drill,
 * with its server-backed answer flow and a project filter.
 *
 * Each visit is a session with a target: the questions due today, at most
 * `REVIEW_SESSION_SIZE`, or a short round of ten when nothing is due. The
 * header counts progress and the current run of right answers. Once the
 * target is reached, the next Next shows the session summary in the page,
 * and Keep going carries on with the feed. Cards load in pages and the next
 * page is fetched as the learner nears the end of the loaded cards.
 *
 * Ask Blitz opens a chat about the card beside the feed. It closes when the
 * learner moves to another card, so it is never about a card they can't see.
 */

import Link from "next/link"
import { useQuery } from "convex/react"
import { useCallback, useEffect, useRef, useState } from "react"

import { FeedCardView } from "@/components/feed/feed-card"
import { SessionSummary } from "@/components/progress/session-summary"
import { TodayXpChip } from "@/components/progress/today-panel"
import { AskBlitzLayout, useAskBlitz } from "@/components/projects/ask-blitz-pane"
import { Button } from "@/components/ui/button"
import { ArrowLeftIcon } from "@/components/ui/icon"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { useMinuteClock } from "@/hooks/use-minute-clock"
import type {
  AnswerRequest,
  AnswerResponse,
  EventRequest,
  FeedCard,
  FeedResponse,
  RecallReveal,
} from "@/lib/learning/client-contracts"
import {
  feedCardKey,
  mergeFeedResponses,
  trimFeedCards,
} from "@/lib/learning/review-feed"
import { COMBO_START, comboBonus, XP } from "@/lib/progress"

const FEED_LIMIT = 20
const MAX_EMPTY_PAGE_HOPS = 3

/** Questions in a review round when nothing is due. */
const QUICK_ROUND_SIZE = 10

/** Sentinel value for the unfiltered project choice in the shadcn picker. */
const ALL_PROJECTS = "all"

/**
 * The selected project filter; an empty value means every project. Review
 * filters by project only; older links that also carry a topic open the
 * project's feed.
 */
type FeedFilter = {
  projectId: string
}

/** Returns a stable client event identifier in browser environments. */
function createClientEventId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** Reads a safe error message from a failed learning route response. */
async function readRouteError(response: Response, fallback: string) {
  try {
    const payload = (await response.json()) as { error?: unknown }
    return typeof payload.error === "string" ? payload.error : fallback
  } catch {
    return fallback
  }
}

/** Fetches one server-backed feed page for a filter and optional cursor. */
async function requestFeedPage(
  filter: FeedFilter,
  cursor: string | null | undefined,
  signal: AbortSignal
): Promise<FeedResponse> {
  const query = new URLSearchParams({ limit: String(FEED_LIMIT) })
  if (filter.projectId) query.set("projectId", filter.projectId)
  if (cursor) query.set("cursor", cursor)
  const response = await fetch(`/api/learning/feed?${query.toString()}`, {
    signal,
  })
  if (!response.ok) {
    throw new Error(
      await readRouteError(response, "Could not load the learning feed.")
    )
  }
  return (await response.json()) as FeedResponse
}

/** Renders the Review screen at `/review`. */
export function Feed({ initialFilter }: { initialFilter?: FeedFilter }) {
  const ask = useAskBlitz()
  /** The feed's scrolling column on a computer. */
  const pageRef = useRef<HTMLDivElement>(null)
  // Answer attempts, recall grades and answered cards are tracked per card
  // key, so a card that comes back in a later round is a new attempt, while
  // a retry of the same answer to the same card reuses its event ID. They are
  // cleared when the filter changes, because card keys start again from zero.
  const answerRequests = useRef(
    new Map<string, { cardKey: string; request: AnswerRequest }>()
  )
  const recallEvents = useRef(
    new Map<string, { cardKey: string; clientEventId: string; occurredAt: number }>()
  )
  const answeredCards = useRef(new Set<string>())
  // Feed position up to which cards were loaded when the last prefetch began.
  const prefetchedAtCount = useRef<number | null>(null)
  const [data, setData] = useState<FeedResponse | null>(null)
  const [filter, setFilter] = useState<FeedFilter>(
    initialFilter ?? { projectId: "" }
  )
  // `activeIndex` is the card's position in the whole feed session, not in
  // `data.cards`: older cards are dropped from the front, and `firstIndex` is
  // the position of `data.cards[0]`. Keeping positions absolute means a
  // Next pressed while a trim lands still moves exactly one card on.
  const [activeIndex, setActiveIndex] = useState(0)
  const [firstIndex, setFirstIndex] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState("")
  const [loadMoreError, setLoadMoreError] = useState("")
  const [reloadToken, setReloadToken] = useState(0)
  const requestGeneration = useRef(0)
  const feedRequest = useRef<AbortController | null>(null)

  // The session: when it began, its target, and how it is going.
  const [sessionStartedAt] = useState(() => Date.now())
  const [tzOffsetMinutes] = useState(() => new Date().getTimezoneOffset())
  const now = useMinuteClock()
  const today = useQuery(api.progress.today, { tzOffsetMinutes, now })
  const [target, setTarget] = useState<number | null>(null)
  if (target === null && today)
    setTarget(today.review.count || QUICK_ROUND_SIZE)
  const [sessionAnswered, setSessionAnswered] = useState(0)
  // The run carries over from answers just before this page opened.
  const [run, setRun] = useState<number | null>(null)
  if (run === null && today) setRun(today.run)
  const [xpPop, setXpPop] = useState<{ amount: number; key: number } | null>(null)
  // The summary waits for Next after the target is reached, so the last answer's feedback stays readable.
  const [summaryDue, setSummaryDue] = useState(false)
  const [summaryShown, setSummaryShown] = useState(false)
  const [showingSummary, setShowingSummary] = useState(false)

  /** Counts one scored answer toward the session, the run, and the XP pop. */
  const countAnswer = useCallback(
    (correct: boolean) => {
      const nextRun = correct ? (run ?? 0) + 1 : 0
      setRun(nextRun)
      setXpPop({
        amount: correct ? XP.correctAnswer + comboBonus(nextRun) : XP.incorrectAnswer,
        key: Date.now(),
      })
      const next = sessionAnswered + 1
      setSessionAnswered(next)
      if (target !== null && next >= target && !summaryShown) {
        setSummaryShown(true)
        setSummaryDue(true)
      }
    },
    [run, sessionAnswered, target, summaryShown]
  )

  /** Opens a chat about a card beside the feed, keyed by item so a card that comes back finds it again. */
  function askAboutCard(card: FeedCard, prompt: string, trigger: HTMLElement): void {
    ask.ask(
      {
        key: card.id,
        card: {
          id: card.id as Id<"learningItems">,
          projectId: card.projectId as Id<"projects">,
          title: card.title,
          sourceLabel: card.sourceLabel,
          prompt,
        },
      },
      trigger
    )
  }

  /** Returns to the top of the feed, which scrolls in its own column on a computer and with the page elsewhere. */
  function scrollToTop(): void {
    pageRef.current?.scrollTo({ top: 0, behavior: "auto" })
    window.scrollTo({ top: 0, behavior: "auto" })
  }

  /** Loads the first bounded set of pages, skipping empty eligible pages. */
  useEffect(() => {
    const controller = new AbortController()
    const generation = requestGeneration.current + 1
    requestGeneration.current = generation
    feedRequest.current?.abort()
    feedRequest.current = controller

    async function loadInitialPages() {
      let nextData: FeedResponse | null = null
      let cursor: string | null | undefined
      for (let pageIndex = 0; pageIndex < MAX_EMPTY_PAGE_HOPS; pageIndex += 1) {
        const page = await requestFeedPage(filter, cursor, controller.signal)
        if (requestGeneration.current !== generation) return
        nextData = mergeFeedResponses(nextData, page)
        cursor = page.continueCursor ?? null
        if (page.cards.length > 0 || !cursor) break
      }
      if (requestGeneration.current !== generation || !nextData) return
      setData(nextData)
      setFirstIndex(0)
      setActiveIndex(0)
    }

    void loadInitialPages()
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === "AbortError")
          return
        if (requestGeneration.current !== generation) return
        setError(
          reason instanceof Error
            ? reason.message
            : "Could not load the learning feed."
        )
      })
      .finally(() => {
        if (
          !controller.signal.aborted &&
          requestGeneration.current === generation
        )
          setLoading(false)
      })
    return () => {
      controller.abort()
      if (feedRequest.current === controller) feedRequest.current = null
    }
  }, [filter, reloadToken])

  const cardCount = data?.cards.length ?? 0
  /** Feed position just past the last loaded card. */
  const loadedEnd = firstIndex + cardCount

  /** Sends one answer request for server scoring and post-answer feedback. */
  const answerCard = useCallback(
    async (
      card: FeedCard,
      answer: AnswerRequest["answer"],
      confidence?: "guess"
    ): Promise<AnswerResponse> => {
      const cardKey = feedCardKey(card)
      const key = JSON.stringify([cardKey, answer, confidence ?? null])
      const request: AnswerRequest = answerRequests.current.get(key)?.request ?? {
        projectId: card.projectId,
        itemId: card.id,
        clientEventId: createClientEventId(),
        occurredAt: Date.now(),
        answer,
        ...(confidence ? { confidence } : {}),
      }
      // A lost response retries the same attempt instead of counting it twice.
      answerRequests.current.set(key, { cardKey, request })
      const response = await fetch("/api/learning/answer", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
      })
      if (!response.ok) {
        throw new Error(
          await readRouteError(response, "Could not check that answer.")
        )
      }
      const result = (await response.json()) as AnswerResponse
      if (result.status !== "invalid" && !answeredCards.current.has(cardKey)) {
        answeredCards.current.add(cardKey)
        countAnswer(result.isCorrect)
      }
      return result
    },
    [countAnswer]
  )

  /** Fetches the answer to a question the learner is recalling from memory. */
  const revealCard = useCallback(async (card: FeedCard): Promise<RecallReveal> => {
    const response = await fetch("/api/learning/recall", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "reveal", projectId: card.projectId, itemId: card.id }),
    })
    if (!response.ok)
      throw new Error(await readRouteError(response, "Could not show the answer."))
    return (await response.json()) as RecallReveal
  }, [])

  /** Records whether the learner knew a recalled answer. */
  const recallCard = useCallback(
    async (card: FeedCard, knewIt: boolean): Promise<void> => {
      const cardKey = feedCardKey(card)
      const outcome = knewIt ? "correct" : "incorrect"
      const key = JSON.stringify([cardKey, outcome])
      // A lost response retries the same grade instead of saving it twice.
      const event = recallEvents.current.get(key) ?? {
        cardKey,
        clientEventId: createClientEventId(),
        occurredAt: Date.now(),
      }
      recallEvents.current.set(key, event)
      const response = await fetch("/api/learning/recall", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "grade",
          projectId: card.projectId,
          itemId: card.id,
          clientEventId: event.clientEventId,
          occurredAt: event.occurredAt,
          outcome,
        }),
      })
      if (!response.ok)
        throw new Error(await readRouteError(response, "Could not save that."))
      if (!answeredCards.current.has(cardKey)) {
        answeredCards.current.add(cardKey)
        countAnswer(knewIt)
      }
    },
    [countAnswer]
  )

  /** Records a passive skip while leaving the card answer state untouched. */
  const recordSkip = useCallback(async (card: FeedCard) => {
    const request: EventRequest = {
      projectId: card.projectId,
      itemId: card.id,
      clientEventId: createClientEventId(),
      occurredAt: Date.now(),
      eventType: "skip",
    }
    try {
      await fetch("/api/learning/event", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request),
        keepalive: true,
      })
    } catch {
      // A skipped card remains skipped locally even when the event cannot sync.
    }
  }, [])

  /**
   * Appends bounded continuation pages and ignores responses from old filters.
   * Once more than `MAX_RETAINED_CARDS` are loaded, cards the learner has
   * moved past are dropped and `firstIndex` moves on to match.
   * @returns How many cards were added.
   */
  const loadMore = useCallback(async (): Promise<number> => {
    const currentData = data
    const currentFirst = firstIndex
    const cursor = currentData?.continueCursor ?? null
    if (!currentData || !cursor || loadingMore) return 0

    const controller = new AbortController()
    const generation = requestGeneration.current
    feedRequest.current?.abort()
    feedRequest.current = controller
    setLoadingMore(true)
    setLoadMoreError("")
    try {
      let nextData = currentData
      let nextCursor: string | null = cursor
      let addedCards = 0
      for (let pageIndex = 0; pageIndex < MAX_EMPTY_PAGE_HOPS; pageIndex += 1) {
        const page = await requestFeedPage(
          filter,
          nextCursor,
          controller.signal
        )
        if (requestGeneration.current !== generation) return 0
        const merged = mergeFeedResponses(nextData, page)
        addedCards += merged.cards.length - nextData.cards.length
        nextData = merged
        nextCursor = page.continueCursor ?? null
        if (addedCards > 0 || !nextCursor) break
      }
      if (requestGeneration.current !== generation) return 0
      // `activeIndex` may be behind if the learner moved on during the load,
      // which only drops fewer cards. Cards and `firstIndex` change together,
      // so absolute positions held elsewhere stay valid.
      const trimmed = trimFeedCards(nextData.cards, activeIndex - currentFirst)
      if (trimmed.dropped) {
        const kept = new Set(trimmed.cards.map(feedCardKey))
        for (const key of answeredCards.current)
          if (!kept.has(key)) answeredCards.current.delete(key)
        for (const store of [answerRequests.current, recallEvents.current])
          for (const [key, entry] of store)
            if (!kept.has(entry.cardKey)) store.delete(key)
      }
      setData({ ...nextData, cards: trimmed.cards })
      setFirstIndex(currentFirst + trimmed.dropped)
      return addedCards
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError")
        return 0
      if (requestGeneration.current === generation) {
        setLoadMoreError(
          reason instanceof Error
            ? reason.message
            : "Could not load more cards."
        )
      }
      return 0
    } finally {
      // A request replaced by a newer one leaves the loading state to it.
      if (feedRequest.current === controller) {
        feedRequest.current = null
        if (requestGeneration.current === generation) setLoadingMore(false)
      }
    }
  }, [activeIndex, data, filter, firstIndex, loadingMore])

  /** Prefetches once near each loaded boundary without endlessly scanning empty pages. */
  useEffect(() => {
    if (
      loading ||
      loadingMore ||
      loadMoreError ||
      !data?.continueCursor ||
      cardCount === 0 ||
      activeIndex < loadedEnd - 3 ||
      prefetchedAtCount.current === loadedEnd
    )
      return
    // A feed position, so dropping old cards never repeats a value.
    prefetchedAtCount.current = loadedEnd
    void loadMore()
  }, [
    activeIndex,
    cardCount,
    data?.continueCursor,
    loadMore,
    loadedEnd,
    loading,
    loadingMore,
    loadMoreError,
  ])

  /**
   * Shows the card at feed position `index`, loading the next page first
   * when it is past the loaded cards. Past the last card of the last page,
   * the index rests on `loadedEnd`, which shows the caught-up state.
   */
  function showCard(index: number) {
    scrollToTop()
    if (index < loadedEnd) {
      setActiveIndex(index)
      return
    }
    setActiveIndex(loadedEnd)
    if (data?.continueCursor)
      void loadMore().then((added) => {
        if (added) setActiveIndex(index)
      })
  }

  /**
   * Moves past a card: records a skip when it wasn't answered, shows the
   * session summary when the target was just reached, and otherwise shows the
   * next card. The Ask Blitz pane closes with the card it is about.
   */
  function nextCard(card: FeedCard) {
    ask.dismiss()
    if (!answeredCards.current.has(feedCardKey(card))) void recordSkip(card)
    if (summaryDue) {
      setSummaryDue(false)
      setShowingSummary(true)
      scrollToTop()
      return
    }
    showCard(activeIndex + 1)
  }

  /**
   * Forgets per-card answer state before a new feed session, whose card keys
   * start again from zero and would otherwise match earlier cards.
   */
  function forgetCards() {
    prefetchedAtCount.current = null
    answerRequests.current.clear()
    recallEvents.current.clear()
    answeredCards.current.clear()
  }

  /** Applies a filter and returns to the beginning of the feed. */
  function changeFilter(next: FeedFilter) {
    ask.dismiss()
    forgetCards()
    requestGeneration.current += 1
    feedRequest.current?.abort()
    setData(null)
    setLoading(true)
    setLoadingMore(false)
    setError("")
    setLoadMoreError("")
    setShowingSummary(false)
    setFilter(next)
  }

  /** Reloads the feed after a failed first request. */
  function retry() {
    forgetCards()
    requestGeneration.current += 1
    feedRequest.current?.abort()
    setData(null)
    setLoading(true)
    setLoadingMore(false)
    setError("")
    setLoadMoreError("")
    setReloadToken((value) => value + 1)
  }

  const card = data?.cards[activeIndex - firstIndex]
  const projectTitles = new Map((data?.projects ?? []).map((project) => [project.id, project.title]))
  const answeredShown = target !== null ? Math.min(sessionAnswered, target) : 0

  const page = (
    <main className="mx-auto flex min-h-[calc(100svh-84px)] w-full max-w-2xl flex-col px-4 py-6 text-foreground sm:px-6 sm:py-10 md:min-h-svh">
      {/* Review is opened from the Library's Today panel, so back returns there. */}
      <Button asChild variant="ghost" size="sm" className="mb-3 -ml-2 min-h-9 self-start">
        <Link href="/">
          <ArrowLeftIcon aria-hidden="true" /> Projects
        </Link>
      </Button>
      <header className="flex items-center justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold tracking-tight">Review</h1>
        <div className="relative">
          <TodayXpChip />
          {xpPop ? (
            <span
              key={xpPop.key}
              aria-hidden="true"
              className="xp-pop absolute top-full right-3 mt-1 text-sm font-semibold text-brand tabular-nums"
            >
              +{xpPop.amount}
            </span>
          ) : null}
        </div>
      </header>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select
            value={filter.projectId || ALL_PROJECTS}
            onValueChange={(value) =>
              changeFilter({ projectId: value === ALL_PROJECTS ? "" : value })
            }
          >
            <SelectTrigger aria-label="Project" className="h-9 w-auto max-w-64 min-w-36 rounded-full px-3.5 text-sm">
              <SelectValue placeholder="All projects" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_PROJECTS}>All projects</SelectItem>
              {filter.projectId && !projectTitles.has(filter.projectId) ? (
                <SelectItem value={filter.projectId}>This project</SelectItem>
              ) : null}
              {(data?.projects ?? []).map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {target !== null ? (
          <p className="flex items-center gap-3 text-sm text-muted-foreground tabular-nums">
            {run !== null && run >= COMBO_START ? (
              <span key={run} className="combo-chip font-medium text-brand">
                {run} in a row
                <span className="hidden sm:inline"> · +{comboBonus(run)} XP</span>
              </span>
            ) : null}
            <span>
              {answeredShown} of {target}
              <span className="sr-only"> answered this session</span>
            </span>
          </p>
        ) : null}
      </div>
      {target !== null ? (
        <Progress
          value={(answeredShown / target) * 100}
          aria-label={`${answeredShown} of ${target} answered this session`}
          className="mt-3 h-1"
        />
      ) : null}

      <div className="mt-8 flex-1">
        {loading ? (
          <FeedLoadingState />
        ) : error ? (
          <FeedMessage title="Review didn't load" detail={error}>
            <Button type="button" onClick={retry} className="mt-5 min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85">
              Try again
            </Button>
          </FeedMessage>
        ) : showingSummary ? (
          <SessionSummary
            since={sessionStartedAt}
            eyebrow="Review done"
            actions={
              <>
                <Button
                  type="button"
                  onClick={() => {
                    setShowingSummary(false)
                    showCard(activeIndex + 1)
                  }}
                  className="min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85"
                >
                  Keep going
                </Button>
                <Button asChild variant="outline" className="min-h-11 rounded-full px-5">
                  <Link href="/">Back to Library</Link>
                </Button>
              </>
            }
          />
        ) : card ? (
          <FeedCardView
            key={card.key ?? card.id}
            card={card}
            context={[projectTitles.get(card.projectId), card.sourceLabel].filter(Boolean).join(" · ")}
            onAsk={askAboutCard}
            onProgress={() => ask.redraft(card.id)}
            onNext={nextCard}
            onAnswer={answerCard}
            onReveal={revealCard}
            onRecall={recallCard}
          />
        ) : loadingMore ? (
          <FeedLoadingState />
        ) : loadMoreError ? (
          <FeedMessage title="More cards didn't load" detail={loadMoreError}>
            <Button
              type="button"
              onClick={() => showCard(activeIndex)}
              className="mt-5 min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85"
            >
              Try again
            </Button>
          </FeedMessage>
        ) : cardCount ? (
          <FeedMessage title="You're caught up" detail="Nothing else is due. New cards appear as you learn more.">
            <Button asChild variant="outline" className="mt-5 min-h-11 rounded-full px-5">
              <Link href="/">Back to Library</Link>
            </Button>
          </FeedMessage>
        ) : (
          <FeedMessage
            title="Nothing to review yet"
            detail="Start a unit in one of your projects and its questions and recaps show up here."
          >
            <Button asChild className="mt-5 min-h-11 rounded-full bg-brand px-6 text-brand-foreground hover:bg-brand/85">
              <Link href="/">Open your projects</Link>
            </Button>
          </FeedMessage>
        )}
      </div>
    </main>
  )

  return (
    <AskBlitzLayout ask={ask} pageRef={pageRef}>
      {page}
    </AskBlitzLayout>
  )
}

/** Displays a card-shaped loading state while cards load. */
function FeedLoadingState() {
  return (
    <div className="space-y-3" role="status" aria-label="Loading cards">
      <Skeleton className="h-3 w-48" />
      <Skeleton className="h-56 w-full rounded-xl" />
    </div>
  )
}

/** A short message in place of a card, with its next action below it. */
function FeedMessage({
  title,
  detail,
  children,
}: {
  title: string
  detail: string
  children?: React.ReactNode
}) {
  return (
    <section>
      <h2 className="font-heading text-xl font-semibold">{title}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{detail}</p>
      {children}
    </section>
  )
}

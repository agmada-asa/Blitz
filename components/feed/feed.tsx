"use client"

/**
 * Owns the Review screen: a weakness-weighted run of questions and recaps on
 * studied material, shown one at a time on the same question screen as a
 * drill, with its server-backed answer flow and a project filter.
 *
 * Each visit is a round with a target: the questions due today, at most
 * `REVIEW_SESSION_SIZE`, or a short round of ten when nothing is due. The
 * header's line fills a segment per answer. Once the target is reached, Next
 * shows the results, and Review more starts another round further into the
 * feed. Cards load in pages and the next page is fetched as the learner nears
 * the end of the loaded cards.
 *
 * Ask Blitz opens a chat about the card beside the feed. It closes when the
 * learner moves to another card, so it is never about a card they can't see.
 */

import Link from "next/link"
import { useQuery } from "convex/react"
import { useCallback, useEffect, useRef, useState } from "react"

import { FeedCardView } from "@/components/feed/feed-card"
import { AskBlitzButton, PageHeader } from "@/components/page-header"
import type { BarSegment } from "@/components/progress/progress-path"
import { RunNote } from "@/components/progress/run-note"
import { AskBlitzLayout, useAskBlitz, type AskSubject } from "@/components/projects/ask-blitz-pane"
import { StudyResults } from "@/components/study/study-results"
import { StudyButton, StudyLoading, StudyMessage } from "@/components/study/study-screen"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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
import { questionFromCard, type StudyQuestion } from "@/lib/study-question"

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

/** One round of Review, which ends with its results. */
type ReviewRound = {
  /** When it began; the results count XP from here. */
  startedAt: number
  /** `cardKey` says which card was answered, as a question can come back. */
  answers: Array<{ cardKey: string; question: StudyQuestion; correct: boolean }>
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
  const { redraft } = ask
  /** The message Ask Blitz would start with about the card on screen. */
  const draft = useRef("")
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

  // The round: when it began, its target, and how it is going.
  const [round, setRound] = useState<ReviewRound>(() => ({ startedAt: Date.now(), answers: [] }))
  const [tzOffsetMinutes] = useState(() => new Date().getTimezoneOffset())
  const now = useMinuteClock()
  const today = useQuery(api.progress.today, { tzOffsetMinutes, now })
  const [target, setTarget] = useState<number | null>(null)
  if (target === null && today)
    setTarget(today.review.count || QUICK_ROUND_SIZE)
  // The run carries over from answers just before this page opened.
  const [run, setRun] = useState<number | null>(null)
  if (run === null && today) setRun(today.run)
  const [showingResults, setShowingResults] = useState(false)

  /** Counts one scored answer toward the round and the run. */
  const countAnswer = useCallback((card: FeedCard, correct: boolean) => {
    setRun((value) => (correct ? (value ?? 0) + 1 : 0))
    if (card.type === "explain") return
    const answer = { cardKey: feedCardKey(card), question: questionFromCard(card), correct }
    setRound((current) => ({ ...current, answers: [...current.answers, answer] }))
  }, [])

  /** Keeps the message for the card on screen, updating a pane that is open on it. */
  const cardId = data?.cards[activeIndex - firstIndex]?.id
  const noteDraft = useCallback(
    (prompt: string): void => {
      draft.current = prompt
      if (cardId) redraft(cardId, prompt)
    },
    [cardId, redraft]
  )

  /** Starts counting afresh, after the results or a change of project. */
  function startRound(): void {
    setRound({ startedAt: Date.now(), answers: [] })
    setShowingResults(false)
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
      const generation = requestGeneration.current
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
      // An answer from before the project was changed belongs to the last round.
      if (requestGeneration.current !== generation) return result
      if (result.status !== "invalid" && !answeredCards.current.has(cardKey)) {
        answeredCards.current.add(cardKey)
        countAnswer(card, result.isCorrect)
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

  /** Records how the learner marked an answer they gave from memory. */
  const recallCard = useCallback(
    async (card: FeedCard, correct: boolean): Promise<void> => {
      const generation = requestGeneration.current
      const cardKey = feedCardKey(card)
      const outcome = correct ? "correct" : "incorrect"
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
      if (requestGeneration.current !== generation) return
      if (!answeredCards.current.has(cardKey)) {
        answeredCards.current.add(cardKey)
        countAnswer(card, correct)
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
   * results when the round has reached its target, and otherwise shows the
   * next card. The Ask Blitz pane closes with the card it is about.
   */
  function nextCard(card: FeedCard) {
    ask.dismiss()
    if (!answeredCards.current.has(feedCardKey(card))) void recordSkip(card)
    if (target !== null && round.answers.length >= target) {
      setShowingResults(true)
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
    startRound()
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
  const answered = round.answers.length
  /** The card's number in the round, which stays the same once it is answered. */
  const cardNumber = card && round.answers.at(-1)?.cardKey === feedCardKey(card) ? answered : answered + 1
  /** The card on screen, for the header's Ask Blitz button; none on the results. */
  const subject = showingResults || loading || error ? undefined : card
  const segments: BarSegment[] = Array.from({ length: target ?? 0 }, (_, index) => {
    const answer = round.answers[index]
    return {
      key: String(index),
      fill: answer ? 1 : 0,
      ...(answer && !answer.correct ? { tone: "bg-warning" } : {}),
    }
  })

  /** Describes the card on screen to Ask Blitz, keyed by item so one that comes back finds its chat. */
  function cardSubject(about: FeedCard): AskSubject {
    return {
      key: about.id,
      card: {
        id: about.id as Id<"learningItems">,
        projectId: about.projectId as Id<"projects">,
        title: about.title,
        sourceLabel: about.sourceLabel,
        prompt: draft.current,
      },
    }
  }

  return (
    <AskBlitzLayout
      ask={ask}
      fill
      header={
        <PageHeader
          back={{ href: "/", label: "Library" }}
          title="Review"
          meta={subject ? <RunNote run={run ?? 0} /> : null}
          center={
            <Select
              value={filter.projectId || ALL_PROJECTS}
              onValueChange={(value) => changeFilter({ projectId: value === ALL_PROJECTS ? "" : value })}
            >
              <SelectTrigger
                aria-label="Project"
                className="h-10.5 w-full rounded-full border-transparent bg-muted px-4.5 text-[15px] md:h-10 md:w-64 dark:bg-muted"
              >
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
          }
          actions={
            subject ? (
              <AskBlitzButton
                open={Boolean(ask.open)}
                onClick={(trigger) => ask.toggle(cardSubject(subject), trigger)}
              />
            ) : null
          }
          progress={segments}
        />
      }
    >
      {loading ? (
        <StudyLoading label="Loading questions" />
      ) : error ? (
        <StudyMessage alert title="Review didn't load" detail={error}>
          <Button variant="brand" size="pill" onClick={retry}>
            Try again
          </Button>
        </StudyMessage>
      ) : showingResults ? (
        <StudyResults
          correct={round.answers.filter(({ correct }) => correct).length}
          total={answered}
          incorrect={round.answers.filter(({ correct }) => !correct).map(({ question }) => question)}
          since={round.startedAt}
          projectId={filter.projectId || undefined}
          actions={
            <>
              <StudyButton
                variant="secondary"
                onClick={() => {
                  startRound()
                  setTarget(QUICK_ROUND_SIZE)
                  showCard(activeIndex + 1)
                }}
              >
                Review more
              </StudyButton>
              <StudyButton asChild variant="brand">
                <Link href="/">Done</Link>
              </StudyButton>
            </>
          }
        />
      ) : card ? (
        <FeedCardView
          key={feedCardKey(card)}
          card={card}
          // A recap isn't a question, so it takes no number.
          position={
            target === null || card.type === "explain"
              ? undefined
              : `${Math.min(cardNumber, target)} of ${target}`
          }
          // The project is what tells mixed questions apart; inside one, the unit does.
          source={(filter.projectId ? undefined : projectTitles.get(card.projectId)) ?? card.sourceLabel}
          onAsk={(trigger) => ask.ask(cardSubject(card), trigger)}
          onDraft={noteDraft}
          onNext={nextCard}
          onAnswer={answerCard}
          onReveal={revealCard}
          onRecall={recallCard}
        />
      ) : loadingMore ? (
        <StudyLoading label="Loading questions" />
      ) : loadMoreError ? (
        <StudyMessage alert title="More questions didn't load" detail={loadMoreError}>
          <Button variant="brand" size="pill" onClick={() => showCard(activeIndex)}>
            Try again
          </Button>
        </StudyMessage>
      ) : cardCount ? (
        <StudyMessage title="Nothing left to review" detail="New questions appear here as you learn more.">
          <Button asChild variant="brand" size="pill">
            <Link href="/">Back to Library</Link>
          </Button>
        </StudyMessage>
      ) : (
        <StudyMessage
          title="Nothing to review yet"
          detail="Start a unit in one of your projects and its questions show up here."
        >
          <Button asChild variant="brand" size="pill">
            <Link href="/">Back to Library</Link>
          </Button>
        </StudyMessage>
      )}
    </AskBlitzLayout>
  )
}

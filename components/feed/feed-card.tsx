"use client"

/**
 * Renders one server-backed Review card on the shared question screen: a
 * question, or a short recap of an idea with nothing to answer. About half the
 * single-choice questions are asked from memory first, before their options
 * are shown (see `lib/learning/recall.ts`).
 */

import { useEffect, useRef } from "react"

import { BlitzLogo } from "@/components/blitz-logo"
import { QuestionStep } from "@/components/study/question-step"
import { QuestionHeading } from "@/components/study/question-view"
import { lessonHref } from "@/components/study/study-results"
import { StudyButton, StudyScreen } from "@/components/study/study-screen"
import { plainMarkdownRenderer } from "@/components/ui/markdown"
import { useQuizShortcuts } from "@/hooks/use-quiz-shortcuts"
import { recapPrompt } from "@/lib/ask-blitz"
import type {
  AnswerResponse,
  ExplainFeedCard,
  FeedCard,
  LearningAnswer,
  RecallReveal,
} from "@/lib/learning/client-contracts"
import { startsAsRecall } from "@/lib/learning/recall"
import { answerValue, checkedAnswer, questionFromCard } from "@/lib/study-question"

/** What the Review screen gives every card. */
type CardFrame = {
  /** Such as "1 of 5"; left out until the round's length is known. */
  position?: string
  /** Where the card comes from, such as "SWE, Week 7 slides". */
  source: string
  /** Opens a chat about the card, from the button that was pressed. */
  onAsk: (trigger: HTMLElement) => void
  /** Told what Ask Blitz should start with. */
  onDraft: (prompt: string) => void
}

/** Props required to render one card in the Review feed. */
type FeedCardProps = CardFrame & {
  card: FeedCard
  /** Moves on, whether or not the card was answered. */
  onNext: (card: FeedCard) => void
  onAnswer: (card: FeedCard, answer: LearningAnswer, confidence?: "guess") => Promise<AnswerResponse>
  /** Reveals a question's answer without recording anything. */
  onReveal: (card: FeedCard) => Promise<RecallReveal>
  /** Records the learner's own mark on an answer given from memory. */
  onRecall: (card: FeedCard, correct: boolean) => Promise<void>
}

/** Renders a server-backed recap or question card. */
export function FeedCardView({ card, onNext, onAnswer, onReveal, onRecall, ...frame }: FeedCardProps) {
  if (card.type === "explain") return <RecapCard card={card} onNext={() => onNext(card)} {...frame} />
  const question = questionFromCard(card)
  return (
    <QuestionStep
      {...frame}
      question={question}
      check={async (answer, confidence) => {
        const result = await onAnswer(card, answerValue(card.type, answer), confidence)
        if (result.status === "invalid") throw new Error("That answer could not be checked. Try again.")
        return checkedAnswer(question, result)
      }}
      onNext={() => onNext(card)}
      onSkip={() => onNext(card)}
      lessonHref={lessonHref(question)}
      fromMemory={
        startsAsRecall(card)
          ? { onReveal: () => onReveal(card), onMark: (correct) => onRecall(card, correct) }
          : undefined
      }
    />
  )
}

/** Renders a recap: its idea as the heading, the explanation, and Next. */
function RecapCard({
  card,
  position,
  source,
  onAsk,
  onDraft,
  onNext,
}: CardFrame & { card: ExplainFeedCard; onNext: () => void }) {
  const scopeRef = useRef<HTMLDivElement>(null)
  useQuizShortcuts(scopeRef, { answerable: false, lettered: false, onAdvance: onNext })
  const prompt = recapPrompt(card.title)
  useEffect(() => onDraft(prompt), [onDraft, prompt])
  return (
    <StudyScreen
      label={card.title}
      scopeRef={scopeRef}
      actions={
        <>
          <StudyButton variant="secondary" onClick={(event) => onAsk(event.currentTarget)}>
            <BlitzLogo mono size={18} className="size-4.5 text-brand" />
            Ask Blitz
          </StudyButton>
          <StudyButton variant="brand" onClick={onNext}>
            Next
          </StudyButton>
        </>
      }
    >
      <QuestionHeading position={position} source={source} text={card.title} />
      <div className="mt-5 text-[17px] md:mt-6.5 md:text-lg">{plainMarkdownRenderer(card.body)}</div>
    </StudyScreen>
  )
}

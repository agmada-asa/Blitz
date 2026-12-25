"use client"

/** Grades the quizzes in a chat's replies and saves them to a unit's question bank. */

import { useQuery } from "convex/react"
import { useSyncExternalStore } from "react"

import type { SavedChatMessage } from "@/components/chat/chat-context"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import {
  getCachedQuizAnswers,
  getServerQuizAnswers,
  saveQuizAnswer,
  subscribeToQuizAnswers,
} from "@/lib/client/chat-quiz-answers"
import { gradeQuizAnswer, type QuizBlock } from "@/lib/interactive-blocks"

/** A chat's quizzes, one reply at a time. */
export type ChatQuizzes = ReturnType<typeof useChatQuizzes>

/**
 * Follows a chat's quizzes: the answers kept in this browser, the units a quiz
 * can be saved to, and the ones already saved.
 */
export function useChatQuizzes(chatId: Id<"workspaceChats"> | undefined) {
  // Chat quizzes are graded here and cached in this browser so a reload keeps them answered.
  const answers = useSyncExternalStore(
    subscribeToQuizAnswers,
    getCachedQuizAnswers,
    getServerQuizAnswers
  )
  const targets = useQuery(
    api.practice.chatQuizTargets,
    chatId ? { chatId } : "skip"
  )

  /**
   * Saves quizzes from one reply to a unit's question bank through the
   * server route, which re-reads them from the saved reply.
   * @throws When the route refuses or the request fails, so the quiz shows a retryable error.
   */
  const save = async (
    messageId: string,
    quizIds: string[],
    unitId: string
  ): Promise<void> => {
    const response = await fetch("/api/practice/save-quiz", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chatId, messageId, unitId, quizIds }),
    })
    if (!response.ok) throw new Error("The question could not be saved")
  }

  return {
    save,

    /** The answers given to one reply's quizzes, so they reload in their answered state. */
    answersFor: (messageId: string) => answers[messageId],

    /**
     * Grades a chat quiz answer locally and caches it for the reply.
     * @returns Whether the answer was correct.
     */
    answer: async (
      messageId: string,
      block: QuizBlock,
      selectedOptionIds: string[]
    ) => {
      const correct = gradeQuizAnswer(block, selectedOptionIds)
      saveQuizAnswer(messageId, block.id, { selectedOptionIds, correct })
      return { correct }
    },

    /**
     * Describes where one reply's quizzes can be saved and which already are, or
     * nothing when the chat has no module or the reply is not finished. Plain data,
     * so the message can tell when it changes; `save` does the saving.
     */
    savingFor: (message: SavedChatMessage) =>
      targets && message.status === "completed" && message.content.includes("```quiz")
        ? {
            projectId: String(targets.projectId),
            units: targets.units.map((unit) => ({ id: String(unit.id), title: unit.title })),
            defaultUnitId: String(targets.defaultUnitId),
            saved: Object.fromEntries(
              Object.entries(targets.saved[message.id] ?? {}).map(([quizId, entry]) => [
                quizId,
                { unitId: String(entry.unitId), unitTitle: entry.unitTitle },
              ])
            ),
          }
        : undefined,
  }
}

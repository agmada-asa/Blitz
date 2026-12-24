"use client"

/**
 * Holds what the reply on screen has streamed that its saved message doesn't
 * show yet: tool activity, and requests waiting for the learner's answer.
 */

import { useState } from "react"

import type { SavedChat } from "@/components/chat/chat-context"
import type { Id } from "@/convex/_generated/dataModel"
import type { AgentRequest, AgentRequestSubmission } from "@/lib/agent-request"
import {
  agentRequestFromValue,
  type ChatEvent,
} from "@/lib/client/workspace-chat-events"
import type { ProviderActivityEvent } from "@/lib/provider-activity"
import { messageForError } from "@/lib/utils"

/** Most tool activity kept for the reply being written. */
const MAX_LIVE_EVENTS = 64

/** A request from the agent, and the reply it was made in. */
type RequestEntry = { request: AgentRequest; messageId: string }

/** Live progress of the reply on screen. */
export type LiveReply = ReturnType<typeof useLiveReply>

/** Finds a request saved on a running reply, for a page that wasn't streaming it. */
function savedRequest(chat: SavedChat | null | undefined): RequestEntry | undefined {
  if (chat?.status !== "running") return undefined
  for (const message of [...chat.messages].reverse()) {
    if (message.role !== "assistant" || message.status !== "running") continue
    const request = agentRequestFromValue(message.agentApproval)
    if (request?.status === "pending") return { request, messageId: message.id }
  }
  return undefined
}

/**
 * Keeps the live progress of the chat on screen and answers its agent's requests.
 *
 * @param options.onError - Shows a request that couldn't be answered, and clears the last error with "".
 */
export function useLiveReply({
  chatId,
  chat,
  onError,
}: {
  chatId: Id<"workspaceChats"> | undefined
  chat: SavedChat | null | undefined
  onError: (message: string) => void
}) {
  const [requests, setRequests] = useState<Record<string, RequestEntry>>({})
  const [events, setEvents] = useState<ProviderActivityEvent[]>([])
  const [answering, setAnswering] = useState<string>()
  const pending = chatId
    ? (Object.values(requests).at(-1) ?? savedRequest(chat))
    : undefined

  /** Removes a request once it is answered. */
  const settle = (requestId: string): void =>
    setRequests((current) => {
      const next = { ...current }
      delete next[requestId]
      return next
    })

  /** Sends the learner's answer to the waiting agent. */
  const answer = async (
    { request, messageId }: RequestEntry,
    submission: AgentRequestSubmission
  ): Promise<void> => {
    if (!chatId) return
    setAnswering(request.id)
    onError("")
    try {
      const response = await fetch("/api/chat/approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          messageId,
          approvalId: request.id,
          decision: submission.decision,
          ...(submission.response !== undefined
            ? { response: submission.response }
            : {}),
        }),
      })
      const payload = (await response.json().catch(() => null)) as {
        error?: string
      } | null
      if (!response.ok)
        throw new Error(payload?.error || "Agent request could not be resolved.")
      settle(request.id)
    } catch (cause) {
      onError(messageForError(cause, "Agent request could not be resolved."))
    } finally {
      setAnswering(undefined)
    }
  }

  return {
    /** Tool activity of the reply being written, newest last. */
    events,
    /** The request waiting for the learner, and how to answer it. */
    request: pending && {
      request: pending.request,
      busy: answering === pending.request.id,
      onSubmit: (submission: AgentRequestSubmission): void =>
        void answer(pending, submission),
    },
    /** Applies one streamed event of the reply on screen. */
    receive: (event: ChatEvent): void => {
      if (event.type === "activity")
        setEvents((current) =>
          current.some((item) => item.id === event.event.id)
            ? current.map((item) =>
                item.id === event.event.id ? event.event : item
              )
            : [...current, event.event].slice(-MAX_LIVE_EVENTS)
        )
      if (event.type === "agent-request")
        setRequests((current) => ({
          ...current,
          [event.request.id]: {
            request: event.request,
            messageId: event.messageId,
          },
        }))
      if (event.type === "agent-request-resolved") settle(event.requestId)
    },
    /** Forgets the last reply's activity as a new one starts. */
    clearEvents: (): void => setEvents([]),
    /** Forgets everything, as another chat opens. */
    clear: (): void => {
      setRequests({})
      setEvents([])
    },
  }
}

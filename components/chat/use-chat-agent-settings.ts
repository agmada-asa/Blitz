"use client"

/**
 * Holds what a chat's agent may work on: its access, its working project and
 * whether it plans first. It also holds the project a new chat will belong to,
 * which follows the working project until something else chooses one.
 */

import { useMutation } from "convex/react"
import { useRef, useState } from "react"

import type { SavedChat } from "@/components/chat/chat-context"
import type { DraftAttachment } from "@/components/chat/composer-attachments"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import type { ChatAgentAutonomy } from "@/lib/client/open-chat-agent"
import { messageForError } from "@/lib/utils"

/** A chat's agent settings and the ways to change them. */
export type ChatAgentSettings = ReturnType<typeof useChatAgentSettings>

/** What a message is sent with, which the agent opened for it must match. */
export type ChatAgentAccess = {
  autonomy: ChatAgentAutonomy
  additionalInstructions: string
  /** Set with `workingProjectId` alone, since only a project's agent plans. */
  planFirst?: boolean
  workingProjectId?: Id<"projects">
}

/**
 * Keeps the agent settings of the chat on screen. A saved chat's own settings
 * apply until the learner changes one here.
 *
 * @param options.chatId - The chat on screen; undefined for a new one.
 * @param options.chat - That chat, once loaded.
 * @param options.initialProjectId - Project of whatever the chat was opened about.
 * @param options.onError - Shows a failure to move the chat to a project.
 */
export function useChatAgentSettings({
  chatId,
  chat,
  initialProjectId,
  onError,
}: {
  chatId: Id<"workspaceChats"> | undefined
  chat: SavedChat | null | undefined
  initialProjectId: Id<"projects"> | undefined
  onError: (message: string) => void
}) {
  const assignChatProject = useMutation(api.workspaceChats.assignProject)
  // Only building a lab raises a chat's access; Settings decides the rest.
  const [autonomy, setAutonomy] = useState<ChatAgentAutonomy>("approval")
  const [planFirst, setPlanFirst] = useState(false)
  const [workingProjectId, setWorkingProjectId] = useState(initialProjectId)
  /** Whether the learner changed something here, so these win over the chat's saved settings. */
  const [touched, setTouched] = useState(false)
  const [newChatProjectId, setNewChatProjectId] = useState(initialProjectId)
  /** Whether the draft chat's project was chosen through the working project control. */
  const draftProjectFromWorkingRef = useRef(false)

  const effective = touched
    ? { autonomy, workingProjectId, planFirst }
    : {
        autonomy: chat?.agentAutonomy ?? autonomy,
        workingProjectId: chat?.workingProjectId ?? workingProjectId,
        planFirst: chat?.agentPlanFirst ?? planFirst,
      }
  // Nothing sets these any more, but older chats keep the ones they were given.
  const additionalInstructions = chat?.agentInstructions ?? ""

  /**
   * Files the chat under a newly chosen working project so history groups it there.
   *
   * A saved general chat moves immediately; a chat that already belongs to a
   * project keeps it. A draft chat follows the working project unless a card or
   * project link already chose its project, or a file was uploaded into the
   * project it follows (that file must stay with its owning project).
   */
  const linkToWorkingProject = (
    projectId: Id<"projects"> | undefined,
    attachments: readonly DraftAttachment[]
  ): void => {
    if (!chatId) {
      const followsWorkingProject =
        !newChatProjectId || draftProjectFromWorkingRef.current
      // Uploads without an owner token were stored in the draft project itself.
      const hasProjectOwnedUpload = attachments.some(
        (attachment) => attachment.documentId && !attachment.ownerToken
      )
      if (!followsWorkingProject || hasProjectOwnedUpload) return
      draftProjectFromWorkingRef.current = Boolean(projectId)
      setNewChatProjectId(projectId)
      return
    }
    if (!projectId || chat?.projectId) return
    void assignChatProject({ chatId, projectId }).catch((cause) => {
      onError(
        messageForError(cause, "This chat could not be moved to that project.")
      )
    })
  }

  return {
    workingProjectId: effective.workingProjectId,
    planFirst: effective.planFirst,
    /** Project the next new chat will belong to. */
    newChatProjectId,

    /**
     * What the next message is sent with.
     *
     * @param buildIn - Project the message gets full access to, to build a lab in.
     */
    access: (buildIn?: Id<"projects">): ChatAgentAccess =>
      buildIn
        ? {
            autonomy: "full",
            additionalInstructions,
            workingProjectId: buildIn,
            planFirst: false,
          }
        : {
            autonomy: effective.autonomy,
            additionalInstructions,
            ...(effective.workingProjectId
              ? {
                  workingProjectId: effective.workingProjectId,
                  planFirst: effective.planFirst,
                }
              : {}),
          },

    /** Turns Plan first on or off. */
    changePlanFirst: (value: boolean): void => {
      // The first change keeps the chat's saved settings rather than this draft's defaults.
      if (!touched) {
        setAutonomy(effective.autonomy)
        setWorkingProjectId(effective.workingProjectId)
      }
      setTouched(true)
      setPlanFirst(value)
    },

    /**
     * Chooses the working project, and files the chat under it.
     *
     * @param attachments - What the next message carries, which can tie a new chat to its project.
     */
    changeWorkingProject: (
      projectId: Id<"projects"> | undefined,
      attachments: readonly DraftAttachment[]
    ): void => {
      setTouched(true)
      setWorkingProjectId(projectId)
      linkToWorkingProject(projectId, attachments)
    },

    /**
     * Shows in the chat's settings the access it was given to build a lab, without
     * changing what new chats start with. Only once the message has been taken, or
     * one that wasn't would leave the next message with full access.
     */
    showBuildAccess: (projectId: Id<"projects">): void => {
      setAutonomy("full")
      setWorkingProjectId(projectId)
      setPlanFirst(false)
      setTouched(true)
    },

    /** Puts a new chat that has no project yet in one attached to its message. */
    joinProject: (projectId: Id<"projects">): void => {
      if (chatId || newChatProjectId) return
      setNewChatProjectId(projectId)
      setWorkingProjectId((current) => current ?? projectId)
      draftProjectFromWorkingRef.current = false
    },

    /** Takes a new chat out of a project whose attachment was removed. */
    leaveProject: (projectId: Id<"projects"> | undefined): void => {
      if (projectId !== newChatProjectId) return
      setNewChatProjectId(undefined)
      setWorkingProjectId((current) =>
        current === projectId ? undefined : current
      )
    },

    /** Drops changes made here, as another chat opens. */
    reset: (): void => {
      setAutonomy("approval")
      setPlanFirst(false)
      setTouched(false)
    },

    /**
     * Goes by a chat picked from the list, so the project of the chat before it
     * isn't sent with this one's messages. In a side pane, a chat without a
     * project of its own works in the pane's.
     */
    openSaved: (paneProjectId?: Id<"projects">): void => {
      setWorkingProjectId(paneProjectId)
      setNewChatProjectId(paneProjectId)
      draftProjectFromWorkingRef.current = false
    },

    /** Starts a new chat's settings, in a project or in none. */
    startNew: (projectId?: Id<"projects">): void => {
      setAutonomy("approval")
      setPlanFirst(false)
      setTouched(false)
      setWorkingProjectId(projectId)
      setNewChatProjectId(projectId)
      draftProjectFromWorkingRef.current = false
    },
  }
}

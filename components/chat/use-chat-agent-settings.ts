"use client"

/**
 * Holds what a chat's agent may work on: its access level and its working
 * project. It also holds the project a new chat will belong to, which follows
 * the working project until something else chooses one.
 */

import { useMutation, useQuery } from "convex/react"
import { useRef, useState } from "react"

import type { SavedChat } from "@/components/chat/chat-context"
import type { DraftAttachment } from "@/components/chat/composer-attachments"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { isAiProviderId } from "@/lib/ai-model-settings"
import { defaultChatAccess, type ChatAccess } from "@/lib/chat-access"
import { messageForError } from "@/lib/utils"

/** A chat's agent settings and the ways to change them. */
export type ChatAgentSettings = ReturnType<typeof useChatAgentSettings>

/**
 * What a message is sent with, which the agent opened for it must match. Empty
 * while a saved chat loads, so the server goes by what is saved.
 */
export type ChatAgentAccess = {
  access?: ChatAccess
  /** The chat's saved level, so one chosen while the message is starting isn't undone by it. */
  savedAccess?: ChatAccess
  additionalInstructions?: string
  workingProjectId?: Id<"projects">
}

/**
 * Keeps the agent settings of the chat on screen. A saved chat's level is
 * always the saved one, so every window shows the same; its working project
 * applies until the learner changes it here. A new chat starts on the level
 * chosen in Settings.
 *
 * @param options.chatId - The chat on screen; undefined for a new one.
 * @param options.chat - That chat, once loaded.
 * @param options.initialProjectId - Project of whatever the chat was opened about.
 * @param options.onError - Shows a failure to save a change to the chat.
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
  const saveAccess = useMutation(api.chatAgents.setAccess)
  const settings = useQuery(api.settings.get)
  /** Level chosen for a new chat, or for a saved one until the choice is saved. */
  const [picked, showPicked] = useState<{ access: ChatAccess }>()
  /** The same choice, for what finishes after it was made. */
  const pickedRef = useRef<{ access: ChatAccess }>(undefined)
  /** The new chat on screen while its first message is sent, and the level picked for it since. */
  const startingRef = useRef<{ access?: ChatAccess }>(undefined)
  const [workingProjectId, setWorkingProjectId] = useState(initialProjectId)
  /** Whether the working project was changed here, so it wins over the chat's saved one. */
  const [touched, setTouched] = useState(false)
  const [newChatProjectId, setNewChatProjectId] = useState(initialProjectId)
  /** Whether the draft chat's project was chosen through the working project control. */
  const draftProjectFromWorkingRef = useRef(false)

  /** Shows a level before it is saved, or goes back to the saved one. */
  const setPicked = (pick: { access: ChatAccess } | undefined): void => {
    pickedRef.current = pick
    showPicked(pick)
  }

  /** Saves the level a chat starts its next message with. */
  const save = (savedChatId: Id<"workspaceChats">, level: ChatAccess): Promise<unknown> =>
    saveAccess({ chatId: savedChatId, access: level }).catch((cause) =>
      onError(messageForError(cause, "This chat's access could not be changed."))
    )

  /** Whether this is a saved chat whose own settings aren't known yet. */
  const loading = Boolean(chatId) && !chat
  const currentProjectId = touched
    ? workingProjectId
    : (chat?.workingProjectId ?? workingProjectId)
  // Nothing sets these any more, but older chats keep the ones they were given.
  const additionalInstructions = chat?.agentInstructions ?? ""
  const access =
    picked?.access ??
    (chatId
      ? chat?.agentAccess
      : settings === undefined
        ? undefined
        : defaultChatAccess(settings))

  /**
   * Files the chat under a newly chosen working project so history groups it there.
   *
   * A saved general chat moves immediately; a chat that already belongs to a
   * project keeps it, unless Blitz picked that project. A draft chat follows the working project unless a card or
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
    if (!projectId || (chat?.projectId && !chat.isAutoFiled)) return
    void assignChatProject({ chatId, projectId }).catch((cause) => {
      onError(
        messageForError(cause, "This chat could not be moved to that project.")
      )
    })
  }

  return {
    workingProjectId: currentProjectId,
    /** The chat's level; undefined until it is known. */
    accessLevel: access,
    /** The provider the chat stays on, or undefined for a new chat, which uses the one in Settings. */
    providerId:
      chat?.messages.length && isAiProviderId(chat.providerId) ? chat.providerId : undefined,
    /** Project the next new chat will belong to. */
    newChatProjectId,

    /**
     * What the next message is sent with.
     *
     * @param buildIn - Project the message gets full access to, to build a lab in.
     */
    access: (buildIn?: Id<"projects">): ChatAgentAccess => {
      const saved = chat?.agentAccess ? { savedAccess: chat.agentAccess } : {}
      if (buildIn)
        return { access: "full", ...saved, additionalInstructions, workingProjectId: buildIn }
      if (loading) return {}
      return {
        ...(access ? { access } : {}),
        ...saved,
        additionalInstructions,
        ...(currentProjectId ? { workingProjectId: currentProjectId } : {}),
      }
    },

    /** Changes this chat's level, and no other chat's. A reply being written keeps its own. */
    changeAccess: (level: ChatAccess): void => {
      const pick = { access: level }
      setPicked(pick)
      if (!chatId) {
        if (startingRef.current) startingRef.current.access = level
        return
      }
      void save(chatId, level).then(() => {
        // By now the chat's saved level is on screen, unless another was picked since.
        if (pickedRef.current === pick) setPicked(undefined)
      })
    },

    /**
     * Keeps a level picked while a new chat's first message is being sent.
     *
     * @returns Saves it to the chat once that exists, even if another is on screen by then.
     */
    holdPick: () => {
      const starting: { access?: ChatAccess } = {}
      startingRef.current = starting
      return (newChatId: Id<"workspaceChats">): void => {
        if (starting.access) void save(newChatId, starting.access)
      }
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
     * Shows the project a chat was given to build a lab in, once the message has
     * been taken. Its access is saved with the message, so it shows by itself.
     */
    showBuildAccess: (projectId: Id<"projects">): void => {
      setWorkingProjectId(projectId)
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
      startingRef.current = undefined
      setPicked(undefined)
      setTouched(false)
    },

    /**
     * Forgets the chat before, so neither its access nor its project is sent
     * with the next one's messages. A saved chat then goes by its own settings,
     * and a new one starts in the project given, or in none.
     */
    startOver: (projectId?: Id<"projects">): void => {
      startingRef.current = undefined
      setPicked(undefined)
      setTouched(false)
      setWorkingProjectId(projectId)
      setNewChatProjectId(projectId)
      draftProjectFromWorkingRef.current = false
    },
  }
}

/** Decides whether a finished chat reply needs announcing, given the chats already on screen. */

/** Reads the chat a notification links to, or null when it links elsewhere or is malformed. */
function linkedChatId(href: string): string | null {
  try {
    const url = new URL(href, "http://blitz.local")
    return url.pathname === "/chat" ? url.searchParams.get("chatId") : null
  } catch {
    return null
  }
}

/**
 * Checks whether a chat reply notification targets the chat visible in the UI.
 * Returns false for non-chat routes or malformed URLs so callers can announce
 * those notifications normally.
 */
export function isNotificationInCurrentChat(
  notificationHref: string,
  currentPathname: string,
  currentSearch: string
): boolean {
  if (currentPathname !== "/chat") return false
  const chatId = linkedChatId(notificationHref)
  return Boolean(
    chatId && new URLSearchParams(currentSearch).get("chatId") === chatId
  )
}

/** What the learner has on screen when a reply finishes. */
export type ReplyViewingContext = {
  pathname: string
  search: string
  /** Whether a side pane is showing a chat now, rather than its Source tab. */
  inSidePane: (chatId: string) => boolean
  /** Whether the whole page is hidden, as in a background tab. */
  pageHidden: boolean
}

/**
 * Chooses where to announce a finished chat reply. The chat open on the `/chat`
 * page is never announced. One showing in a side pane needs no notice over the
 * page, but still gets a browser alert while the page is hidden, when the
 * learner can't be reading it.
 *
 * @param href - The notification's link to its chat.
 * @param viewing - What is on screen now.
 */
export function replyAnnouncement(
  href: string,
  viewing: ReplyViewingContext
): { inApp: boolean; browser: boolean } {
  if (isNotificationInCurrentChat(href, viewing.pathname, viewing.search))
    return { inApp: false, browser: false }
  const chatId = linkedChatId(href)
  if (chatId && viewing.inSidePane(chatId))
    return { inApp: false, browser: viewing.pageHidden }
  return { inApp: true, browser: true }
}

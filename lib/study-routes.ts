/**
 * Which pages are for studying one thing at a time: lessons, questions, written
 * answers, recordings, exam papers and labs. On a phone they fill the screen and
 * keep their own buttons at the bottom, so the app's navigation bar is hidden there.
 */

/** Matches a project's own study pages. The list of labs isn't one; a lab is. */
const PROJECT_STUDY_ROUTE =
  /^\/projects\/[^/]+\/(?:learn\/[^/]+|refresh\/[^/]+|listen\/[^/]+|practice\/(?:drill|questions)|practice\/exam\/[^/]+|labs\/[^/]+|test|write)\/?$/

/**
 * Whether a page is a study page.
 * @param pathname The address without its query, as `usePathname` returns it.
 */
export function isStudyRoute(pathname: string): boolean {
  return pathname === "/review" || PROJECT_STUDY_ROUTE.test(pathname)
}

/** Matches a project's Cards tab. */
const PROJECT_CARDS_ROUTE = /^\/projects\/[^/]+\/cards\/?$/

/**
 * Whether a page fits itself exactly between the top of a phone's screen and
 * the app's navigation bar, which stays: Chat, and a project's Cards.
 * @param pathname The address without its query, as `usePathname` returns it.
 */
export function fillsPhone(pathname: string): boolean {
  return pathname === "/chat" || PROJECT_CARDS_ROUTE.test(pathname)
}

/**
 * Which pages are for studying one thing at a time: lessons, questions, written
 * answers, recordings, exam papers and labs. On a phone they fill the screen and
 * keep their own buttons at the bottom, so the app's navigation bar is hidden there.
 */

/** Matches a project's own study pages. The list of labs isn't one; a lab, or an example of one, is. */
const PROJECT_STUDY_ROUTE =
  /^\/projects\/[^/]+\/(?:learn\/[^/]+|refresh\/[^/]+|listen\/[^/]+|practice\/(?:drill|questions)|practice\/exam\/[^/]+|labs\/(?:examples\/)?[^/]+|test|write)\/?$/

/**
 * Whether a page is a study page.
 * @param pathname The address without its query, as `usePathname` returns it.
 */
export function isStudyRoute(pathname: string): boolean {
  return pathname === "/review" || PROJECT_STUDY_ROUTE.test(pathname)
}

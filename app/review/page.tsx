/** Renders the Review feed: questions and recaps weighted towards weak concepts. */

import { Feed } from "@/components/feed/feed"

/**
 * Renders the Review feed, optionally narrowed to one project. Review has no
 * topic filter; an older link's `topicId` is ignored and its project kept.
 */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ projectId?: string }>
}) {
  const filters = await searchParams
  return <Feed initialFilter={{ projectId: filters.projectId ?? "" }} />
}

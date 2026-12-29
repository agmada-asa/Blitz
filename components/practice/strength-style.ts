/** The words and colours for how well a topic is known, wherever one is shown. */

import type { ConceptStrength } from "@/lib/drill"

/**
 * Words and colours for each concept strength. Strong and learning are one hue
 * at two strengths; needs work is amber, so the topics to act on stand out.
 */
export const strengthStyle: Record<ConceptStrength, { label: string; dot: string }> = {
  weak: { label: "Needs work", dot: "bg-warning" },
  learning: { label: "Learning", dot: "bg-brand/55" },
  strong: { label: "Strong", dot: "bg-brand" },
  new: { label: "Not practised", dot: "bg-muted-foreground/35" },
}

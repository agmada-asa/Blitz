/** Shows text from `BLITZ.md` at reading size, for the Guide tab and the full guide. */

import { Markdown } from "@/components/ui/markdown"

/**
 * Renders the guide's Markdown, or says why there is none. The page supplies
 * its own title, so the renderer makes the guide's sections `<h3>` and the
 * parts of its details `<h4>`.
 * @param text The Markdown, or null when this copy of Blitz has no guide.
 */
export function GuideText({ text }: { text: string | null }) {
  if (!text)
    return (
      <p className="mt-6 text-base text-muted-foreground">
        The guide couldn’t be found in this copy of Blitz. Update Blitz, then try again.
      </p>
    )
  return (
    <article className="mt-7 [&_:is(h3,h4)]:scroll-mt-20 [&_h3]:mt-10! [&_h3]:mb-2.5! [&_h3]:text-xl! md:[&_h3]:text-[22px]! [&_h4]:mt-8! [&_h4]:mb-2! [&_h4]:text-lg! [&_li]:marker:text-brand [&_p,&_li]:text-base! [&_p,&_li]:leading-relaxed! md:[&_p,&_li]:text-[17px]!">
      <Markdown text={text} />
    </article>
  )
}

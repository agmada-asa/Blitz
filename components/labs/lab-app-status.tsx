"use client"

/** Says in words how the work on a lab stands, and links to the chat doing it. */
import Link from "next/link"

import { Button } from "@/components/ui/button"
import { ElapsedTime } from "@/components/ui/elapsed-time"
import { LoadingIcon } from "@/components/ui/icon"
import type { LabAppState } from "@/convex/labApps"

/** The address of a chat. */
export function chatHref(chatId: string): string {
  return `/chat?chatId=${encodeURIComponent(chatId)}`
}

/** Returns why a lab isn't ready when nobody is working on it. */
export function labAppProblem(app: LabAppState): string | null {
  if (app.workingSince !== null) return null
  // An agent can finish by asking something, which is waiting in its chat.
  if (!app.error) return "Blitz stopped before this lab was ready. Its chat says why."
  // Trying again starts a new chat, on whichever model labs use by then.
  return app.modelGone ? `${app.error} Choose another model for labs in Settings, then try again.` : app.error
}

/** Shows that an agent is working on a lab, and for how long once that is known. */
export function LabAppWorking({ since, ready }: { since: number | null; ready: boolean }) {
  return (
    <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <LoadingIcon aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
      <span>
        {ready ? "Working on it" : "Making the lab"}… {since === null ? null : <ElapsedTime since={since} />}
      </span>
    </span>
  )
}

/** Opens the chat that works on a lab, to watch, answer or steer it. */
export function LabChatLink({ chatId }: { chatId: string }) {
  return (
    <Button asChild variant="secondary" size="pill-sm">
      <Link href={chatHref(chatId)}>Open its chat</Link>
    </Button>
  )
}

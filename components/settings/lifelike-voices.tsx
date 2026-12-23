"use client"

/** Downloads the lifelike voices when one is chosen in Settings, and says how that's going. */

import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { LoadingIcon } from "@/components/ui/icon"
import { useSpeech } from "@/components/voice/speech-setup"
import type { LifelikeStatus } from "@/lib/speech-status"

/** Where the status is read, and the download started. */
const VOICES_URL = "/api/audio/voices"
/** How often to look while the voices download. */
const POLL_MS = 2_000

/** The download as the page uses it. */
export type LifelikeDownload = {
  /** Undefined until the server first answers. */
  status?: LifelikeStatus
  /** Starts the download, or offers to set speech up first if it isn't. */
  start: () => void
}

/** Asks the server where the voices are, or to download them. Undefined if it didn't answer. */
async function askServer(method: "GET" | "POST"): Promise<LifelikeStatus | undefined> {
  try {
    const reply = await fetch(VOICES_URL, { method })
    return reply.ok ? ((await reply.json()) as LifelikeStatus) : undefined
  } catch {
    return undefined
  }
}

/**
 * Follows the lifelike voices' download.
 * @param enabled Whether the computer running Blitz can speak in them.
 */
export function useLifelikeDownload(enabled: boolean): LifelikeDownload {
  const { whenReady } = useSpeech()
  const [status, setStatus] = useState<LifelikeStatus | undefined>()
  const settled = status !== undefined && status.state !== "downloading"

  useEffect(() => {
    if (!enabled || settled) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    /** Reads the status, then again shortly while it can still change. */
    async function look() {
      const next = await askServer("GET")
      if (stopped) return
      if (next) setStatus(next)
      timer = setTimeout(() => void look(), POLL_MS)
    }
    void look()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [enabled, settled])

  const start = useCallback(() => {
    whenReady(() => {
      void askServer("POST").then((next) =>
        setStatus(next ?? { state: "missing", error: "Blitz didn't answer. Try again in a moment." })
      )
    })
  }, [whenReady])

  return { status, start }
}

/** Says that a chosen voice is on its way, or offers to fetch it. Shows nothing once it's here. */
export function LifelikeNotice({ download }: { download: LifelikeDownload }) {
  const { status, start } = download
  if (!status || status.state === "ready") return null
  if (status.state === "downloading")
    return (
      <p role="status" className="mt-3 flex items-center gap-2.5 text-[15px] leading-snug text-muted-foreground">
        <LoadingIcon className="size-4.5 shrink-0 animate-spin motion-reduce:animate-none" />
        Downloading Young and American, about 0.7 GB. Heart reads aloud until they&apos;re ready.
      </p>
    )
  return (
    <div className="mt-3 flex items-center gap-3.5">
      <p
        role={status.error ? "alert" : "status"}
        className={
          status.error
            ? "min-w-0 flex-1 text-[15px] leading-snug text-destructive"
            : "min-w-0 flex-1 text-[15px] leading-snug text-muted-foreground"
        }
      >
        {status.error ?? "Young and American aren't downloaded yet, so Heart reads aloud."}
      </p>
      <Button type="button" variant="secondary" size="pill-sm" onClick={start}>
        {status.error ? "Try again" : "Download"}
      </Button>
    </div>
  )
}

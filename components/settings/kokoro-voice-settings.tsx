"use client"

/**
 * Lets the learner choose the Kokoro voices: one or two podcast hosts, and the
 * narrator who reads audiobooks, lessons and replies. Each voice has a short
 * recorded preview. Changes save as they are made.
 */

import { useMutation, useQuery } from "convex/react"
import { useEffect, useRef, useState } from "react"

import { PageList, SectionHeading } from "@/components/page-container"
import { SETTING_SELECT, SettingRow } from "@/components/settings/setting-row"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CancelIcon, PlayIcon } from "@/components/ui/icon"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { api } from "@/convex/_generated/api"
import { KOKORO_VOICES, type KokoroVoiceId } from "@/lib/kokoro-voices"
import { cn } from "@/lib/utils"

/** Most hosts a podcast can have. */
const MAX_HOSTS = 2

/** Renders the Audio tab's two sections. */
export function KokoroVoiceSettings() {
  const voices = useQuery(api.audioSettings.get, {})
  // Shown at once and rolled back by Convex if the save fails.
  const saveHosts = useMutation(api.audioSettings.save).withOptimisticUpdate((store, { voiceIds }) => {
    const current = store.getQuery(api.audioSettings.get, {})
    if (current) store.setQuery(api.audioSettings.get, {}, { ...current, voiceIds })
  })
  const saveNarrator = useMutation(api.audioSettings.saveNarrator).withOptimisticUpdate(
    (store, { voiceId }) => {
      const current = store.getQuery(api.audioSettings.get, {})
      if (current) store.setQuery(api.audioSettings.get, {}, { ...current, narratorVoiceId: voiceId })
    }
  )
  const [error, setError] = useState("")
  const preview = useVoicePreview(() => setError("The preview couldn't be played. Try again."))

  /** Adds or removes a podcast host, keeping the order they were chosen in. */
  function toggleHost(voiceId: KokoroVoiceId, checked: boolean): void {
    if (!voices) return
    setError("")
    const voiceIds = checked
      ? [...voices.voiceIds, voiceId]
      : voices.voiceIds.filter((id) => id !== voiceId)
    saveHosts({ voiceIds }).catch(() => setError("The podcast hosts couldn't be saved. Try again."))
  }

  return (
    <>
      <section aria-labelledby="podcast-hosts-heading">
        <SectionHeading id="podcast-hosts-heading" first className="mb-0">
          Podcast hosts
        </SectionHeading>
        <p className="mb-1.5 text-base text-muted-foreground">Choose one or two voices.</p>
        <PageList>
          {KOKORO_VOICES.map((voice) => {
            const checked = voices?.voiceIds.includes(voice.id) ?? false
            // A podcast needs a host, and has room for two.
            const locked =
              !voices || (checked ? voices.voiceIds.length === 1 : voices.voiceIds.length === MAX_HOSTS)
            const playing = preview.playing === voice.id
            return (
              <li key={voice.id} className="flex min-h-17 items-center gap-3.5 py-2.5">
                <Checkbox
                  id={`host-${voice.id}`}
                  checked={checked}
                  disabled={locked}
                  aria-label={voice.name}
                  aria-describedby={`host-${voice.id}-detail`}
                  onCheckedChange={(value) => toggleHost(voice.id, value === true)}
                  className="size-5.5 rounded-[6px] data-[state=checked]:border-brand data-[state=checked]:bg-brand data-[state=checked]:text-brand-foreground data-[state=checked]:disabled:opacity-100"
                />
                <label htmlFor={`host-${voice.id}`} className={cn("min-w-0 flex-1", !locked && "cursor-pointer")}>
                  <span className="block text-base font-medium md:text-[17px]">{voice.name}</span>
                  <span id={`host-${voice.id}-detail`} className="mt-0.5 block text-[15px] leading-snug text-muted-foreground">
                    {voice.description}
                  </span>
                </label>
                <Button
                  type="button"
                  variant="secondary"
                  size="pill-sm"
                  aria-label={playing ? `Stop the preview of ${voice.name}` : `Preview ${voice.name}`}
                  onClick={() => {
                    setError("")
                    preview.toggle(voice.id)
                  }}
                >
                  {playing ? <CancelIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
                  {playing ? "Stop" : "Preview"}
                </Button>
              </li>
            )
          })}
        </PageList>
      </section>
      <section aria-labelledby="audiobooks-heading">
        <SectionHeading id="audiobooks-heading">Audiobooks</SectionHeading>
        <SettingRow
          title="Narrator"
          detail="Also used when lessons and replies are read aloud."
          htmlFor="narrator-voice"
        >
          {voices ? (
            <Select
              value={voices.narratorVoiceId}
              onValueChange={(value) => {
                setError("")
                saveNarrator({ voiceId: value as KokoroVoiceId }).catch(() =>
                  setError("The narrator couldn't be saved. Try again.")
                )
              }}
            >
              <SelectTrigger id="narrator-voice" className={cn(SETTING_SELECT, "w-30")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KOKORO_VOICES.map((voice) => (
                  <SelectItem key={voice.id} value={voice.id}>
                    {voice.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Skeleton className="h-11 w-30 rounded-xl" />
          )}
        </SettingRow>
      </section>
      {error ? (
        <p role="alert" className="mt-4 text-[15px] text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}

/**
 * Plays one voice's recorded sample at a time, and stops when the page closes.
 * @param onError Called when a sample can't be played.
 */
function useVoicePreview(onError: () => void) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState<KokoroVoiceId | null>(null)

  useEffect(() => () => audio.current?.pause(), [])

  /** Plays a voice from the start, or stops it when it is already playing. */
  function toggle(voiceId: KokoroVoiceId): void {
    audio.current?.pause()
    if (playing === voiceId) {
      setPlaying(null)
      return
    }
    const sample = new Audio(`/audio/voices/${voiceId}.mp3`)
    audio.current = sample
    setPlaying(voiceId)
    sample.onended = () => setPlaying((current) => (current === voiceId ? null : current))
    sample.play().catch((error: unknown) => {
      // Stopping a sample while it loads also rejects; that isn't a failure.
      if (error instanceof DOMException && error.name === "AbortError") return
      setPlaying((current) => (current === voiceId ? null : current))
      onError()
    })
  }

  return { playing, toggle }
}

"use client"

/**
 * The box for asking for a lab. It looks and works like the chat's message
 * box, with the unit to base the lab on where the chat has its model, and a
 * few ideas to start from underneath.
 */
import { SendIcon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { useEffect, useRef, useState, type FormEvent } from "react"

import { DictationButton, DictationStatus, useDictation } from "@/components/learn/teach-voice"
import { useLabWarning } from "@/components/labs/lab-warning"
import type { ProjectUnit } from "@/components/projects/project-page"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { createLabApp } from "@/lib/client/labs"
import { MAX_LAB_REQUEST_CHARACTERS } from "@/lib/labs/app"

/** Select value for a lab about the whole project. */
const WHOLE_PROJECT = "project"

/** Ideas offered under the box; pressing one puts its request in the box to edit or send. */
const IDEAS = [
  { label: "Exam practice", request: "Make an exam practice that marks my answers and shows where I lost marks." },
  { label: "A game", request: "Make a short game I can only win by knowing this material." },
  { label: "A simulator", request: "Build a simulator where I can change things and see what happens." },
] as const

/**
 * Asks for a lab. The first one in a browser shows what making it allows.
 * @param units The project's units, empty until they load.
 */
export function LabRequest({ projectId, units }: { projectId: string; units: readonly ProjectUnit[] }) {
  const box = useRef<HTMLTextAreaElement>(null)
  const [request, setRequest] = useState("")
  const [unitId, setUnitId] = useState(WHOLE_PROJECT)
  const [sending, setSending] = useState(false)
  const sent = useRef(false)
  const [error, setError] = useState("")
  const warning = useLabWarning()

  // Spoken words join what was typed before them. Each update is all that has been said so far.
  const typed = useRef<string | null>(null)
  const dictation = useDictation((text, final) => {
    typed.current ??= request.trim()
    setRequest(`${typed.current} ${text}`.trim().slice(0, MAX_LAB_REQUEST_CHARACTERS))
    if (final) typed.current = null
  })
  useEffect(() => {
    if (dictation.state === "idle") typed.current = null
  }, [dictation.state])

  const ready = Boolean(request.trim()) && !sending && dictation.state === "idle"

  /** Starts the lab, after the warning the first time. */
  function submit(event?: FormEvent) {
    event?.preventDefault()
    if (ready) warning.ask("Make lab", () => void make())
  }

  /** Has an agent start on the lab, and clears the box once it has. */
  async function make() {
    // Two presses can come before the box shows that it is sending.
    if (sent.current) return
    sent.current = true
    setSending(true)
    setError("")
    const result = await createLabApp(projectId, request, unitId === WHOLE_PROJECT ? undefined : unitId)
    sent.current = false
    setSending(false)
    if (result.error) setError(result.error)
    else setRequest("")
  }

  /** Puts an idea in the box, after anything the learner wrote themselves. */
  function use(idea: string) {
    const own = IDEAS.some((other) => other.request === request) ? "" : request.trim()
    setRequest(`${own} ${idea}`.trim().slice(0, MAX_LAB_REQUEST_CHARACTERS))
    box.current?.focus()
  }

  return (
    <div className="mx-auto w-full max-w-174">
      <form
        onSubmit={submit}
        className="rounded-3xl bg-muted/65 p-2"
      >
        <Textarea
          ref={box}
          aria-label="Describe a lab"
          placeholder="Describe a lab"
          rows={1}
          value={request}
          maxLength={MAX_LAB_REQUEST_CHARACTERS}
          // What is typed while it is sent would go when the box clears.
          readOnly={sending}
          onChange={(event) => setRequest(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.altKey) return
            // Enter that picks a word while writing in Japanese, say. Safari only marks it with this key code.
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            event.preventDefault()
            submit()
          }}
          className="max-h-60 min-h-11 resize-none border-0 bg-transparent px-3 py-2 text-base shadow-none focus-visible:ring-0 md:text-base dark:bg-transparent"
        />
        <div className="flex items-center gap-1 pt-1">
          <div className="min-w-0 flex-1">
            {units.length ? (
              <Select value={unitId} onValueChange={setUnitId}>
                <SelectTrigger
                  variant="ghost"
                  aria-label="Based on"
                  className="h-11 w-auto max-w-full rounded-full px-3 text-[15px] hover:bg-foreground/10 dark:hover:bg-foreground/10"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start" className="w-auto max-w-[min(26rem,calc(100vw-2rem))]">
                  <SelectItem value={WHOLE_PROJECT}>Whole project</SelectItem>
                  {units.map((unit) => (
                    <SelectItem key={unit.id} value={String(unit.id)}>
                      {unit.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
          <DictationButton dictation={dictation} disabled={sending} />
          <Button type="submit" variant="brand" size="icon-pill" aria-label="Make lab" disabled={!ready}>
            <HugeiconsIcon icon={SendIcon} size={18} strokeWidth={2} aria-hidden="true" />
          </Button>
        </div>
      </form>
      <DictationStatus dictation={dictation} />
      {error ? (
        <p role="alert" className="mt-2 text-[15px] text-destructive">
          {error}
        </p>
      ) : null}

      <ul aria-label="Ideas" className="mt-4 flex flex-wrap justify-center gap-2">
        {IDEAS.map((idea) => (
          <li key={idea.label}>
            {/* Smaller on a phone, so all three stay on one line. */}
            <Button
              type="button"
              variant="secondary"
              size="pill-sm"
              className="max-md:px-3 max-md:text-sm"
              // The next words heard would replace it.
              disabled={sending || dictation.state !== "idle"}
              onClick={() => use(idea.request)}
            >
              {idea.label}
            </Button>
          </li>
        ))}
      </ul>

      {warning.dialog}
    </div>
  )
}

"use client"

/**
 * What search shows beside its results: the thing itself, drawn with the parts
 * its own page uses, so finding it is often enough. Each kind has a preview
 * here, except files and recordings, which have their own files. Nothing in one
 * saves an answer, and a question or mock exam never gives anything away.
 */

import { useQuery } from "convex/react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useMemo, useState, type ComponentType, type ReactNode } from "react"

import { mentionedText } from "@/components/chat/mention-parts"
import { LabCover } from "@/components/labs/lab-cover"
import { FlipCard } from "@/components/learn/flip-card"
import { PathMarker, pathStateLabel, type PathState } from "@/components/progress/progress-path"
import { unitHref, unitStatus } from "@/components/projects/project-page"
import type { SearchProject } from "@/components/search/use-search"
import { AppearanceSettings } from "@/components/settings/appearance-settings"
import { DesktopLinkSettings } from "@/components/settings/desktop-link-settings"
import { GuideText } from "@/components/settings/guide-text"
import { ModelSettingsForm } from "@/components/settings/model-settings-form"
import { ProviderConnections } from "@/components/settings/provider-connections"
import { OnlySetting } from "@/components/settings/setting-row"
import { StudyGoalSettings } from "@/components/settings/study-goal-settings"
import { UpdateSettings } from "@/components/settings/update-settings"
import { UpdateStatusRow } from "@/components/settings/update-status-row"
import { VoiceSettings } from "@/components/settings/voice-settings"
import { Button } from "@/components/ui/button"
import { answerRowClass } from "@/components/ui/interactive-blocks/answer-options"
import { Markdown, plainMarkdownRenderer } from "@/components/ui/markdown"
import { Skeleton } from "@/components/ui/skeleton"
import type { SearchApp } from "@/app/api/search/app/route"
import { api } from "@/convex/_generated/api"
import type { Id } from "@/convex/_generated/dataModel"
import { clozeDisplayText } from "@/lib/interactive-blocks"
import { taughtReplies } from "@/lib/refresh"
import type { SearchCard, SearchQuestion } from "@/lib/search"
import type { SearchAsk } from "@/lib/search-ask"
import { previewMarkdown } from "@/lib/search-text"
import { settingById } from "@/lib/settings-list"
import { splitQuestion } from "@/lib/study-question"
import { cn } from "@/lib/utils"

/** Most messages of a chat shown. The rest are a press away. */
const MAX_MESSAGES = 14

/** Holds a preview's place while it loads. It waits a moment first, so a quick one doesn't flash. */
export function PreviewLoading() {
  return (
    <div role="status" aria-label="Loading preview" className="space-y-3.5 animate-in fade-in-0 fill-mode-backwards delay-200">
      <Skeleton className="h-7 w-2/3" />
      <Skeleton className="h-4.5 w-full" />
      <Skeleton className="h-4.5 w-11/12" />
      <Skeleton className="h-4.5 w-4/5" />
    </div>
  )
}

/** Says in a line that there is nothing to show. */
export function PreviewNote({ children }: { children: ReactNode }) {
  return <p className="text-[17px] text-muted-foreground">{children}</p>
}

/** A small heading inside a preview. */
function PreviewHeading({ children }: { children: ReactNode }) {
  return <h3 className="mt-7 mb-1.5 text-lg font-semibold">{children}</h3>
}

/** Writes a count with its noun. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

/**
 * A lesson: its sections, with the ones already taught ticked. Choosing a
 * taught one opens the lesson there.
 */
export function LessonPreview({
  project,
  unitId,
  onLeave,
}: {
  project: SearchProject | undefined
  unitId: string
  onLeave: () => void
}) {
  const unit = project?.course?.units.find(({ id }) => id === unitId)
  const sections = project?.lessons?.find((lesson) => lesson.unitId === unitId)?.sections ?? []
  if (!project || !unit) return <PreviewNote>This lesson has gone.</PreviewNote>
  if (!sections.length) return <PreviewNote>Not started</PreviewNote>
  const completed = unit.teach?.completed
  const known = new Set(unit.teach?.skippedSectionIds)
  /** Where one section stands. */
  const isDone = ({ id, taught }: (typeof sections)[number]): boolean => completed || taught || known.has(id)
  const next = sections.findIndex((section) => !isDone(section))
  const lesson = unitHref(project.project._id, unitId)
  return (
    <ol className="-mx-2 flex flex-col gap-0.5">
      {sections.map((section, index) => {
        const state: PathState = isDone(section) ? "done" : index === next ? "current" : "ahead"
        return (
          <li key={section.id}>
            <Link
              href={section.taught ? `${lesson}?section=${encodeURIComponent(section.id)}` : lesson}
              onClick={onLeave}
              className="flex min-h-11 w-full items-start gap-3 rounded-xl px-2 py-2 text-[17px] leading-[1.5] hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <PathMarker state={state} number={index + 1} />
              <span className="min-w-0 flex-1 break-words">
                {section.title}
                <span className="sr-only"> ({pathStateLabel(state)})</span>
              </span>
            </Link>
          </li>
        )
      })}
    </ol>
  )
}

/** One section of a lesson, as it was taught. */
export function SectionPreview({ unitId, sectionId, title }: { unitId: string; sectionId: string; title: string }) {
  const unit = useQuery(api.units.get, { unitId: unitId as Id<"units"> })
  const chatId = unit?.teach?.chatId
  const outline = unit?.outline
  const chat = useQuery(api.workspaceChats.transcript, chatId ? { chatId } : "skip")
  const replies = useMemo(
    () => (outline && chat ? (taughtReplies(outline, chat.messages).get(sectionId) ?? []) : []),
    [outline, chat, sectionId]
  )
  if (unit === undefined || (chatId && chat === undefined)) return <PreviewLoading />
  if (!replies.length) return <PreviewNote>This section isn’t in the lesson any more.</PreviewNote>
  return (
    <article>
      <h2 className="mb-4 font-heading text-[26px] leading-[1.2] font-semibold tracking-[-0.02em] break-words">
        {title}
      </h2>
      <div className="space-y-6">
        {replies.map((reply) => (
          <Markdown key={reply.id} text={previewMarkdown(reply.content)} />
        ))}
      </div>
    </article>
  )
}

/** A project: its units, and how far each has got. */
export function ProjectPreview({ project, onLeave }: { project: SearchProject | undefined; onLeave: () => void }) {
  const units = project?.course?.units ?? []
  if (!project || !units.length) return <PreviewNote>No units yet</PreviewNote>
  const next = units.find(({ teach }) => !teach?.completed)?.id
  return (
    <ol className="-mx-2 flex flex-col">
      {units.map((unit, index) => {
        const state: PathState = unit.teach?.completed ? "done" : unit.id === next ? "current" : "ahead"
        return (
          <li key={unit.id}>
            <Link
              href={unitHref(project.project._id, unit.id)}
              onClick={onLeave}
              className="flex min-h-15 w-full items-start gap-3.5 rounded-xl px-2 py-2.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <PathMarker state={state} number={index + 1} size="md" />
              <span className="min-w-0 flex-1">
                <span className="block text-[17px] leading-snug font-medium break-words">{unit.title}</span>
                <span className="block text-[15px] text-muted-foreground">{unitStatus(unit)}</span>
              </span>
            </Link>
          </li>
        )
      })}
    </ol>
  )
}

/** A mock exam or past paper: how big it is, how it went, and what it covers. Never its questions. */
export function ExamPreview({ paperId }: { paperId: string }) {
  const session = useQuery(api.exam.paperSession, { paperId: paperId as Id<"examPapers"> })
  if (session === undefined) return <PreviewLoading />
  if (!session) return <PreviewNote>This paper has gone.</PreviewNote>
  const { paper, attempts, active } = session
  const size = [
    paper.questionCount ? plural(paper.questionCount, "question") : "",
    paper.totalMarks ? plural(paper.totalMarks, "mark") : "",
    paper.durationMinutes ? plural(paper.durationMinutes, "minute") : "",
  ].filter(Boolean)
  return (
    <>
      <p className="text-lg text-muted-foreground">{size.join(", ")}</p>
      {active ? <p className="mt-2 text-[17px] text-brand">In progress</p> : null}
      {attempts.length ? (
        <>
          <PreviewHeading>{attempts.length > 1 ? "Earlier attempts" : "Earlier attempt"}</PreviewHeading>
          <ul>
            {attempts.map((attempt) => (
              <li key={attempt.id} className="flex justify-between gap-4 py-2 text-[17px]">
                <span>
                  {new Date(attempt.submittedAt).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "long",
                    year: "numeric",
                  })}
                </span>
                <span className="font-medium tabular-nums">
                  {attempt.percentage === null ? "Being marked" : `${attempt.percentage}%`}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {paper.units.length ? (
        <>
          <PreviewHeading>Covers</PreviewHeading>
          <ul>
            {paper.units.map((unit) => (
              <li key={unit.id} className="py-2 text-[17px] leading-snug break-words">
                {unit.title}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  )
}

/** A lab: its picture and what it is. */
export function LabPreview({ project, labId }: { project: SearchProject | undefined; labId: string }) {
  const lab = project?.labs?.labs.find(({ id }) => id === labId)
  if (!lab) return <PreviewNote>This lab has gone.</PreviewNote>
  return (
    <>
      <div className="aspect-16/10 overflow-hidden rounded-xl">
        <LabCover labId={labId} title={lab.title ?? ""} cover={lab.cover} />
      </div>
      {lab.summary ? <p className="mt-4 text-[17px] leading-[1.55] break-words">{lab.summary}</p> : null}
    </>
  )
}

/** A card, as Cards shows it. Pressing it turns it over. */
export function CardPreview({ card }: { card: SearchCard }) {
  const [flipped, setFlipped] = useState(false)
  /** Turns the card over, whichever way it was pressed or dragged. */
  const flip = (): void => setFlipped((now) => !now)
  return (
    <div className="[--card-height:18rem] md:[&_article>div]:p-8">
      <FlipCard
        card={{ ...card, passage: "", citations: [] }}
        flipped={flipped}
        hasPrevious={false}
        onFlip={flip}
        onThrow={flip}
      />
      <Button type="button" variant="secondary" size="pill" className="mx-auto mt-5 flex" onClick={flip}>
        Flip
      </Button>
    </div>
  )
}

/** A question with its options. The answer isn't shown, so finding one can't spoil it. */
export function QuestionPreview({ question: { type, question, options, prompts } }: { question: SearchQuestion }) {
  const { setup, ask, after } = splitQuestion(type === "cloze" ? clozeDisplayText(question) : question)
  return (
    <>
      {setup ? <div className={cn("text-[17px]", ask && "mb-5")}>{plainMarkdownRenderer(setup)}</div> : null}
      {ask ? (
        <p className="text-lg leading-snug font-semibold tracking-[-0.01em] break-words md:text-xl md:leading-snug">
          {plainMarkdownRenderer(ask, { inline: true })}
        </p>
      ) : null}
      {after ? <div className="mt-3 text-[17px]">{plainMarkdownRenderer(after)}</div> : null}
      {type === "multiple-answer" ? (
        <p className="mt-1 text-[15px] text-muted-foreground">Choose all that apply.</p>
      ) : null}
      {prompts.length ? (
        <ul className="mt-4.5 grid grid-cols-1 gap-2">
          {prompts.map((prompt, index) => (
            <li key={index} className="px-1 text-base leading-snug font-medium break-words">
              {plainMarkdownRenderer(prompt, { inline: true })}
            </li>
          ))}
        </ul>
      ) : null}
      {options.length ? (
        <ul className="mt-4.5 grid grid-cols-1 gap-2">
          {options.map((option, index) => (
            <li
              key={option.id}
              className={cn(
                answerRowClass(undefined),
                "flex min-h-13 w-full items-center gap-3.5 px-4 py-2.5 text-base leading-snug"
              )}
            >
              {type === "single-choice" || type === "multiple-answer" ? (
                <span aria-hidden="true" className="w-3.5 shrink-0 text-center font-medium text-muted-foreground">
                  {String.fromCharCode(65 + index)}
                </span>
              ) : null}
              <span className="min-w-0 flex-1 break-words">
                {plainMarkdownRenderer(option.text, { inline: true })}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}

/** A chat, from the message that matches, or from its start. */
export function ChatPreview({ chatId, messageId }: { chatId: string; messageId?: string }) {
  const chat = useQuery(api.workspaceChats.transcript, { chatId: chatId as Id<"workspaceChats"> })
  if (chat === undefined) return <PreviewLoading />
  if (!chat) return <PreviewNote>This chat has gone.</PreviewNote>
  const from = Math.max(0, messageId ? chat.messages.findIndex(({ id }) => id === messageId) : 0)
  const messages = chat.messages.slice(from, from + MAX_MESSAGES)
  if (!messages.length) return <PreviewNote>No messages yet</PreviewNote>
  return (
    <div className="flex flex-col gap-6">
      {messages.map((message) =>
        message.role === "user" ? (
          message.content ? (
            <div
              key={message.id}
              className="max-w-[85%] self-end rounded-[18px] bg-muted px-4 py-3 text-base font-medium break-words"
            >
              <Markdown text={message.content} />
            </div>
          ) : null
        ) : (
          <div key={message.id} className="min-w-0">
            <Markdown text={previewMarkdown(message.content)} />
          </div>
        )
      )}
    </div>
  )
}

/** The section of Settings each setting is drawn from. Those with a heading of their own are drawn whole. */
const SETTING_SECTIONS: Record<string, ComponentType<{ app: SearchApp | null }>> = {
  "daily-goal": StudyGoalSettings,
  "daily-reminder": StudyGoalSettings,
  theme: AppearanceSettings,
  "accent-colour": AppearanceSettings,
  navigation: AppearanceSettings,
  panels: AppearanceSettings,
  "project-icons": AppearanceSettings,
  "icons-in-chats": AppearanceSettings,
  "open-links-in-the-app": DesktopLinkSettings,
  updates: AppVersion,
  "beta-updates": AppBetaUpdates,
  "podcast-hosts": AppVoiceSettings,
  narrator: AppVoiceSettings,
  "ai-agents": ProviderConnections,
  "lessons-and-chat": ModelSettingsForm,
  "practice-questions": ModelSettingsForm,
  labs: ModelSettingsForm,
  "finding-sources": ModelSettingsForm,
  "new-chats-start-with": ModelSettingsForm,
}

/** No row's title, so a setting with a section to itself is drawn without the rows of others in that section. */
const NO_ROW = "\u0000"

/** The version this Blitz runs, starting from what its updater last said. */
function AppVersion({ app }: { app: SearchApp | null }) {
  return app?.updates ? <UpdateStatusRow initial={app.updates} /> : <PreviewLoading />
}

/** The Beta updates switch. */
function AppBetaUpdates({ app }: { app: SearchApp | null }) {
  return app ? <UpdateSettings beta={app.beta} /> : <PreviewLoading />
}

/** The voices this Blitz can speak in. */
function AppVoiceSettings({ app }: { app: SearchApp | null }) {
  return app ? <VoiceSettings lifelike={app.speech.lifelike} /> : <PreviewLoading />
}

/** A setting on its own, which works here as it does on the Settings page. */
export function SettingPreview({ id, app }: { id: string; app: SearchApp | null }) {
  const onSettings = usePathname() === "/settings"
  const setting = settingById(id)
  const Section = SETTING_SECTIONS[id]
  if (!setting || !Section) return <PreviewNote>This setting isn’t in this copy of Blitz.</PreviewNote>
  return (
    <div
      data-setting-preview={setting.headingId ?? "row"}
      // The section's own name is in the header, and what belongs to its other settings is left out.
      className={cn(
        "[&_[data-section-heading]]:hidden [&_section]:mt-0",
        !setting.headingId &&
          "[&_[role=radiogroup][aria-labelledby=daily-goal-heading]]:hidden [&_section:not(:has([data-setting]))]:hidden [&_section>p:not([role]):not([aria-live])]:hidden",
        id === "podcast-hosts" && "[&_section[aria-labelledby=audiobooks-heading]]:hidden"
      )}
      onClickCapture={(event) => {
        // With Settings open behind, a label here would press the control there, which has the same ID.
        if (onSettings && event.target instanceof Element && event.target.closest("label[for]")) event.preventDefault()
      }}
    >
      {/* The version's own row is named after the version, so it is let through. */}
      <OnlySetting value={id === "updates" ? null : setting.headingId ? NO_ROW : setting.title}>
        <Section app={app} />
      </OnlySetting>
    </div>
  )
}

/** One section of the guide. */
export function GuidePreview({ id, app }: { id: string; app: SearchApp | null }) {
  const section = app?.guide.find((item) => item.id === id)
  if (!section) return <PreviewNote>This part of the guide has gone.</PreviewNote>
  return (
    <div className="[&_article]:mt-0 [&_article>div>:first-child]:mt-0!">
      <GuideText text={section.text} />
    </div>
  )
}

/** The message that asking would send, or start. */
export function AskPreview({ ask }: { ask: SearchAsk }) {
  return (
    <p className="ml-auto w-fit max-w-[88%] rounded-[18px] bg-muted px-4 py-3 text-[17px] leading-[1.6] font-medium break-words">
      {mentionedText(ask.text.trim(), ask.mentions)}
    </p>
  )
}

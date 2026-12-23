/** Writes and tidies text to be spoken, and spells it the way each voice reads it best. */
import { pronounce } from "voice-engines/text"

import { isLifelike, type VoiceId } from "./voices.ts"

/** Shared writing rules for audiobook and podcast scripts. */
export const SPOKEN_AUDIO_GUIDANCE =
  'Write the text in ordinary spelling, with complete sentences and natural transitions. Keep words, technical terms, names, and acronyms in their normal written form. The speech engine handles pronunciation. Do not add phonetic respellings, syllable breaks, or pronunciation guides, even for unfamiliar terms. Skip page and slide numbers, repeated headings, QR codes, access instructions, raw URLs, and meaningless identifier strings. Keep meaningful numbers and source facts. Spell "vs" as "versus" in the text. Some PDFs extract "AI" as "Al" with a lowercase L; correct that only when the context means artificial intelligence, and keep real names unchanged. Describe a table, diagram, or image briefly only when supplied text, a caption, or alt text establishes what it shows. Do not guess unseen visual details.'

/** Turns Markdown headings into sentences of their own, since a voice makes up a word for "##". */
export function headingsAsSentences(text: string): string {
  return text
    .replace(/^[ \t]*#{1,6}[ \t]+(.*\S)[ \t]*$/gm, (_, heading: string) =>
      /[.!?:]$/.test(heading) ? heading : `${heading}.`
    )
    .replace(/(?<=\s)#{2,6}\s+/g, "")
}

/** Tidies text into one line to be spoken, in its normal spelling. */
export function spokenAudioText(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/**
 * Spells text the way a voice reads it best. Kokoro needs the package's checked list of abbreviations
 * respelt; the lifelike voices read them as written, and stumble over the respellings. Model-generated
 * respellings aren't used: they split familiar words into separately spoken syllables.
 */
export function textForVoice(text: string, voiceId: VoiceId): string {
  return isLifelike(voiceId) ? text : pronounce(text)
}

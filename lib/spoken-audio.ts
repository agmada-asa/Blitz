/** Keeps readable audio scripts separate from the words sent to Kokoro. */
import { pronounce } from "voice-engines/text"

/** Shared writing rules for audiobook and podcast scripts. */
export const SPOKEN_AUDIO_GUIDANCE =
  'Write the text in ordinary spelling, with complete sentences and natural transitions. Keep words, technical terms, names, and acronyms in their normal written form. The speech engine handles pronunciation. Do not add phonetic respellings, syllable breaks, or pronunciation guides, even for unfamiliar terms. Skip page and slide numbers, repeated headings, QR codes, access instructions, raw URLs, and meaningless identifier strings. Keep meaningful numbers and source facts. Spell "vs" as "versus" in the text. Some PDFs extract "AI" as "Al" with a lowercase L; correct that only when the context means artificial intelligence, and keep real names unchanged. Describe a table, diagram, or image briefly only when supplied text, a caption, or alt text establishes what it shows. Do not guess unseen visual details.'

/**
 * Prepares normal words for Kokoro, respelling only the package's checked list of abbreviations.
 * Model-generated respellings aren't used: they split familiar words into separately spoken syllables.
 */
export function spokenAudioText(text: string): string {
  return pronounce(text).replace(/\s+/g, " ").trim()
}

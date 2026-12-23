/** Defines the Kokoro voices offered in settings and validates saved voice IDs. */

/** Stable voice identifiers supported by the local Kokoro runtime. */
export const VOICE_IDS = [
  "af_heart",
  "af_bella",
  "af_nicole",
  "am_fenrir",
  "am_puck",
] as const

/** Voice identifier accepted by the speech endpoint and saved audio settings. */
export type VoiceId = (typeof VOICE_IDS)[number]

/** Metadata used to present a Kokoro voice and its short listening preview. */
export const VOICES: ReadonlyArray<{
  id: VoiceId
  name: string
  description: string
}> = [
  { id: "af_heart", name: "Heart", description: "Warm and expressive" },
  { id: "af_bella", name: "Bella", description: "Bright and clear" },
  { id: "af_nicole", name: "Nicole", description: "Calm and measured" },
  { id: "am_fenrir", name: "Fenrir", description: "Low and steady" },
  { id: "am_puck", name: "Puck", description: "Lively and conversational" },
]

/** The voice used for everything until the learner chooses others. */
export const DEFAULT_VOICE: VoiceId = "af_heart"

/** The learner's saved voices. */
export type AudioVoices = {
  /** One or two podcast hosts, in the order they speak. */
  voiceIds: VoiceId[]
  /** Reads audiobooks, lessons and chat replies. */
  narratorVoiceId: VoiceId
}

/**
 * Fills in what has not been chosen yet. Without a narrator the first host
 * reads aloud, as it did before the two could differ.
 * @param saved The stored choices, or null before any are saved.
 */
export function resolveAudioVoices(
  saved: { voiceIds: VoiceId[]; narratorVoiceId?: VoiceId } | null
): AudioVoices {
  const voiceIds = validateVoiceIds(saved?.voiceIds ?? [DEFAULT_VOICE])
  return { voiceIds, narratorVoiceId: saved?.narratorVoiceId ?? voiceIds[0] }
}

/** Checks whether an untrusted value is one of the supported Kokoro voice IDs. */
export function isVoiceId(value: unknown): value is VoiceId {
  return (
    typeof value === "string" &&
    (VOICE_IDS as readonly string[]).includes(value)
  )
}

/** Validates that one or two unique Kokoro voices are selected, preserving order. */
export function validateVoiceIds(value: unknown): VoiceId[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 2 ||
    !value.every(isVoiceId) ||
    new Set(value).size !== value.length
  ) {
    throw new Error("Choose one or two different Kokoro voices.")
  }
  return [...value]
}

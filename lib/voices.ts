/** Defines the voices offered in settings and validates saved voice IDs. */

/** The voices that sound most like a person. Chatterbox speaks them, only on Apple silicon Macs. */
const LIFELIKE_VOICE_IDS = ["young", "american"] as const

/** Every voice's stable identifier. Kokoro speaks the ones that aren't lifelike. */
export const VOICE_IDS = [
  "af_heart",
  "af_bella",
  "af_nicole",
  "am_fenrir",
  "am_puck",
  ...LIFELIKE_VOICE_IDS,
] as const

/** Voice identifier accepted by the speech endpoint and saved audio settings. */
export type VoiceId = (typeof VOICE_IDS)[number]

/** One of the lifelike voices. */
export type LifelikeVoiceId = (typeof LIFELIKE_VOICE_IDS)[number]

/** Metadata used to present a voice and its short listening preview. */
export const VOICES: ReadonlyArray<{
  id: VoiceId
  name: string
  description: string
}> = [
  { id: "young", name: "Young", description: "English and upbeat" },
  { id: "american", name: "American", description: "Deep and unhurried" },
  { id: "af_heart", name: "Heart", description: "Warm and expressive" },
  { id: "af_bella", name: "Bella", description: "Bright and clear" },
  { id: "af_nicole", name: "Nicole", description: "Calm and measured" },
  { id: "am_fenrir", name: "Fenrir", description: "Low and steady" },
  { id: "am_puck", name: "Puck", description: "Lively and conversational" },
]

/** The voice used for everything until the learner chooses others, and wherever a lifelike one can't speak. */
export const DEFAULT_VOICE = "af_heart" satisfies VoiceId

/** Response header naming the voice that spoke, which isn't the one asked for while that one downloads. */
export const SPOKEN_VOICE_HEADER = "x-spoken-voice"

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

/** Checks whether an untrusted value is one of the supported voice IDs. */
export function isVoiceId(value: unknown): value is VoiceId {
  return (
    typeof value === "string" &&
    (VOICE_IDS as readonly string[]).includes(value)
  )
}

/** Whether a voice is one of the lifelike ones, which need Chatterbox. */
export function isLifelike(voiceId: VoiceId): voiceId is LifelikeVoiceId {
  return (LIFELIKE_VOICE_IDS as readonly string[]).includes(voiceId)
}

/** Validates that one or two unique voices are selected, preserving order. */
export function validateVoiceIds(value: unknown): VoiceId[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 2 ||
    !value.every(isVoiceId) ||
    new Set(value).size !== value.length
  ) {
    throw new Error("Choose one or two different voices.")
  }
  return [...value]
}

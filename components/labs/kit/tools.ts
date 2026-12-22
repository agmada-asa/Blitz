/** The lab kit's plain helper functions: random order, number and text comparison, and notes. */
import { isChecking } from "./runtime"

/** Returns repeatable random numbers from 0 to 1 (mulberry32). */
export function random(seed: number): () => number {
  let state = Math.trunc(seed) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = state
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

/** Shuffles a copy of a list, repeatably when given a seed. */
export function shuffle<T>(items: readonly T[], seed?: number): T[] {
  const next = seed === undefined ? Math.random : random(seed)
  const copy = [...items]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(next() * (index + 1))
    ;[copy[index], copy[other]] = [copy[other], copy[index]]
  }
  return copy
}

/** Keeps a number inside a range. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Writes a number with thousands separators, a true minus sign and few decimals. */
export function formatNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return "–"
  return value.toLocaleString("en-GB", { maximumFractionDigits: digits }).replace("-", "−")
}

/** Writes an amount of money: whole when it is whole, otherwise to the penny, with any minus before the symbol. */
export function formatMoney(value: number, symbol = "£"): string {
  if (!Number.isFinite(value)) return "–"
  const pence = Math.round(Math.abs(value) * 100)
  const digits = pence % 100 ? 2 : 0
  const amount = (pence / 100).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits })
  return `${value < 0 && pence ? "−" : ""}${symbol}${amount}`
}

/** Reduces a short answer to what matters for comparing it. */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+\-*/=.%]+/gu, " ")
    .replace(/\.(?=\s|$)/g, "")
    .trim()
}

/** Whether two short answers match apart from case, accents, punctuation and spacing. */
export function sameText(a: string, b: string): boolean {
  return plain(a) === plain(b)
}

/** Semitones from C for each note letter. */
const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** Returns a note's frequency from a name such as "C#5", or the number given. */
function frequencyOf(note: number | string): number {
  if (typeof note === "number") return note
  const match = /^([A-Ga-g])([#♯b♭]?)(-?\d)$/.exec(note.trim())
  if (!match) return Number.NaN
  const accidental = "#♯".includes(match[2]) && match[2] ? 1 : match[2] ? -1 : 0
  const midi = SEMITONES[match[1].toUpperCase()] + accidental + (Number(match[3]) + 1) * 12
  return 440 * 2 ** ((midi - 69) / 12)
}

/** Made on the first note, since browsers only allow sound after a press. */
let audio: AudioContext | undefined

/** Plays one note, with a short fade at each end so it doesn't click. Silent while a lab is being checked. */
export function playNote(
  note: number | string,
  options: { seconds?: number; after?: number; wave?: OscillatorType; volume?: number } = {}
): void {
  const frequency = frequencyOf(note)
  if (isChecking || !(frequency > 0)) return
  audio ??= new AudioContext()
  void audio.resume()
  const { seconds = 0.6, after = 0, wave = "triangle", volume = 0.25 } = options
  const start = audio.currentTime + after + 0.01
  const end = start + clamp(seconds, 0.03, 20)
  const oscillator = audio.createOscillator()
  const gain = audio.createGain()
  oscillator.type = wave
  oscillator.frequency.value = frequency
  gain.gain.setValueAtTime(0, start)
  gain.gain.linearRampToValueAtTime(clamp(volume, 0, 0.6), start + 0.015)
  gain.gain.setValueAtTime(clamp(volume, 0, 0.6), Math.max(start + 0.015, end - 0.08))
  gain.gain.linearRampToValueAtTime(0, end)
  oscillator.connect(gain).connect(audio.destination)
  oscillator.start(start)
  oscillator.stop(end)
}

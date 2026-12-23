/** Verifies readable scripts become predictable input for each local voice. */

import assert from "node:assert/strict"
import test from "node:test"

import { headingsAsSentences, spokenAudioText, textForVoice } from "../lib/spoken-audio.ts"

test("writes common abbreviations phonetically without changing names", () => {
  assert.equal(
    textForVoice("Al Capone discussed AI vs. ML vs LLMs.", "af_heart"),
    "Al Capone discussed eigh eye versus em ell versus ell ell ems."
  )
})

test("gives the lifelike voices the words as they're written", () => {
  const text = "Al Capone discussed AI and LLMs."
  assert.equal(textForVoice(text, "young"), text)
  assert.equal(textForVoice(text, "american"), text)
})

test("leaves ordinary words, technical terms, and names for the speech engine", () => {
  const text =
    "Registers store binary data. The processor uses an interface and instruction set architecture. Dr. Ng met the Xenora team."
  assert.equal(textForVoice(text, "am_puck"), text)
})

test("matches checked abbreviations as whole terms without changing nearby words", () => {
  assert.equal(
    textForVoice(
      "RAIL AIs LLMstack HTML Al Capone. AI, ML; LLM and LLMs vs. syntax.",
      "af_heart"
    ),
    "RAIL AIs LLMstack HTML Al Capone. eigh eye, em ell; ell ell em and ell ell ems versus syntax."
  )
})

test("reads a Markdown heading as a sentence, without its marks", () => {
  assert.equal(
    headingsAsSentences("## Delay\n\nA packet waits in C# and queue #3.\n### Why?\nIt does. ## Layers Protocols stack."),
    "Delay.\n\nA packet waits in C# and queue #3.\nWhy?\nIt does. Layers Protocols stack."
  )
})

test("normalizes whitespace while keeping punctuation and normal spelling", () => {
  assert.equal(
    spokenAudioText("  Verification.\n\nBinary  arithmetic and\talgorithms.  "),
    "Verification. Binary arithmetic and algorithms."
  )
})

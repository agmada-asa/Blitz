/**
 * What the computer running Blitz can do with speech. Read while the server runs, never while it's
 * built: the Mac app for Intel can be built on an Apple silicon Mac.
 */

import { platform } from "node:os"

import { Chatterbox, Recognizer } from "voice-engines"

/** Whether it can hear: dictation, Talk and voice lessons. The models need an Apple silicon Mac. */
export const canListen = Recognizer.supported

/** Whether it can speak: read aloud, podcasts and audiobooks. Blitz hasn't been tried with it on Windows. */
export const canSpeak = platform() !== "win32"

/** Whether it can speak in the lifelike voices, whose model needs an Apple silicon Mac too. */
export const canSpeakLifelike = Chatterbox.supported

"use client"

/** Fetches a file's original and reads it, for the views that draw it in the browser. */

import { useCallback, useEffect, useState } from "react"

/** A failure whose message is written for the learner. Any other error gets a general one. */
export class ViewerError extends Error {}

/** A file as far as it has got. */
export type LoadedFile<Value> = { value?: Value; error?: string; retry: () => void }

/** Lets go of what was read, such as the addresses of its pictures. */
type Disposable = { dispose?: () => void }

/**
 * Loads a file once it is shown, and again when its address changes.
 * @param url The route serving it.
 * @param read Turns its bytes into what is drawn. Keep it the same between renders.
 */
export function useFile<Value>(url: string, read: (bytes: Uint8Array) => Value | Promise<Value>): LoadedFile<Value> {
  const [attempt, setAttempt] = useState(0)
  // Results go with a file and an attempt, so a new file or another try shows loading.
  const key = `${attempt}:${url}`
  const [loaded, setLoaded] = useState<{ key: string; value?: Value; error?: string }>()

  useEffect(() => {
    const requests = new AbortController()
    let value: Value | undefined
    /** Fetches the file and reads it. */
    async function load(): Promise<void> {
      const response = await fetch(url, { signal: requests.signal })
      if (!response.ok) throw new ViewerError("This file is no longer where Blitz saved it.")
      const read_ = await read(new Uint8Array(await response.arrayBuffer()))
      if (requests.signal.aborted) return (read_ as Disposable).dispose?.()
      value = read_
      setLoaded({ key, value })
    }
    load().catch((error: unknown) => {
      if (requests.signal.aborted) return
      setLoaded({ key, error: error instanceof ViewerError ? error.message : "This file could not be shown." })
    })
    return () => {
      requests.abort()
      ;(value as Disposable | undefined)?.dispose?.()
    }
  }, [url, key, read])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  return loaded?.key === key ? { value: loaded.value, error: loaded.error, retry } : { retry }
}

/** Reads a file's bytes as text. It is taken to be UTF-8 unless it says otherwise at the start. */
export function readText(bytes: Uint8Array): string {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8"
  try {
    return new TextDecoder(encoding, { fatal: encoding === "utf-8" }).decode(bytes)
  } catch {
    // Older spreadsheets save text in the alphabet of the computer they were on.
    return new TextDecoder("windows-1252").decode(bytes)
  }
}

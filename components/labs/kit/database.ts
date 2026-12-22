/**
 * A real SQL database inside a lab: SQLite compiled to WebAssembly, held in
 * the frame's memory. It never touches the learner's disk, and is gone when
 * the lab closes.
 *
 * Blitz adds SQLite's script to a lab's document only when its code uses one
 * of these, since it is far larger than the rest of the kit.
 */
import { useCallback, useEffect, useRef, useState } from "react"

import type { QueryResult } from "@/lib/labs/api"

/** The parts of sql.js used here. */
type SqlValue = string | number | null | Uint8Array
type Statement = {
  step: () => boolean
  get: () => SqlValue[]
  getColumnNames: () => string[]
  free: () => void
}
type SqlDatabase = {
  run: (sql: string) => unknown
  iterateStatements: (sql: string) => Iterable<Statement>
  exec: (sql: string) => { values: SqlValue[][] }[]
  getRowsModified: () => number
  close: () => void
}
type SqlModule = { Database: new () => SqlDatabase }

/** Most rows returned from one query, so a runaway join can't fill the page. */
const MAX_ROWS = 500

/** SQLite, started once per frame. */
let engine: Promise<SqlModule> | undefined

/** Starts SQLite from the script Blitz added to the document. */
function loadEngine(): Promise<SqlModule> {
  const start = (window as unknown as { initSqlJs?: () => Promise<SqlModule> }).initSqlJs
  if (!start) return Promise.reject(new Error("The database could not be loaded"))
  return (engine ??= start())
}

/** Returns how many rows have been changed since the database was opened. */
function totalChanges(database: SqlDatabase): number {
  return Number(database.exec("SELECT total_changes()")[0]?.values[0]?.[0] ?? 0)
}

/** Runs every statement in some SQL and returns the last one's rows. */
function query(database: SqlDatabase, sql: string): QueryResult {
  let result: QueryResult = { columns: [], rows: [], changed: 0 }
  try {
    for (const statement of database.iterateStatements(sql)) {
      const before = totalChanges(database)
      const rows: QueryResult["rows"] = []
      const columns = statement.getColumnNames()
      while (rows.length < MAX_ROWS && statement.step())
        rows.push(statement.get().map((value) => (value instanceof Uint8Array ? `${value.length} bytes` : value)))
      statement.free()
      // SQLite remembers the last count, so it only means something when this statement changed rows.
      result = { columns, rows, changed: totalChanges(database) > before ? database.getRowsModified() : 0 }
    }
    return result
  } catch (error) {
    return { columns: [], rows: [], changed: 0, error: error instanceof Error ? error.message : String(error) }
  }
}

/** See `openDatabase` in `lib/labs/api.d.ts`. */
export async function openDatabase(setup: string) {
  const { Database } = await loadEngine()
  const database = new Database()
  database.run(setup)
  return { run: (sql: string) => query(database, sql), close: () => database.close() }
}

/** See `useDatabase` in `lib/labs/api.d.ts`. */
export function useDatabase(setup: string) {
  const database = useRef<Awaited<ReturnType<typeof openDatabase>> | null>(null)
  const [ready, setReady] = useState(false)
  const [failure, setFailure] = useState<Error>()
  const [round, setRound] = useState(0)
  useEffect(() => {
    let active = true
    openDatabase(setup).then(
      (opened) => {
        if (!active) return opened.close()
        database.current?.close()
        database.current = opened
        setReady(true)
      },
      (error: unknown) => active && setFailure(error instanceof Error ? error : new Error(String(error)))
    )
    return () => {
      active = false
    }
  }, [setup, round])
  // Setup SQL that doesn't run is a fault in the lab, so it stops like any other.
  if (failure) throw failure
  const run = useCallback(
    (sql: string): QueryResult =>
      database.current?.run(sql) ?? { columns: [], rows: [], changed: 0, error: "The database is still starting" },
    []
  )
  const reset = useCallback(() => setRound((now) => now + 1), [])
  return { ready, run, reset }
}

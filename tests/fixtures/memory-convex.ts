/**
 * Runs Convex functions without a deployment: an in-memory database, and the
 * functions of a module as plain handlers.
 */
import assert from "node:assert/strict"

type Row = { _id: string; _creationTime: number; table: string; [field: string]: unknown }
export type Handler = (ctx: unknown, args: Record<string, unknown>) => Promise<unknown>
type Range = { field: string; test: (value: unknown) => boolean }

/** An in-memory stand-in for Convex's database, with the index ranges these tests use. */
export class MemoryDb {
  rows = new Map<string, Row>()
  next = 0

  /** Finds a row, as it is now: changing it later doesn't change what was read. */
  async get(id: string) {
    const row = this.rows.get(id)
    return row ? { ...row } : null
  }

  /** Adds a row. */
  async insert(table: string, fields: Record<string, unknown>) {
    const _id = `${table}:${this.next++}`
    this.rows.set(_id, { _id, _creationTime: this.next, table, ...fields })
    return _id
  }

  /** Changes a row, dropping fields set to undefined as Convex does. */
  async patch(id: string, fields: Record<string, unknown>) {
    const row = this.rows.get(id)
    assert.ok(row, `Patch of missing ${id}`)
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) delete row[field]
      else row[field] = value
    }
  }

  /** Removes a row. */
  async delete(id: string) {
    assert.ok(this.rows.delete(id), `Delete of missing ${id}`)
  }

  /** Lists a table. */
  table(table: string) {
    return [...this.rows.values()].filter((row) => row.table === table)
  }

  /** Starts a read. Rows come in the order of the index's last field when it is a time or an order. */
  query(table: string) {
    const ranges: Range[] = []
    let by = "_creationTime"
    let backwards = false
    const read = () => {
      const found = this.table(table).filter((row) => ranges.every(({ field, test }) => test(row[field])))
      found.sort((a, b) => Number(a[by] ?? 0) - Number(b[by] ?? 0) || a._creationTime - b._creationTime)
      return backwards ? found.reverse() : found
    }
    const q = Object.fromEntries(
      (["eq", "gt", "gte", "lt", "lte"] as const).map((name) => [
        name,
        (field: string, value: never) => {
          const compare = {
            eq: (a: never) => a === value,
            gt: (a: never) => a > value,
            gte: (a: never) => a >= value,
            lt: (a: never) => a < value,
            lte: (a: never) => a <= value,
          }
          ranges.push({ field, test: compare[name] as (value: unknown) => boolean })
          return q
        },
      ])
    )
    const cursor = {
      withIndex: (name: string, build?: (range: unknown) => unknown) => {
        by = ["createdAt", "updatedAt", "startedAt", "order", "ordinal"].find((field) => name.endsWith(field)) ?? by
        build?.(q)
        return cursor
      },
      order: (direction: string) => {
        backwards = direction === "desc"
        return cursor
      },
      collect: async () => read(),
      take: async (count: number) => read().slice(0, count),
      first: async () => read()[0] ?? null,
      unique: async () => read()[0] ?? null,
      async *[Symbol.asyncIterator]() {
        yield* read()
      },
    }
    return cursor
  }
}

/**
 * Loads Convex modules, which import each other without extensions.
 * @param names Files in `convex/`, without their extension.
 */
export async function loadConvex<Name extends string>(
  ...names: Name[]
): Promise<Record<Name, Record<string, Handler>>> {
  type Next = (specifier: string, context: unknown) => { url: string }
  const { registerHooks } = (await import("node:module")) as unknown as {
    registerHooks: (hooks: { resolve: (specifier: string, context: unknown, next: Next) => { url: string } }) => {
      deregister: () => void
    }
  }
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context)
      } catch (error) {
        if (specifier.startsWith("."))
          for (const suffix of [".js", ".ts"])
            try {
              return next(specifier + suffix, context)
            } catch {
              // Try the next extension.
            }
        throw error
      }
    },
  })
  try {
    /** Loads a module's functions as plain handlers. */
    const handlers = async (path: string) => {
      const loaded = (await import(path)) as Record<string, { _handler?: Handler }>
      return Object.fromEntries(
        Object.entries(loaded).flatMap(([name, fn]) => (fn?._handler ? [[name, fn._handler]] : []))
      ) as Record<string, Handler>
    }
    const loaded: Record<string, Record<string, Handler>> = {}
    for (const name of names) loaded[name] = await handlers(`../../convex/${name}.ts`)
    return loaded as Record<Name, Record<string, Handler>>
  } finally {
    hooks.deregister()
  }
}

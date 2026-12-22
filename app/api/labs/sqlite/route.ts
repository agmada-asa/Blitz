/**
 * Serves SQLite for labs that use a database: the sql.js package's one-file
 * build, which carries its WebAssembly inside, since a lab's frame can load
 * nothing. Read from the installed package, so no copy sits in the repository.
 */
import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { labError } from "@/lib/server/labs/request"

/** Uses Node.js to read the package from disk. */
export const runtime = "nodejs"

/** Returns the script. */
export async function GET(): Promise<Response> {
  try {
    const script = await readFile(join(process.cwd(), "node_modules", "sql.js", "dist", "sql-wasm-inline.js"), "utf8")
    return new Response(script, {
      headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "private, max-age=3600" },
    })
  } catch {
    return labError("The database could not be loaded", 503)
  }
}

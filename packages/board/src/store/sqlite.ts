import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { sqlite as a2Sqlite } from 'experimental-a2/store-sqlite'
import { sqliteDb } from './sqlite-db.ts'
import { sqlTables } from './sql.ts'
import type { BoardStore } from './types.ts'

/**
 * Keeps the file at `path` for its owner alone, creating it if it's missing. SQLite gives the
 * `-wal` and `-shm` files it creates the file's own mode; ones already there are set too.
 */
function ownerOnly(path: string) {
  mkdirSync(dirname(resolve(/* turbopackIgnore: true */ path)), { recursive: true })
  closeSync(openSync(path, 'a', 0o600))
  for (const file of [path, `${path}-wal`, `${path}-shm`]) {
    try {
      chmodSync(file, 0o600)
    } catch {
      // Missing, or another account's file.
    }
  }
}

/**
 * A local board in one SQLite file, its log and board's tables side by side. It
 * creates its tables when it opens, and a serverless function, whose files are
 * read-only, can't open it. The file is its owner's alone to read and write.
 */
export function sqlite(options: { path: string }): BoardStore {
  const { path } = options
  ownerOnly(path)
  // A2's store first: it creates the file and switches it to WAL, which the second handle needs.
  const log = a2Sqlite({ path })
  let tables: ReturnType<typeof sqlTables>
  try {
    tables = sqlTables(sqliteDb(path))
  } catch (error) {
    // The log's handle is open already: a store that didn't open holds nothing.
    log.close()
    throw error
  }
  return {
    log,
    tables,
    async close() {
      await tables.close()
      log.close()
    },
  }
}

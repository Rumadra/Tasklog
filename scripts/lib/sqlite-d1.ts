/** The synchronous statement API that `node:sqlite` and `better-sqlite3` share. */
export interface SqliteHandle {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
}

/**
 * Wraps a local SQLite handle in the part of the D1 API the server code calls
 * (`prepare().bind().first()/all()/run()`), so seeding and tests can run that code in plain Node.
 */
export function sqliteAsD1(sqlite: SqliteHandle): D1Database {
  function wrapStatement(sql: string, boundParams: unknown[] = []) {
    return {
      bind(...params: unknown[]) {
        return wrapStatement(
          sql,
          params.map((p) => (p === undefined ? null : p))
        );
      },
      async first(colName?: string) {
        const row = sqlite.prepare(sql).get(...boundParams) as Record<string, unknown> | undefined;
        if (!row) return null;
        return colName ? row[colName] : { ...row };
      },
      async all() {
        const rows = (sqlite.prepare(sql).all(...boundParams) as Record<string, unknown>[]).map((r) => ({ ...r }));
        return { results: rows, success: true };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...boundParams);
        return {
          success: true,
          meta: {
            changes: Number(info.changes || 0),
            last_row_id: Number(info.lastInsertRowid || 0),
          },
        };
      },
    };
  }

  const d1 = {
    prepare(sql: string) {
      return wrapStatement(sql, []);
    },
  };
  // Only the methods above exist; the cast is what lets server code typed against D1 accept it.
  return d1 as unknown as D1Database;
}

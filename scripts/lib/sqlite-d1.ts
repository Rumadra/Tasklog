/** The synchronous statement API that `node:sqlite` and `better-sqlite3` share. */
export interface SqliteHandle {
  prepare(sql: string): {
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
    run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  };
}

/** D1 refuses a statement with more bound parameters than this. SQLite itself takes thousands, so the wrapper enforces it. */
const D1_MAX_BOUND_PARAMETERS = 100;

const RETURNS_ROWS = /^\s*(SELECT|WITH|PRAGMA|EXPLAIN)\b|\bRETURNING\b/i;

/**
 * Wraps a local SQLite handle in the part of the D1 API the server code calls
 * (`prepare().bind().first()/all()/run()` and `batch()`), so seeding and tests can run that code in plain Node.
 */
export function sqliteAsD1(sqlite: SqliteHandle): D1Database {
  function runSync(sql: string, boundParams: unknown[]) {
    const stmt = sqlite.prepare(sql);
    if (RETURNS_ROWS.test(sql)) {
      const results = (stmt.all(...boundParams) as Record<string, unknown>[]).map((r) => ({ ...r }));
      return { results, success: true, meta: { changes: 0, last_row_id: 0 } };
    }
    const info = stmt.run(...boundParams);
    return {
      results: [],
      success: true,
      meta: {
        changes: Number(info.changes || 0),
        last_row_id: Number(info.lastInsertRowid || 0),
      },
    };
  }

  function wrapStatement(sql: string, boundParams: unknown[] = []) {
    return {
      bind(...params: unknown[]) {
        if (params.length > D1_MAX_BOUND_PARAMETERS) {
          throw new Error(`D1_ERROR: too many SQL variables: ${params.length} bound, D1 allows ${D1_MAX_BOUND_PARAMETERS}`);
        }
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
      _execSync: () => runSync(sql, boundParams),
    };
  }

  const d1 = {
    prepare(sql: string) {
      return wrapStatement(sql, []);
    },
    async batch(statements: Array<{ _execSync?: () => unknown }>) {
      sqlite.prepare('BEGIN').run();
      try {
        const out = statements.map((s) => {
          if (typeof s._execSync !== 'function') throw new Error('Invalid statement passed to D1 batch()');
          return s._execSync();
        });
        sqlite.prepare('COMMIT').run();
        return out;
      } catch (err) {
        try {
          sqlite.prepare('ROLLBACK').run();
        } catch (rollbackErr) {
          console.error('SQLite rollback failed:', rollbackErr);
        }
        throw err;
      }
    },
  };
  // Only the methods above exist; the cast is what lets server code typed against D1 accept it.
  return d1 as unknown as D1Database;
}

// A D1-compatible database backed by Node's built-in SQLite, created from the real
// migrations in drizzle/. Route and storage tests run the app's actual SQL against it.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = new URL("../../drizzle/", import.meta.url);

export function createD1() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(MIGRATIONS).filter(name => name.endsWith(".sql")).sort()) {
    for (const statement of readFileSync(new URL(file, MIGRATIONS), "utf8").split("--> statement-breakpoint")) {
      if (statement.trim()) sqlite.exec(statement);
    }
  }

  const returnsRows = sql => /^\s*(select|with|pragma)\b/i.test(sql) || /\breturning\b/i.test(sql);

  function statement(sql, params = []) {
    const rows = () => {
      const prepared = sqlite.prepare(sql);
      if (returnsRows(sql)) return prepared.all(...params);
      prepared.run(...params);
      return [];
    };
    return {
      bind: (...values) => statement(sql, values),
      async first(column) {
        const row = rows()[0];
        if (!row) return null;
        return column ? row[column] : row;
      },
      async all() {
        return { results: rows(), success: true, meta: {} };
      },
      async raw() {
        return rows().map(row => Object.values(row));
      },
      async run() {
        if (returnsRows(sql)) return { results: rows(), success: true, meta: {} };
        const info = sqlite.prepare(sql).run(...params);
        return { results: [], success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
      },
    };
  }

  return {
    prepare: sql => statement(sql),
    async batch(statements) {
      const results = [];
      for (const item of statements) results.push(await item.all());
      return results;
    },
    async exec(sql) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    /** Direct access for assertions about what is stored at rest. */
    sqlite,
  };
}

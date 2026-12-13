import type { Sql } from 'postgres';

export type SqlCall = { strings: readonly string[]; values: unknown[] };

export function recordingSql(): { sql: Sql; calls: SqlCall[] } {
  const calls: SqlCall[] = [];
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ strings: [...strings], values });
    return Promise.resolve([]);
  };
  const sql = Object.assign(tag, {
    json: (value: unknown) => value,
    begin: async (fn: (tx: unknown) => unknown) => fn(sql),
  });
  return { sql: sql as Sql, calls };
}

export function limitsOf(calls: SqlCall[]): unknown[] {
  return calls.flatMap((call) => call.values.filter((_, i) => /\bLIMIT\s*$/i.test(call.strings[i] ?? '')));
}

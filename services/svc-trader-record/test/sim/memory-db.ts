/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { readdirSync, readFileSync } from 'node:fs';

/**
 * The tables of this service without a Postgres: enough of SQL for the statements that lead to a record, with the keys of the real
 * migration. A statement it does not know stops the test, so a new one cannot go by unnoticed. The server tests run the same statements
 * on a real Postgres.
 */
type Row = Record<string, unknown>;
interface Table {
  readonly key: readonly string[];
  readonly rows: Map<string, Row>;
}

const DRIZZLE = new URL('../../drizzle/', import.meta.url);
/** Of the later ones only new tables and new names of columns matter here. */
const DDL = readdirSync(DRIZZLE)
  .sort()
  .map((name) => readFileSync(new URL(name, DRIZZLE), 'utf8'))
  .join('\n');

/** Something this test has no answer to. It is never the service's fault, and stops the test. */
export class Unknown extends Error {}

class Rows {
  constructor(readonly list: readonly Row[]) {}
}
const flat = (text: string): string => text.replaceAll(/\s+/g, ' ').trim();
/** Amounts come back from Postgres as text, and times as whole numbers. Compared by what they are worth. */
const plain = (value: unknown): unknown =>
  typeof value === 'bigint'
    ? Number(value)
    : typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value) && value.length < 16
      ? Number(value)
      : value;
const splitOn = (text: string, by: RegExp): string[] => {
  const parts: string[] = [];
  let [depth, from] = [0, 0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (depth === 0) {
      const found = by.exec(text.slice(i));
      if (found?.index === 0) {
        parts.push(text.slice(from, i));
        i += found[0].length - 1;
        from = i + 1;
      }
    }
  }
  return [...parts, text.slice(from)].map((part) => part.trim());
};

export class MemoryDb {
  readonly tables = new Map<string, Table>();
  readonly sql: any;

  constructor(private readonly now: () => number) {
    for (const [, name, body] of DDL.matchAll(/CREATE TABLE trader_record\.(\w+) \(\n([\s\S]*?)\n\);/g)) {
      const key = /PRIMARY KEY \(([^)]*)\)/.exec(body!)?.[1]?.split(', ') ?? [/^\s*(\w+) .*PRIMARY KEY/m.exec(body!)![1]!];
      this.tables.set(name!, { key, rows: new Map() });
    }
    for (const [, name, from, to] of DDL.matchAll(/ALTER TABLE trader_record\.(\w+) RENAME COLUMN (\w+) TO (\w+);/g)) {
      const { key, rows } = this.tables.get(name!)!;
      this.tables.set(name!, { key: key.map((column) => (column === from ? to! : column)), rows });
    }
    const tag = (first: any, ...values: unknown[]): unknown => {
      if (first?.raw === undefined) return new Rows(first as Row[]);
      const text = flat((first as string[]).reduce((all, part, i) => `${all}${part}${i < values.length ? `$${i + 1}` : ''}`, ''));
      // As with a real one, nothing happens before the next turn, and an error comes out of the promise.
      return Promise.resolve().then(() => this.run(text, values));
    };
    this.sql = Object.assign(tag, {
      json: (value: unknown) => structuredClone(value),
      begin: async (work: (tx: unknown) => Promise<unknown>) => {
        const before = new Map([...this.tables].map(([name, { rows }]) => [name, new Map(rows)]));
        try {
          return await work(this.sql);
        } catch (err) {
          for (const [name, rows] of before) (this.tables.get(name) as { rows: Map<string, Row> }).rows = rows;
          throw err;
        }
      },
    });
  }

  all(table: string): Row[] {
    return [...this.tables.get(table)!.rows.values()];
  }

  /** The value of an expression for one row. Its text is read once: a statement asks the same of every row of a table. */
  private value(text: string, values: readonly unknown[], row: Row, other: Row = {}): any {
    let meaning = this.meanings.get(text);
    if (meaning === undefined) this.meanings.set(text, (meaning = this.meaningOf(text)));
    return meaning(values, row, other);
  }
  private readonly meanings = new Map<string, (values: readonly unknown[], row: Row, other: Row) => any>();

  private meaningOf(text: string): (values: readonly unknown[], row: Row, other: Row) => any {
    const at = text.replaceAll(/::\w+(\[\])?/g, '').trim();
    const param = /^\$(\d+)$/.exec(at);
    if (param) return (values) => values[Number(param[1]) - 1];
    if (at === 'NULL') return () => null;
    if (at === 'true' || at === 'false') return () => at === 'true';
    if (at === 'now()') return () => this.now();
    if (/^-?\d+$/.test(at)) return () => Number(at);
    const quoted = /^'(.*)'$/.exec(at);
    if (quoted && !quoted[1]!.includes("'")) return () => quoted[1];
    for (const [sign, work] of [
      [/^ \|\| /, (a: any, b: any) => `${a}${b}`],
      [/^ [+] /, (a: any, b: any) => Number(a) + Number(b)],
      [/^ [-] /, (a: any, b: any) => Number(a) - Number(b)],
      [/^ \/ /, (a: any, b: any) => Math.floor(Number(a) / Number(b))],
    ] as const) {
      const parts = splitOn(at, sign);
      if (parts.length > 1) return (values, row, other) => parts.map((part) => this.value(part, values, row, other)).reduce(work);
    }
    const call = /^(\w+)\((.*)\)$/.exec(at);
    if (call) {
      if (call[1] === 'make_interval') {
        const secs = /^secs => (.*)$/.exec(call[2]!)![1]!;
        return (values, row, other) => Number(this.value(secs, values, row, other)) * 1_000;
      }
      const parts = splitOn(call[2]!, /^, ?/);
      return (values, row, other) => {
        const args = parts.map((arg) => this.value(arg, values, row, other));
        if (call[1] === 'COALESCE') return args.find((arg) => arg !== null && arg !== undefined) ?? null;
        if (call[1] === 'GREATEST') return Math.max(...args.map(Number));
        throw new Unknown(`the stand-in for the database does not know ${call[1]}()`);
      };
    }
    if (at.startsWith('(') && at.endsWith(')')) return (values, row, other) => this.value(at.slice(1, -1), values, row, other);
    const column = /^(?:(\w+)\.)?(\w+)$/.exec(at);
    if (column) return (_values, row, other) => (column[1] === 'EXCLUDED' ? other : row)[column[2]!] ?? null;
    throw new Unknown(`the stand-in for the database does not know "${text}"`);
  }

  private holds(where: string | undefined, values: readonly unknown[], row: Row): boolean {
    if (where === undefined) return true;
    let terms = this.conditions.get(where);
    if (terms === undefined) this.conditions.set(where, (terms = splitOn(where, /^ AND /).map((term) => this.conditionOf(term))));
    return terms.every((term) => term(values, row));
  }
  private readonly conditions = new Map<string, ((values: readonly unknown[], row: Row) => boolean)[]>();

  private conditionOf(term: string): (values: readonly unknown[], row: Row) => boolean {
    const isNull = /^(.*) IS (NOT )?NULL$/.exec(term);
    if (isNull) return (values, row) => (this.value(isNull[1]!, values, row) === null) !== (isNull[2] !== undefined);
    const not = /^NOT \((.*)\)$/.exec(term);
    if (not) return (values, row) => !this.holds(not[1], values, row);
    const any = /^(.*) (=|<>) (ANY|ALL)\((\$\d+)\)$/.exec(term);
    if (any) {
      // The list comes with the statement, so it is the same one for every row.
      let [statement, list]: [readonly unknown[] | null, ReadonlySet<unknown>] = [null, new Set()];
      return (values, row) => {
        if (values !== statement) [statement, list] = [values, new Set((this.value(any[4]!, values, row) as unknown[]).map(plain))];
        return list.has(plain(this.value(any[1]!, values, row))) === (any[2] === '=');
      };
    }
    const [, left, sign, right] = /^(.*?) (=|<>|<=|>=|<|>) (.*)$/.exec(term) ?? [];
    return (values, row) => {
      if (left === undefined) throw new Unknown(`the stand-in for the database does not know "${term}"`);
      const [a, b] = [plain(this.value(left, values, row)), plain(this.value(right!, values, row))] as [any, any];
      // Compared with nothing, nothing holds.
      if (a === null || b === null) return false;
      return sign === '='
        ? a === b
        : sign === '<>'
          ? a !== b
          : sign === '<'
            ? a < b
            : sign === '>'
              ? a > b
              : sign === '<='
                ? a <= b
                : a >= b;
    };
  }

  private run(text: string, values: readonly unknown[]): Row[] {
    const table = (name: string): Table => {
      const found = this.tables.get(name);
      if (found === undefined) throw new Unknown(`there is no table ${name}`);
      return found;
    };
    const keyOf = (key: readonly string[], row: Row): string => key.map((column) => String(plain(row[column]))).join('|');

    const insert =
      /^INSERT INTO (\w+) (?:\(([^)]*)\) VALUES \((.*?)\)|(\$\d+))(?: ON CONFLICT(?: \(([^)]*)\))? DO (NOTHING|UPDATE SET (.*?)))?( RETURNING .*)?$/.exec(
        text,
      );
    if (insert) {
      const { key, rows } = table(insert[1]!);
      const columns = insert[2]?.split(', ');
      const given: readonly Row[] =
        columns === undefined
          ? (this.value(insert[4]!, values, {}) as Rows).list
          : [Object.fromEntries(splitOn(insert[3]!, /^, ?/).map((part, i) => [columns[i]!, this.value(part, values, {})]))];
      const on = insert[5]?.split(', ') ?? key;
      if ([...on].sort().join() !== [...key].sort().join()) throw new Unknown(`${insert[1]} has no key (${on.join(', ')})`);
      const done: Row[] = [];
      const touched = new Set<string>();
      for (const row of given) {
        const at = keyOf(key, row);
        const old = rows.get(at);
        if (old === undefined) {
          rows.set(at, structuredClone(row));
          done.push(row);
        } else if (insert[6] === undefined) throw new Error(`${insert[1]}: ${at} is there already`);
        else if (insert[7] !== undefined) {
          // What a real one says as well.
          if (touched.has(at)) throw new Error('ON CONFLICT DO UPDATE command cannot affect row a second time');
          const changes = splitOn(insert[7], /^, /).map((change) => change.split(/ = (.*)/s) as [string, string]);
          rows.set(at, { ...old, ...Object.fromEntries(changes.map(([name, to]) => [name, this.value(to, values, old, row)])) });
          done.push(row);
        }
        touched.add(at);
      }
      return done;
    }

    const merged =
      /^DELETE FROM funding f USING unnest\((\$\d+)::text\[\], (\$\d+)::bigint\[\]\) AS d \(coin, at\) WHERE f\.address = (\$\d+) AND f\.coin = d\.coin AND f\.samples IS NULL AND f\.time_ms >= d\.at AND f\.time_ms < d\.at \+ (\$\d+)$/.exec(
        text,
      );
    if (merged) {
      const [coins, ats, address, day] = merged.slice(1).map((part) => this.value(part, values, {}));
      const { rows } = table('funding');
      for (const [at, row] of rows)
        if (row.address === address && row.samples === null)
          for (const [i, coin] of coins.entries())
            if (row.coin === coin && Number(row.time_ms) >= ats[i] && Number(row.time_ms) < ats[i] + day) rows.delete(at);
      return [];
    }
    const remove = /^DELETE FROM (\w+)(?: WHERE (.*))?$/.exec(text);
    if (remove) {
      const { rows } = table(remove[1]!);
      for (const [at, row] of rows) if (this.holds(remove[2], values, row)) rows.delete(at);
      return [];
    }
    const update = /^UPDATE (\w+) SET (.*?)(?: WHERE (.*))?$/.exec(text);
    if (update) {
      const { rows } = table(update[1]!);
      const changes = splitOn(update[2]!, /^, /).map((change) => change.split(/ = (.*)/s) as [string, string]);
      for (const [at, row] of rows)
        if (this.holds(update[3], values, row))
          rows.set(at, { ...row, ...Object.fromEntries(changes.map(([name, to]) => [name, this.value(to, values, row)])) });
      return [];
    }
    const select = /^SELECT (DISTINCT )?(.*?) FROM (\w+)(?: WHERE (.*?))?(?: ORDER BY (.*?))?(?: LIMIT (.*))?$/.exec(text);
    if (select) {
      const found = [...table(select[3]!).rows.values()].filter((row) => this.holds(select[4], values, row));
      const columns = splitOn(select[2]!, /^, /).map((column) => {
        const [, what, , name] = /^(.*?)( AS (\w+))?$/.exec(column)!;
        return { what: what!, name: name ?? what!.replaceAll(/::\w+/g, '') };
      });
      const least = /^(?:COALESCE\()?(MIN|MAX)\((\w+)\)(?:, (\d+)\))?$/.exec(columns[0]!.what);
      if (least) {
        const all = found.map((row) => Number(row[least[2]!]));
        const none = least[3] === undefined ? null : Number(least[3]);
        return [
          { [columns[0]!.name]: all.length === 0 ? none : all.reduce((a, b) => (least[1] === 'MIN' ? Math.min(a, b) : Math.max(a, b))) },
        ];
      }
      let out: Row[] = found.map((row) =>
        columns[0]!.what === '*' ? { ...row } : Object.fromEntries(columns.map(({ what, name }) => [name, this.value(what, values, row)])),
      );
      if (select[1])
        out = [...new Map(out.map((row) => [JSON.stringify(row, (_, v) => (typeof v === 'bigint' ? String(v) : v)), row])).values()];
      const order = select[5]?.split(', ').map((part) => ({ by: part.split(' ')[0]!, down: part.endsWith(' DESC') })) ?? [];
      const sorted = out.map((row, i) => ({ row, from: select[1] ? row : found[i]! }));
      sorted.sort((a, b) => {
        for (const { by, down } of order) {
          const [x, y] = [plain(a.from[by]), plain(b.from[by])] as [any, any];
          if (x !== y) return (x < y ? -1 : 1) * (down ? -1 : 1);
        }
        return 0;
      });
      return sorted.map(({ row }) => row);
    }
    throw new Unknown(`the stand-in for the database does not know: ${text}`);
  }
}

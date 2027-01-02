/**
 * The statements of a person's months that are over, as they were first told. The app counts a month back from what somebody has now, so any later news
 * of the past would change every old month. Kept here, a month stays what it was on every device, and what was found later stands in the month in which
 * it was found. Nothing in here is a balance: no money moves by it, and nobody but the person reads it.
 */
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  KEPT_MONTHS_KEEP,
  KEPT_MONTHS_LIST,
  keptMonthSchema,
  monthsOpeningSchema,
  type KeptMonth,
  type KeptMonths,
  type MonthsOpening,
} from '@intafaced/contracts/trade-kept-months-procedures';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { parseAmount } from '@intafaced/ledger-client/money';

export interface MonthsKey {
  readonly userId: string;
  readonly account: string;
}
export interface KeptMonthsStore {
  list(key: MonthsKey): Promise<KeptMonths>;
  /** What `next` makes of what stands is added to it. Nobody else writes in between, and nothing that stands is changed. */
  add(key: MonthsKey, opening: MonthsOpening, next: (stands: KeptMonths) => readonly KeptMonth[]): Promise<KeptMonths>;
}

export class KeptMonthError extends Error {
  constructor(
    message: string,
    readonly code: 'trade.month_not_over' | 'trade.month_does_not_add_up',
  ) {
    super(message);
  }
}

const LINES = ['in', 'out', 'apart', 'trading', 'coins', 'savings', 'funding', 'fees', 'corrected'] as const;
/** Where a month ends: midnight UTC, for everybody. */
const endOf = (id: string): number => {
  const begins = new Date(`${id}-01T00:00:00.000Z`);
  return Date.UTC(begins.getUTCFullYear(), begins.getUTCMonth() + 1);
};

/**
 * The months that go on from what stands. One that stands already is left out, whatever it says now. One that doesn't begin where the last one ended
 * was counted from another end, so nothing of it is kept: the app reads what stands and counts again.
 */
export function goesOn(stands: KeptMonths, months: readonly KeptMonth[], now: Date): KeptMonth[] {
  const out: KeptMonth[] = [];
  let last = stands.months.at(-1);
  for (const one of months) {
    const sum = LINES.reduce((all, line) => all + parseAmount(one[line] ?? '0'), parseAmount(one.start));
    if (sum !== parseAmount(one.end)) throw new KeptMonthError(`${one.id} doesn’t come to its end`, 'trade.month_does_not_add_up');
    const [from, to] = [Date.parse(one.from), Date.parse(one.to)];
    if (endOf(one.id) > now.getTime() || to > endOf(one.id)) throw new KeptMonthError(`${one.id} isn’t over`, 'trade.month_not_over');
    if (last && one.id <= last.id) continue;
    const [at, value] = last ? [last.to, last.end] : [stands.opening?.at, stands.opening?.value];
    if (at === undefined || value === undefined || from !== Date.parse(at) || from > to || parseAmount(one.start) !== parseAmount(value))
      break;
    out.push(one);
    last = one;
  }
  return out;
}

const OpeningRow = z.object({ opening: monthsOpeningSchema });
const MonthRow = z.object({ statement: keptMonthSchema });

export class SqlKeptMonthsStore implements KeptMonthsStore {
  constructor(private readonly sql: Sql) {}

  list(key: MonthsKey): Promise<KeptMonths> {
    return this.read(this.sql, key);
  }

  private async read(sql: Sql | TransactionSql, { userId, account }: MonthsKey): Promise<KeptMonths> {
    const [openings, months] = [
      await sql`SELECT opening FROM trade.kept_month_openings WHERE user_id = ${userId} AND account = ${account}`,
      await sql`SELECT statement FROM trade.kept_months WHERE user_id = ${userId} AND account = ${account} ORDER BY id`,
    ];
    return {
      opening: OpeningRow.array().parse(openings)[0]?.opening ?? null,
      months: MonthRow.array()
        .parse(months)
        .map((one) => one.statement),
    };
  }

  add(key: MonthsKey, opening: MonthsOpening, next: (stands: KeptMonths) => readonly KeptMonth[]): Promise<KeptMonths> {
    const { userId, account } = key;
    return this.sql.begin(async (tx) => {
      await tx`
        INSERT INTO trade.kept_month_openings (user_id, account, opening) VALUES (${userId}, ${account}, ${tx.json(opening)})
        ON CONFLICT (user_id, account) DO NOTHING`;
      // whoever comes second waits here, and then reads what the first one kept
      await tx`SELECT 1 FROM trade.kept_month_openings WHERE user_id = ${userId} AND account = ${account} FOR UPDATE`;
      const stands = await this.read(tx, key);
      const more = next(stands);
      for (const one of more)
        await tx`INSERT INTO trade.kept_months (user_id, account, id, statement) VALUES (${userId}, ${account}, ${one.id}, ${tx.json(one)})`;
      return { ...stands, months: [...stands.months, ...more] };
    });
  }
}

const refusalOf: RefusalOf = (err) =>
  err instanceof KeptMonthError
    ? { code: err.code, error: new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err }) }
    : undefined;

export function keptMonthsRouter(store: KeptMonthsStore | null | undefined, now: () => Date = () => new Date()) {
  const kept = (): KeptMonthsStore => {
    if (!store) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'No months are kept here' });
    return store;
  };
  return router({
    list: mountRecord(KEPT_MONTHS_LIST, ({ ctx, input }) => kept().list({ userId: ctx.principal.userId, ...input }), refusalOf),
    keep: mountRecord(
      KEPT_MONTHS_KEEP,
      ({ ctx, input: { account, opening, months } }) =>
        kept().add({ userId: ctx.principal.userId, account }, opening, (stands) => goesOn(stands, months, now())),
      refusalOf,
    ),
  });
}

/**
 * Why a person took a trade, and the name they give its setup. A note is a record and not a setting: there is one for each trade, they grow with the
 * trading, and one of them changes while the others stay. So they have a table of their own beside the trades they are about, and no place in the
 * settings a person has. Nobody but the person reads them, and no money moves by them.
 */
import type { Sql } from 'postgres';
import { z } from 'zod';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import { TRADE_NOTES_LIST, TRADE_NOTES_MAX, TRADE_NOTES_WRITE, type TradeNote } from '@intafaced/contracts/trade-notes-procedures';
import { router, TRPCError } from '@intafaced/contracts/trpc';

export interface NotesKey {
  readonly userId: string;
  readonly account: string;
}
export type NoteAsked = Omit<TradeNote, 'at'> & { readonly was: string | null };
export interface TradeNotesStore {
  list(key: NotesKey): Promise<TradeNote[]>;
  /** What stands afterwards. Null: there is none. */
  write(key: NotesKey, asked: NoteAsked, now: Date): Promise<TradeNote | null>;
}

export class TradeNoteError extends Error {
  constructor(
    message: string,
    readonly code: 'trade.note_changed' | 'trade.notes_full',
  ) {
    super(message);
  }
}

const Row = z.object({ trade_id: z.string(), market: z.string(), setup: z.string().nullable(), words: z.string(), written_at: z.date() });
const Count = z.object({ count: z.number().int() });
const noteOf = (row: z.infer<typeof Row>): TradeNote => ({
  trade: row.trade_id,
  market: row.market,
  setup: row.setup,
  words: row.words,
  at: row.written_at.toISOString(),
});

export class SqlTradeNotesStore implements TradeNotesStore {
  constructor(private readonly sql: Sql) {}

  async list({ userId, account }: NotesKey): Promise<TradeNote[]> {
    const rows = await this.sql`
      SELECT trade_id, market, setup, words, written_at FROM trade.trade_notes
      WHERE user_id = ${userId} AND account = ${account}
      ORDER BY written_at DESC, trade_id
      LIMIT ${TRADE_NOTES_MAX}`;
    return Row.array().parse(rows).map(noteOf);
  }

  write({ userId, account }: NotesKey, asked: NoteAsked, now: Date): Promise<TradeNote | null> {
    return this.sql.begin(async (tx) => {
      // Two devices that write at once stand in a line, also where there is no row yet that could be locked.
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade_notes:${userId}:${account}`}, 0))`;
      const standing = async (trade: string): Promise<TradeNote | null> => {
        const [row] = Row.array().parse(
          await tx`
          SELECT trade_id, market, setup, words, written_at FROM trade.trade_notes
          WHERE user_id = ${userId} AND account = ${account} AND trade_id = ${trade}
          FOR UPDATE`,
        );
        return row ? noteOf(row) : null;
      };
      const named = await standing(asked.trade);
      // Once it is written it keeps its name, whatever is changed in it.
      const trade = named ? asked.trade : waitsFrom(asked, now);
      const stands = named ?? (trade === asked.trade ? null : await standing(trade));
      const empty = asked.setup === null && asked.words === '';
      // Asked for again after a lost answer: it stands as it was asked.
      if (stands ? stands.setup === asked.setup && stands.words === asked.words : empty) return stands;
      if ((stands?.at ?? null) !== (asked.was === null ? null : new Date(asked.was).toISOString()))
        throw new TradeNoteError('This note was changed somewhere else', 'trade.note_changed');
      if (empty) {
        await tx`DELETE FROM trade.trade_notes WHERE user_id = ${userId} AND account = ${account} AND trade_id = ${trade}`;
        return null;
      }
      if (!stands) {
        const [all] = Count.array().parse(
          await tx`SELECT count(*)::int AS count FROM trade.trade_notes WHERE user_id = ${userId} AND account = ${account}`,
        );
        if ((all?.count ?? 0) >= TRADE_NOTES_MAX)
          throw new TradeNoteError(`An account keeps ${TRADE_NOTES_MAX} notes at most`, 'trade.notes_full');
      }
      const [saved] = Row.array().parse(
        await tx`
        INSERT INTO trade.trade_notes (user_id, account, trade_id, market, setup, words, written_at)
        VALUES (${userId}, ${account}, ${trade}, ${asked.market}, ${asked.setup}, ${asked.words}, ${now})
        ON CONFLICT (user_id, account, trade_id) DO UPDATE SET
          setup = EXCLUDED.setup,
          words = EXCLUDED.words,
          -- never the same moment twice, so that "was" always tells two notes apart
          written_at = GREATEST(EXCLUDED.written_at, trade.trade_notes.written_at + interval '1 millisecond')
        RETURNING trade_id, market, setup, words, written_at`,
      );
      if (!saved) throw new Error('trade.trade_notes: the save returned no row');
      return noteOf(saved);
    });
  }
}

/**
 * A note from before its trade waits from the moment it is first written, by this service's clock: the exchange says when a trade opened, and a device whose
 * clock is minutes off would give the note to another trade.
 */
const WAITS = 'next:';
const waitsFrom = ({ trade, market }: NoteAsked, now: Date): string =>
  trade.startsWith(WAITS) ? `${WAITS}${market}:${now.getTime()}` : trade;

const refusalOf: RefusalOf = (err) =>
  err instanceof TradeNoteError
    ? {
        code: err.code,
        error: new TRPCError({ code: err.code === 'trade.note_changed' ? 'CONFLICT' : 'BAD_REQUEST', message: err.message, cause: err }),
      }
    : undefined;

export function tradeNotesRouter(store: TradeNotesStore | null | undefined, now: () => Date = () => new Date()) {
  const kept = (): TradeNotesStore => {
    if (!store) throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'No notes are kept here' });
    return store;
  };
  return router({
    list: mountRecord(
      TRADE_NOTES_LIST,
      async ({ ctx, input }) => ({ notes: await kept().list({ userId: ctx.principal.userId, ...input }) }),
      refusalOf,
    ),
    write: mountRecord(
      TRADE_NOTES_WRITE,
      async ({ ctx, input: { account, ...asked } }) => ({
        note: await kept().write({ userId: ctx.principal.userId, account }, asked, now()),
      }),
      refusalOf,
    ),
  });
}

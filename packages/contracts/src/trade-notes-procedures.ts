import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_SETUP_MAX = 40;
export const TRADE_NOTE_MAX = 2000;
/** For one account. The list is answered whole, so it has an end. */
export const TRADE_NOTES_MAX = 5000;

const at = z.string().datetime();
/** Which of the person's accounts, as the app tells them apart. Only this person ever reads what is kept under it. */
const account = z.string().min(1).max(160);
/**
 * The trade as the app names it: its market and the moment it opened, `BTC-PERP:1767139200000`. With `next:` before it: written before there was a trade, for
 * the first one in that market that opens from that moment on. That moment is the service's own when the note is first written, whatever was asked, so the
 * name to use from then on is the one in the answer.
 */
const trade = z.string().min(1).max(200);
const market = z.string().min(1).max(80);

/** Why somebody took a trade, in their own words. `setup` is the name they give that kind of trade, so that its trades can be counted together. */
export const tradeNoteSchema = z
  .object({ trade, market, setup: z.string().min(1).max(TRADE_SETUP_MAX).nullable(), words: z.string().max(TRADE_NOTE_MAX), at })
  .strict();
export type TradeNote = z.infer<typeof tradeNoteSchema>;

const ACCOUNT = 'venue:0x1111111111111111111111111111111111111111:';

export const TRADE_NOTES_LIST = defineProcedure({
  ...base,
  name: 'trade.notes.list',
  kind: 'query',
  path: 'notes.list',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {},
  input: z.object({ account }).strict(),
  /** The newest first. */
  output: z.object({ notes: z.array(tradeNoteSchema).max(TRADE_NOTES_MAX) }).strict(),
  samples: [
    { verdict: 'accept', input: { account: ACCOUNT } },
    { verdict: 'refuse', input: { account: '' } },
  ],
});

/**
 * Writes the note of one trade, whole. `was`: the `at` of the note the person saw while they wrote, null where they saw none. Another one that was
 * written meanwhile, on their phone perhaps, is never replaced unseen: that is refused. No setup and no words take the note away.
 */
export const TRADE_NOTES_WRITE = defineProcedure({
  ...base,
  name: 'trade.notes.write',
  kind: 'mutation',
  path: 'notes.write',
  access: { caller: 'scope', scope: 'trade:write' },
  refusals: { 'trade.note_changed': 'CONFLICT', 'trade.notes_full': 'BAD_REQUEST' },
  input: z
    .object({
      account,
      trade,
      market,
      setup: z.string().trim().min(1).max(TRADE_SETUP_MAX).nullable(),
      words: z.string().trim().max(TRADE_NOTE_MAX),
      was: at.nullable(),
    })
    .strict(),
  /** What stands now. */
  output: z.object({ note: tradeNoteSchema.nullable() }).strict(),
  samples: [
    {
      verdict: 'accept',
      input: {
        account: ACCOUNT,
        trade: 'BTC-PERP:1767139200000',
        market: 'BTC-PERP',
        setup: 'Breakout',
        words: 'Third test of the high.',
        was: null,
      },
    },
    {
      verdict: 'refuse',
      input: { account: ACCOUNT, trade: 'BTC-PERP:1767139200000', market: 'BTC-PERP', setup: '', words: '', was: null },
    },
    { verdict: 'refuse', input: { account: ACCOUNT, trade: 'BTC-PERP:1767139200000', market: 'BTC-PERP', setup: null, words: 'x' } },
  ],
});

/** The finished trades of a public address, as our service reads them (`plug/real-trades.ts`): the newest at once, then the older ones, then funding. */
import type { z } from 'zod';
import { ACCOUNT_LOOK_TRADES, type accountTradesSchema } from '@intafaced/contracts/trade-account-trades-procedures';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { add, neg } from '../../base/dec.ts';
import { still } from '../../base/known.ts';
import type { Live, Plug } from '../../plug.ts';
import type { RealNow, RealPast, RealTrade, RealTrades } from '../../plug/real-trades.ts';
import { cell, type Cell } from '../cell.ts';

type Told = z.output<typeof accountTradesSchema>;
export interface RealDeps {
  api(): ApiClient;
  /** Who is signed in, or null. What one person looked at is gone for the next. */
  readonly who: { read(): string | null; watch(onChange: () => void): () => void };
  readonly last: Live<string> & { set(next: string): unknown };
}

const EVERY_MS = 300;
const LATER_MS = 1_500;
const LOST_MOST = 8;
const WORDS: Record<NonNullable<Told['failure']>, string> = {
  not_an_address: 'That isn’t a public address. It starts with 0x and has 40 more characters.',
  no_trades: 'Hyperliquid lists no trade in futures for this address.',
  no_answer: 'Hyperliquid didn’t answer. Try again in a moment.',
  unreadable: 'Hyperliquid answered with something we can’t read, so nothing is shown.',
  too_many_waiting: 'Many people are reading right now. Try again in a minute.',
  too_often: 'That were many addresses in a short time. Try again in a minute.',
};
const NOT_SENT = 'We couldn’t reach our server. Try again in a moment.';

export const tradeOf = ({
  symbol,
  openedAt,
  closedAt,
  liquidated,
  ...one
}: NonNullable<Told['trades']>[number]): Omit<RealTrade, 'id'> => ({
  ...one,
  market: symbol,
  openedAt: Date.parse(openedAt),
  closedAt: Date.parse(closedAt),
  result: add(one.made, neg(one.fees), one.funding ?? '0'),
  ...(liquidated && { ended: 'liquidation' as const }),
});
const pause = (ms: number) => new Promise<void>((go) => setTimeout(go, ms));

export function createRealTrades({ api, who, last }: RealDeps): RealTrades {
  const now = cell<RealNow>({ is: 'known', value: { at: 'none' }, at: 0 });
  const say = (value: RealNow) => now.set({ is: 'known', value, at: Date.now() });
  let turn = 0;
  let person = who.read();
  who.watch(() => {
    if (who.read() === person) return;
    person = who.read();
    turn += 1;
    say({ at: 'none' });
  });

  async function follow(mine: number, address: string): Promise<void> {
    // Nobody can guess it, and it is another one for each address: whoever has it sees what was read.
    const visitor = crypto.randomUUID();
    let [ask, seen, lost, trades]: [string | null, number | null, number, readonly RealTrade[]] = [address, null, 0, []];
    for (;;) {
      const answer: ApiResult<{ past: Told | null }> = await api().call(ACCOUNT_LOOK_TRADES, { visitor, address: ask, seen });
      if (mine !== turn) return;
      if (!answer.ok) {
        if ((lost += 1) >= LOST_MOST) {
          const shown = now.read();
          // What is here already stays: it is right, and only what was still coming is missing.
          if ('value' in shown && shown.value.at === 'here')
            return say({
              at: 'here',
              past: { ...shown.value.past, coming: null, olderUnread: shown.value.past.olderUnread || shown.value.past.coming === 'older' },
            });
          return say({ at: 'failed', address, words: NOT_SENT, others: [] });
        }
        await pause(LATER_MS);
        if (mine !== turn) return;
        continue;
      }
      lost = 0;
      const past: Told | null = answer.data.past;
      // Our service began anew and knows nothing of it any more.
      ask = past ? null : address;
      if (past?.state === 'failed') return say({ at: 'failed', address, words: WORDS[past.failure ?? 'no_answer'], others: past.others });
      if (past?.state === 'here' && past.version !== seen) {
        const told: Told['trades'] = past.trades;
        const { address: of, byKey, coming, cut, open, apart, fundingApart, coinFills, olderUnread } = past;
        if (told) trades = told.map((one, i) => ({ ...tradeOf(one), id: `${told.length - i}` }));
        seen = told ? past.version : null;
        const from = past.from === null ? null : Date.parse(past.from);
        const next: RealPast = { address: of, byKey, coming, cut, open, apart, fundingApart, coinFills, olderUnread, from, trades };
        say({ at: 'here', past: next });
        if (coming === null) return;
      }
      await pause(past?.state === 'here' ? LATER_MS : EVERY_MS);
      if (mine !== turn) return;
    }
  }

  // After a trade was played back on the chart, the list stands as it was left.
  let chosen = { of: '', own: new Map<string, Cell<unknown>>() };
  return {
    now,
    last,
    read(typed) {
      const address = typed.trim().slice(0, 200);
      const mine = ++turn;
      if (!/^0x[0-9a-f]{40}$/i.test(address)) return say({ at: 'failed', address: '', words: WORDS.not_an_address, others: [] });
      last.set(address);
      say({ at: 'reading', address });
      void follow(mine, address);
    },
    forget() {
      turn += 1;
      last.set('');
      say({ at: 'none' });
    },
    desk(plug, address) {
      if (chosen.of !== address) chosen = { of: address, own: new Map() };
      return realDesk(plug, address, chosen.own);
    },
  };
}

const NOT_THEIRS = {
  refused: 'watching.look_only',
  words: 'These are the trades of a public address. You can look at them, not trade there.',
};
/** Written out field by field, like the desk of a borrowed account: what isn't here, the screen doesn't have. */
function realDesk(plug: Plug, address: string, own: Map<string, Cell<unknown>>): Plug {
  const none = still<never>({ is: 'unknown', why: 'This isn’t read of a public address.' });
  return {
    mode: 'watching',
    who: plug.who,
    markets: plug.markets,
    quotes: plug.quotes,
    quote: plug.quote,
    book: plug.book,
    prints: plug.prints,
    candles: plug.candles,
    watchlist: plug.watchlist,
    // What they choose to see here never changes how their own results stand, and the other way round.
    kept(name, first) {
      let one = own.get(name) as Cell<typeof first> | undefined;
      const begins = name === 'desk:results' ? ({ ...first, period: 'All' } as typeof first) : first;
      if (!one) own.set(name, (one = cell<typeof first>({ is: 'known', value: begins, at: 0 })) as Cell<unknown>);
      const { read, watch, set } = one;
      return { read, watch, set: (value) => set({ is: 'known', value, at: Date.now() }) };
    },
    looking: still({ is: 'known', value: { state: 'open', address, words: null }, at: 0 }),
    positions: none,
    orders: none,
    account: none,
    holdings: none,
    dangers: none,
    fills: none,
    events: none,
    worth: () => none,
    change: () => none,
    holds: still({ is: 'known', value: [], at: 0 }),
    whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
    preview: (draft) => ({
      problems: [{ field: 'market', words: NOT_THEIRS.words, weight: 'stops' }],
      size: null,
      value: null,
      margin: null,
      price: null,
      slippage: null,
      worst: null,
      fee: null,
      liquidation: { before: null, after: null },
      ifStop: null,
      ifTarget: null,
      before: { equity: null, free: null, marginUsed: null },
      after: { equity: null, free: null, marginUsed: null },
      ...(draft.do === 'ladder' ? { rungs: [] } : {}),
    }),
    say: () => ({ draft: null, parts: [], problems: [], next: [] }),
    review: async () => NOT_THEIRS,
    send: async () => ({ result: 'refused', code: NOT_THEIRS.refused, words: NOT_THEIRS.words }),
  };
}

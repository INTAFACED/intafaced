/** One look at a public account, and the three answers it gives. The same look in, the same answers out. */
import { dangersOf } from '../../../customer/src/next/live/risk/dangers';
import { sharedOf, type WorstDayMove } from '../../../customer/src/next/base/worst-day';
import type { Reading } from '../../../customer/src/next/night';
import { RUN_BY_OTHERS, SUB_ACCOUNTS, factsOf } from '../../../customer/src/next/night/facts';
import { judge } from '../../../customer/src/next/night/judge';
import { answerQuestion, type Reply } from '../../../customer/src/next/base/command/questions';
import { plainly } from '../../../customer/src/next/base/at-stake';
import { cmp, isDec, mul, sub } from '../../../customer/src/next/base/dec';
import { coinOf } from '../../../customer/src/next/live/orders/names';
import { DAY, div, shortName, text } from '../../../customer/src/next/night/sums';
import type { Danger, MarketId, Position } from '../../../customer/src/next/plug';
import { aroundOf, equityOf, openIn, symbolOf } from './account';
import { haveOf, type Have } from './have';

export interface Hurt {
  /** False: a part of the account couldn't be judged, so the list may be missing something. */
  readonly whole: boolean;
  readonly words: string;
  readonly list: readonly Danger[];
  /** The same in plain sentences. */
  readonly lines: readonly string[];
}
export interface Safe extends Reply {
  readonly is: 'yes' | 'no' | 'cant tell';
}
export interface Told {
  /** When the oldest thing it stands on was true. */
  readonly at: number;
  readonly safe: Safe;
  readonly hurt: Hurt;
  readonly have: Have;
  /** What the person can say they know about: programs that may trade, sub-accounts. Empty: there is nothing to say. */
  readonly asks: readonly string[];
}

/** What nobody but the person can clear up. */
const TO_KNOW: ReadonlySet<string> = new Set(['keys', 'keys:run', 'other account']);

/** `only`: of several trades without a stop, the one to name. Else the app names the one that costs most, once it can tell. */
export function tell(
  reading: Reading,
  known: readonly string[] = [],
  worstDay?: Readonly<Record<MarketId, WorstDayMove>> | null,
  only?: MarketId,
): Told {
  const facts = factsOf({ ...reading, until: reading.look.now + DAY, known: new Set(known) });
  // Nothing stands in for a stop, as in the app's own check (`live/risk/walk.ts`).
  const { answer } = judge(facts, { worstDay: worstDay ?? null });
  const dangers = facts.positions.length > 0 ? dangersOf(aroundOf(reading, facts)) : [];
  const have = haveOf(reading);

  // Map public positions so `answerQuestion` uses the exact same `unprotectedLine` helper as Home, desk, and search.
  const rowsByCoin = new Map(answer.rows.map((r) => [shortName(r.market), r]));
  const positions: Position[] = openIn(reading.account).map((p) => {
    const row = rowsByCoin.get(shortName(p.coin));
    const mark = reading.look.mark(p.coin) ?? (p.size > 0n ? div(p.value, p.size) : 0n);
    const size = text(p.size);
    const covers = row?.covers ?? '0';
    const hasStop = row?.stop !== null && row?.stop !== undefined;
    const stop =
      row?.missing === 'late stop'
        ? { orderId: 'late', trigger: row.stop ?? '0', result: null, open: null, covers: '0', bare: size }
        : row?.missing === 'small stop' && isDec(covers) && cmp(covers, '0') > 0 && cmp(covers, '1') < 0
          ? {
              orderId: 'part',
              trigger: row.stop ?? '0',
              result: null,
              open: null,
              covers,
              bare: mul(size, sub('1', covers), 'ceil'),
            }
          : hasStop && row?.missing !== 'no stop'
            ? { orderId: 'stop', trigger: row.stop!, result: null, open: null }
            : null;
    return {
      market: symbolOf(p.coin),
      side: p.side,
      size,
      entry: row?.entry ?? text(mark),
      mark: text(mark),
      value: text(p.value),
      // PublicPosition.margin already includes open profit on isolated positions; pass '0' so maxRealLoss never double-counts.
      profit: p.marginOwn ? '0' : text(p.profit),
      share: '0',
      margin: text(p.margin),
      leverage: String(p.leverage),
      marginMode: p.marginOwn ? 'isolated' : 'cross',
      liquidation: p.forcedClose === null ? null : text(p.forcedClose),
      room: row?.room ?? null,
      stop,
      target: null,
      guardsRead: 'known',
      paid: null,
      openedAt: null,
    };
  });
  const equityRaw = equityOf(reading.account);
  const { marginMode } = reading.account.terms;
  const listOf = (coin: string): string => (coin.includes(':') ? coin.slice(0, coin.indexOf(':')) : '');
  // One balance: what a trade with money of its own set aside from it is no other trade's to lose. One that counts in another dollar took nothing from it.
  const inDollars = new Set(
    openIn(reading.account).flatMap(({ coin }) => ((reading.look.market(coin)?.money ?? 'USDC') === 'USDC' ? [symbolOf(coin)] : [])),
  );
  const shared = sharedOf(
    equityRaw === null ? null : text(equityRaw),
    positions.filter(({ market }) => inDollars.has(market)),
  );
  const backingEquity: Record<MarketId, string | null> = {};
  for (const p of openIn(reading.account)) {
    const market = symbolOf(p.coin);
    if (marginMode === 'one for all') {
      backingEquity[market] = shared;
    } else if (marginMode === 'by list') {
      const place = reading.account.places.find((x) => x.list === listOf(p.coin));
      backingEquity[market] = place ? text(place.equity) : null;
    } else {
      backingEquity[market] = null;
    }
  }

  const isNamed = ({ what, market }: { what: string; market: MarketId | null }) =>
    what !== 'no stop' || market === null || only === undefined || [market, symbolOf(market)].includes(only);
  // The same words as in the app's own search, and the same order: what is wrong, then what can't be seen, then the good answer.
  const said = answerQuestion(
    { intent: 'safety', de: false, direct: true, when: 'today' },
    {
      now: reading.look.now,
      night: only === undefined ? answer : { ...answer, why: answer.why.filter(isNamed) },
      dangers: only === undefined ? dangers : dangers.filter(({ kind, market }) => isNamed({ what: kind, market })),
      positions,
      equity: equityRaw === null ? null : text(equityRaw),
      backingEquity,
      worstDay: worstDay ?? null,
    },
  );
  const safe: Safe =
    said.is === 'yes' || said.is === 'no'
      ? { ...said, is: said.is }
      : { ...said, is: 'cant tell', todo: said.todo ?? answer.doubts[0]?.todo ?? null };
  const whole =
    !facts.blind && !facts.doubts.some(({ what, id }) => what === 'margin' || what === 'no account' || what === 'old' || id === 'mode');
  const unclear = facts.doubts[0]?.words ?? '';
  return {
    at: facts.seen,
    safe,
    hurt: {
      whole,
      words: !whole
        ? `I can’t tell for sure. ${unclear}`
        : facts.positions.length === 0
          ? 'No trade is open, so no price can hurt you there.'
          : dangers.length === 0
            ? 'Nothing stands out right now. A price can still go against you.'
            : 'The worst first.',
      list: dangers,
      lines: dangers.map((one) => plainly(one, coinOf(one.market ?? ''), have.exact)),
    },
    have,
    asks: facts.doubts.some(({ id }) => TO_KNOW.has(id)) ? knowable(reading) : [],
  };
}

/** Everything the person says they know with one press, as on the app's own page. A program that is added later is asked about again. */
const knowable = ({ account }: Reading): string[] => [
  ...(account.terms.tradingKeys ?? []).map(({ id }) => id),
  ...(account.terms.role === 'vault' || account.terms.role === 'sub-account' ? [RUN_BY_OTHERS] : []),
  ...((account.terms.subAccountsInUse ?? 0) > 0 ? [SUB_ACCOUNTS] : []),
];

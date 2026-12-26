/** One look at a public account, and the three answers it gives. The same look in, the same answers out. */
import { dangersOf } from '../../../customer/src/next/live/risk/dangers';
import type { WorstDayMove } from '../../../customer/src/next/base/worst-day';
import type { Reading } from '../../../customer/src/next/night';
import { RUN_BY_OTHERS, SUB_ACCOUNTS, factsOf } from '../../../customer/src/next/night/facts';
import { NONE, judge } from '../../../customer/src/next/night/judge';
import { DAY, div, shortName, text } from '../../../customer/src/next/night/sums';
import type { Danger, MarketId } from '../../../customer/src/next/plug';
import { aroundOf, equityOf, openIn, symbolOf } from './account';
import { haveOf, type Have } from './have';
import { safeOf, type Safe, type SafePosition } from './safe';

export interface Hurt {
  /** False: a part of the account couldn't be judged, so the list may be missing something. */
  readonly whole: boolean;
  readonly words: string;
  readonly list: readonly Danger[];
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

export function tell(reading: Reading, known: readonly string[] = [], worstDay?: Readonly<Record<MarketId, WorstDayMove>> | null): Told {
  const facts = factsOf({ ...reading, until: reading.look.now + DAY, known: new Set(known) });
  // Nobody can be rung from here, so nothing stands in for a stop, as in the app's own check (`live/risk/walk.ts`).
  const { answer } = judge(facts, NONE, { ears: false, rings: false });
  const dangers = facts.positions.length > 0 ? dangersOf(aroundOf(reading, facts)) : [];
  const coversByCoin = new Map(answer.rows.map((r) => [shortName(r.market), r.covers]));
  const safePositions: SafePosition[] = openIn(reading.account).map((p) => {
    const mark = reading.look.mark(p.coin) ?? (p.size > 0n ? div(p.value, p.size) : 0n);
    return {
      market: symbolOf(p.coin),
      side: p.side,
      size: text(p.size),
      mark: text(mark),
      marginMode: p.marginOwn ? 'isolated' : 'cross',
      margin: text(p.margin),
      covers: coversByCoin.get(shortName(p.coin)) ?? '0',
    };
  });
  const equityRaw = equityOf(reading.account);
  const safe = safeOf(answer, dangers, {
    positions: safePositions,
    equity: equityRaw === null ? null : text(equityRaw),
    worstDay: worstDay ?? null,
  });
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
    },
    have: haveOf(reading),
    asks: facts.doubts.some(({ id }) => TO_KNOW.has(id)) ? knowable(reading) : [],
  };
}

/** Everything the person says they know with one press, as on the app's own page. A program that is added later is asked about again. */
const knowable = ({ account }: Reading): string[] => [
  ...(account.terms.tradingKeys ?? []).map(({ id }) => id),
  ...(account.terms.role === 'vault' || account.terms.role === 'sub-account' ? [RUN_BY_OTHERS] : []),
  ...((account.terms.subAccountsInUse ?? 0) > 0 ? [SUB_ACCOUNTS] : []),
];

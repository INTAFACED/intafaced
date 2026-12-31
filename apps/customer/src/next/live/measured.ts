/** What each closed trade risked and how far it went while open, from the journal our service keeps of the exchange's own minutes. */
import { TRADE_JOURNAL_CLOSED_TRADES, TRADE_JOURNAL_MAX_DAYS, type JournalTrade } from '@intafaced/contracts/trade-journal-procedures';
import { cmp, div } from '../base/dec';
import type { Live } from '../plug';
import type { Measure, Measured } from '../plug/measured';
import { own, whose } from './account';
import { asKnown } from './market';
import { everyTrade } from './money/rooms';
import { api } from './services';
import { has, live, map, perKey, type Answer, type Get } from './store';

/** The journal works out each trade it hasn't kept yet from one more read at the exchange, so a long history comes in steps, one after the other. */
const STEPS = [16, 32, 48, 64, 80, 100] as const;
/** The newest trades: their last minute may not have been listed yet. */
const NEW_MS = 5 * 60_000;
const OLD_MS = 60 * 60_000;
const AGAIN_MS = 60_000;
const since = new Date(Date.now() - (TRADE_JOURNAL_MAX_DAYS - 1) * 86_400_000).toISOString();

type Row = readonly [closingFillId: string, Measure];
type Told = Pick<JournalTrade, 'side' | 'entryPrice' | 'plannedStop' | 'risk' | 'excursion'> & {
  readonly fills: readonly Pick<JournalTrade['fills'][number], 'fillId' | 'opening'>[];
};
export function measureOf({ side, entryPrice, plannedStop, risk, excursion, fills }: Told): Row | null {
  const last = fills.findLast((one) => !one.opening);
  if (!last) return null;
  // A stop that was first set on the winning side of the entry kept a gain and risked nothing.
  const lost = plannedStop === null ? 0 : cmp(entryPrice, plannedStop) * (side === 'long' ? 1 : -1);
  const share = (of: { pct: string } | null) => of && div(of.pct, '100', 'half-up');
  return [last.fillId, { risk: lost > 0 ? risk : null, against: share(excursion.mae), favour: share(excursion.mfe) }];
}
const step = (key: string, limit: number, everyMs: number) =>
  own(
    (one) => `next-measured:${key}:${one}`,
    async (_from, one, signal) => {
      const page = await api.read().call(TRADE_JOURNAL_CLOSED_TRADES, { owner: one, since, limit }, { signal });
      if (!page.ok) return page;
      const { trades, asOf } = page.data,
        rows = trades.map(measureOf).filter((row) => row !== null);
      return { ok: true, data: { value: { rows, full: trades.length >= limit }, asOf } };
    },
    everyMs,
    AGAIN_MS,
  );
/** Asked for again as soon as another trade has closed. */
const newest = perKey((closed) => step(closed, STEPS[0], NEW_MS));
const older = STEPS.slice(1).map((limit) => step(String(limit), limit, OLD_MS));

const same = (a: Measure | undefined, b: Measure): boolean => !!a && a.risk === b.risk && a.against === b.against && a.favour === b.favour;
export const withRows = (was: Measured, rows: readonly Row[]): Measured =>
  rows.every(([id, one]) => same(was.get(id), one)) ? was : new Map([...was, ...rows]);
/** What was told of this person's account so far: a trade that has just closed takes nothing of the others away while it is asked for. */
const known = perKey((_whose): { of: Measured } => ({ of: new Map() }));

export const measured: Live<Measured> = live(whose, (get: Get): Answer<Measured> => {
  const trades = asKnown(get(everyTrade)),
    last = known(whose(get));
  if (!has(trades)) return trades;
  const first = newest(trades.value[0]?.closingFillId ?? 'none')(get);
  if (!has(first)) return last.of.size ? map(trades, () => last.of) : first;
  let now: typeof first = first;
  for (const next of [...older, null]) {
    last.of = withRows(last.of, now.value.rows);
    if (!now.value.full || !next) break;
    const more = next(get);
    if (!has(more)) break;
    now = more;
  }
  return map(first, () => last.of);
});

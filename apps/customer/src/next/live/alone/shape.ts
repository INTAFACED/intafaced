/** What the two services say, as the screen's plug takes it. Pure, and every amount stays the service's own. */
import type { STRATEGY_RUNS_LIST, STRATEGY_RUNS_NOW, STRATEGY_RUNS_RESULT } from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { ActingView } from '@intafaced/onchain-desk-contract';
import type { z } from 'zod';
import { compare, dec, ratio, str, times, ZERO } from '../../../data/decimal';
import type { Dec } from '../../plug';
import type { AloneActs, AloneNow, AloneResult, AloneRun, AloneTrade } from '../../plug/alone';

type RunView = z.output<(typeof STRATEGY_RUNS_LIST)['output']>['runs'][number];
type NowView = z.output<(typeof STRATEGY_RUNS_NOW)['output']>;
type ResultView = z.output<(typeof STRATEGY_RUNS_RESULT)['output']>;

const at = (iso: string): number => Date.parse(iso);
const atOf = (iso: string | null): number | null => (iso === null ? null : at(iso));
export const coinOf = (symbol: string): string => symbol.replace(/-PERP$/, '');

export const runOf = (r: RunView): AloneRun => ({
  id: r.runId,
  name: r.name,
  coin: coinOf(r.symbol),
  candleMs: r.intervalMs,
  state: r.state,
  closing: r.isClosing,
  holds: r.open && r.open.map((one) => ({ side: one.side, size: one.size, coin: coinOf(one.symbol), stop: one.stop })),
  each: r.orderValue,
  stop: r.stopPercent,
  test: r.testId,
  limits: { open: r.limits.maxOpen, times: r.limits.maxLeverage, day: r.limits.dailyLoss, total: r.limits.totalLoss },
  made: r.made && { today: r.made.today, total: r.made.total, worth: r.made.worth, at: at(r.made.asOf) },
  began: atOf(r.startedAt),
  ended: atOf(r.stoppedAt),
  why: r.ended?.words ?? null,
  signals: r.signals.map((one) => ({ at: at(one.candle), wants: one.target, became: one.outcome })),
  log: r.log.map((one) => ({ at: at(one.at), words: one.words })),
});

const HUNDRED = dec('100')!;
/** What a trade made of what it was worth when it opened, in percent. */
function percentOf(net: Dec | null, size: Dec, price: Dec): Dec | null {
  const [n, s, p] = [dec(net), dec(size), dec(price)],
    worth = s === null || p === null ? null : times(s, p);
  if (n === null || worth === null || compare(worth, ZERO) <= 0) return null;
  const part = ratio(times(n, HUNDRED), worth);
  return part === null ? null : str(part);
}
const tradeOf = (t: ResultView['trades'][number]): AloneTrade => ({
  n: t.n,
  side: t.side,
  inAt: at(t.openedAt),
  outAt: atOf(t.closedAt),
  net: t.net,
  percent: percentOf(t.net, t.size, t.openPrice),
});
export const resultOf = (r: ResultView): AloneResult => ({
  money: r.money,
  net: r.net,
  netPercent: r.netPercent,
  from: atOf(r.from),
  until: at(r.to),
  trades: r.trades.map(tradeOf),
  won: r.won,
  lost: r.lost,
  skipped: r.skipped,
});

/** What each part is called while it can't be read. */
export const UNREAD = {
  ours: 'What trades by itself on the exchange',
  wallets: 'What your own wallet does by itself',
  recurring_buy: 'Repeated buys',
  order_in_parts: 'Orders in parts',
  agent_plan: 'Plans of your agents',
  assistant: 'Assistants',
} as const;
const short = (wallet: string): string => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;

/**
 * Both sides in one answer. `ours`: null while it couldn't be read. `wallets`: 'none' where that service doesn't run, so there is nothing of it to ask;
 * null while it couldn't be read. It is off only when nothing is missing and nothing is on.
 */
export function nowOf(ours: NowView | null, wallets: ActingView | 'none' | null, open: string | null): AloneNow {
  const acts: AloneActs[] = [],
    unread: string[] = [],
    stays = new Set<string>();
  if (!ours) unread.push(UNREAD.ours);
  else {
    for (const r of ours.runs)
      acts.push({
        id: r.runId,
        kind: 'strategy',
        name: r.name,
        state: r.trades ? 'on' : r.isClosing ? 'closing' : r.isCertain ? 'off' : 'unsure',
        wallet: null,
      });
    for (const o of ours.others) acts.push({ id: o.id, kind: o.kind, name: null, state: o.trades ? 'on' : 'off', wallet: null });
    for (const kind of ours.unread) unread.push(kind in UNREAD ? UNREAD[kind as keyof typeof UNREAD] : UNREAD.ours);
  }
  if (wallets === null) unread.push(UNREAD.wallets);
  const own = wallets === null || wallets === 'none' ? [] : wallets.wallets;
  for (const w of own) {
    if (!w.known) unread.push(`Your wallet ${short(w.wallet)}`);
    for (const r of w.runs) acts.push({ id: r.id, kind: 'wallet', name: null, state: 'on', wallet: w.wallet });
    for (const id of w.elsewhere) acts.push({ id, kind: 'elsewhere', name: null, state: 'on', wallet: w.wallet });
    for (const s of w.stays)
      stays.add(s.why === 'protects' ? 'Stops that protect a coin in your wallet' : 'Orders you signed for one price in your wallet');
  }
  const isOff =
    unread.length === 0 &&
    ours?.isOff === true &&
    (wallets === 'none' || (wallets !== null && wallets.isOff)) &&
    acts.every((one) => one.state === 'off');
  return {
    off: isOff,
    acts: acts.filter((one) => one.state !== 'off'),
    unread,
    wallets: own.flatMap((w) => {
      const count = w.runs.length + w.elsewhere.length;
      return count
        ? [{ wallet: w.wallet, here: open !== null && w.wallet.toLowerCase() === open.toLowerCase(), count, elsewhere: w.elsewhere.length }]
        : [];
    }),
    stays: [...stays],
  };
}

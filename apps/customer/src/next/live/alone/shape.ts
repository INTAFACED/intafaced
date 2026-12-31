/** What the two services say, as the screen's plug takes it. Pure, and every amount stays the service's own. */
import type { STRATEGY_RUNS_LIST, STRATEGY_RUNS_NOW, STRATEGY_RUNS_RESULT } from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { ActingView } from '@intafaced/onchain-desk-contract';
import type { z } from 'zod';
import { add, sign } from '../../base/dec.ts';
import type { Dec } from '../../plug';
import type { AloneActs, AloneHeld, AloneNow, AlonePays, AloneResult, AloneRun, AloneTrade } from '../../plug/alone';
import type { AlsoRun } from '../../plug/also';
import { tradePercent } from '../trade-percent';

export type RunView = z.output<(typeof STRATEGY_RUNS_LIST)['output']>['runs'][number];
type NowView = z.output<(typeof STRATEGY_RUNS_NOW)['output']>;
export type ResultView = z.output<(typeof STRATEGY_RUNS_RESULT)['output']>;

const at = (iso: string): number => Date.parse(iso);
const atOf = (iso: string | null): number | null => (iso === null ? null : at(iso));
export const coinOf = (symbol: string): string => symbol.replace(/-PERP$/, '');

/** These ends are their own press. Any other one, a new one too, is told to them. */
const BY_THEM: ReadonlySet<string> = new Set(['user_stop', 'liquidated', 'account_frozen']);
/** What lies in its account. That is known also while what it made today isn't. */
export const worthOf = (r: RunView): Dec | null => r.made?.worth ?? r.worth ?? null;
/** An account goes to the next run once it is empty. So one of them speaks for what lies there: the newest that ever began, or else the newest. */
export const isUnread = (r: RunView, all: readonly RunView[]): boolean => {
  const here = all.filter((one) => one.account === r.account);
  return here.every((one) => worthOf(one) === null) && (here.find((one) => one.startedAt !== null) ?? here[0]) === r;
};
/** Null: it can't be read right now. */
export const holdsOf = (r: Pick<RunView, 'open'>): readonly AloneHeld[] | null =>
  r.open && r.open.map((one) => ({ side: one.side, size: one.size, coin: coinOf(one.symbol), stop: one.stop }));
/** Until when the exchange takes its orders. Null: it has no permission. */
export const permissionOf = (r: Pick<RunView, 'permission'>): AloneRun['permission'] =>
  r.permission ? { until: at(r.permission.until), over: r.permission.isOver, renews: r.permission.mayRenew } : null;
const limitsOf = ({ limits }: RunView): AloneRun['limits'] => ({
  open: limits.maxOpen,
  times: limits.maxLeverage,
  day: limits.dailyLoss,
  total: limits.totalLoss,
});
const isByItself = (r: RunView): boolean => r.state === 'over' && r.ended !== null && !BY_THEM.has(r.ended.why);
/** What a run is beside the trades of the account, an idea or a copy. */
export const alsoRunOf = (r: RunView, all: readonly RunView[]): AlsoRun => ({
  id: r.runId,
  name: r.name,
  ...(r.source === 'trader' || r.symbol === null ? { coin: null, what: 'copy' as const } : { coin: coinOf(r.symbol) }),
  state: r.state,
  closing: r.isClosing,
  leaving: r.state === 'over' && r.isOnItsWay,
  holds: holdsOf(r),
  limits: limitsOf(r),
  made: madeOf(r),
  inAll: r.made?.total ?? r.madeInAll ?? null,
  began: atOf(r.startedAt),
  ended: atOf(r.stoppedAt),
  why: r.ended?.words ?? null,
  worth: worthOf(r),
  unread: isUnread(r, all),
  byItself: isByItself(r),
  permission: permissionOf(r),
  needsThem: r.needsThem === true,
});
const madeOf = ({ made }: RunView): AloneRun['made'] =>
  made && { today: made.today, total: made.total, worth: made.worth, at: at(made.asOf) };
/** `all`: every run of theirs, the newest first. Null: it is no idea but follows a trader, and stands where that is (`live/follow/copies.ts`). */
export const ideaOf = (r: RunView, all: readonly RunView[]): AloneRun | null =>
  r.source === 'trader' || r.symbol === null || r.intervalMs === null || r.orderValue === null
    ? null
    : {
        id: r.runId,
        name: r.name,
        coin: coinOf(r.symbol),
        candleMs: r.intervalMs,
        state: r.state,
        closing: r.isClosing,
        leaving: r.state === 'over' && r.isOnItsWay,
        holds: holdsOf(r),
        each: r.orderValue,
        stop: r.stopPercent,
        test: r.testId,
        limits: limitsOf(r),
        made: madeOf(r),
        inAll: r.made?.total ?? r.madeInAll ?? null,
        worth: worthOf(r),
        permission: permissionOf(r),
        needsThem: r.needsThem === true,
        unread: isUnread(r, all),
        began: atOf(r.startedAt),
        ended: atOf(r.stoppedAt),
        why: r.ended?.words ?? null,
        ownLimit: r.ended?.why === 'person_daily_loss',
        byItself: isByItself(r),
        signals: r.signals.map((one) => ({
          at: at(one.candle),
          wants: one.target,
          became: one.outcome,
          ...(one.quote && {
            quote: {
              source: at(one.quote.sourceAt),
              seen: at(one.quote.observedAt),
              signal: at(one.quote.receivedAt),
              stale: one.quote.stale,
              bid: one.quote.bid,
              ask: one.quote.ask,
            },
          }),
        })),
        log: r.log.map((one) => ({ at: at(one.at), words: one.words })),
      };

const tradeOf = (t: ResultView['trades'][number]): AloneTrade => ({
  n: t.n,
  side: t.side,
  inAt: at(t.openedAt),
  outAt: atOf(t.closedAt),
  net: t.net,
  percent: tradePercent(t.net, t.size, t.openPrice),
  ...(t.settled === undefined || sign(t.settled) === 0 ? {} : { settled: t.settled }),
});
export const resultOf = (r: ResultView): AloneResult => ({
  money: r.money,
  net: r.net,
  netPercent: r.netPercent,
  ...(r.unexplained === undefined || sign(r.unexplained) === 0 ? {} : { unexplained: r.unexplained }),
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
  armed_entry: 'Coin buys that wait for a price',
  payment: 'Payments that repeat',
} as const;
/** The service's own names, where they aren't ours. */
const CALLED: Readonly<Record<string, string>> = { ...UNREAD, wallet_orders: UNREAD.wallets };

/**
 * What lies in the accounts of the runs, each account once. An account goes to the next run once it is empty, so the newest one that says what stands
 * there says it for all. They come the newest first.
 */
export function moneyOf(runs: readonly RunView[]): { readonly worth: Dec | null; readonly trades: boolean } | null {
  const newest = new Map<string, RunView>();
  const knows = (one: RunView | undefined): boolean => one !== undefined && worthOf(one) !== null;
  for (const one of runs) if (!knows(newest.get(one.account)) && (knows(one) || !newest.has(one.account))) newest.set(one.account, one);
  // One that waits for its last signature can have its money already, so what can't be read of it isn't nothing either.
  const all = [...newest.values()]
      .map((one) => ({ worth: worthOf(one), trades: one.trades, waits: one.state === 'waiting' }))
      .filter((one) => !one.waits || one.worth === null || sign(one.worth) !== 0),
    worths = all.flatMap((one) => (one.worth === null ? [] : [one.worth]));
  if (worths.length === all.length && worths.every((one) => sign(one) === 0)) return null;
  return { worth: worths.length === all.length ? add('0', ...worths) : null, trades: all.some((one) => one.trades) };
}
/**
 * What lies in each account that the next idea can take over. `accounts`: those of the open wallet, because an idea never gets another wallet's. One where
 * something is open, or still on its way, isn't free. Null for one that can't be read.
 */
export function freeOf(runs: readonly RunView[], accounts: readonly string[]): readonly (Dec | null)[] {
  const own = new Set(accounts.map((one) => one.toLowerCase())),
    by = new Map<string, RunView[]>();
  for (const one of runs) {
    const account = one.account.toLowerCase();
    if (own.has(account)) by.set(account, [...(by.get(account) ?? []), one]);
  }
  return [...by.values()].flatMap((here) => {
    if (here.some((one) => one.state !== 'over' || one.isClosing || one.isOnItsWay || (one.open?.length ?? 0) > 0)) return [];
    const worth = here.map(worthOf).find((one) => one !== null) ?? null;
    return [here.some((one) => one.open === null) ? null : worth];
  });
}
const short = (wallet: string): string => `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;

/**
 * Both sides in one answer. `ours`: null while it couldn't be read. `wallets`: 'none' where that service doesn't run, so there is nothing of it to ask;
 * null while it couldn't be read. It is off only when nothing is missing and nothing is on.
 */
export function nowOf(ours: NowView | null, wallets: ActingView | 'none' | null, open: string | null): AloneNow {
  const acts: AloneActs[] = [],
    pays: AlonePays[] = [],
    unread = new Set<string>(),
    stays = new Set<string>();
  /** What the wallets do as our own service heard it. It counts while nobody told the app itself. */
  const heard: ActingView['wallets'] = [];
  if (!ours) unread.add(UNREAD.ours);
  else {
    for (const r of ours.runs)
      acts.push({
        id: r.runId,
        kind: 'strategy',
        name: r.name,
        state: r.isOnItsWay
          ? 'leaving'
          : r.trades
            ? 'on'
            : r.needsThem
              ? 'needs'
              : r.isClosing
                ? 'closing'
                : r.isCertain
                  ? 'off'
                  : 'unsure',
        wallet: null,
      });
    for (const o of ours.others)
      acts.push({ id: o.id, kind: o.kind, name: null, state: o.isOnItsWay ? 'leaving' : o.trades ? 'on' : 'off', wallet: null });
    for (const kind of ours.unread) unread.add(CALLED[kind] ?? UNREAD.ours);
    for (const one of ours.stillActs)
      if (one.kind === 'payment') pays.push({ id: one.id, to: one.to, amount: one.amount, every: one.every, stopping: one.isStopping });
      else
        heard.push({
          wallet: one.wallet,
          known: true,
          runs: one.orders.map((id) => ({ id, kind: 'repeat' })),
          stays: [],
          elsewhere: one.ofOtherApps,
          settled: false,
        });
  }
  if (wallets === null) unread.add(UNREAD.wallets);
  const own = wallets === null || wallets === 'none' ? heard : wallets.wallets;
  // The wallet that can't be read is named itself, so it isn't said a second time without its name.
  if (wallets !== null && own.some((w) => !w.known)) unread.delete(UNREAD.wallets);
  for (const w of own) {
    if (!w.known) unread.add(`Your wallet ${short(w.wallet)}`);
    for (const r of w.runs) acts.push({ id: r.id, kind: 'wallet', name: null, state: 'on', wallet: w.wallet });
    for (const id of w.elsewhere) acts.push({ id, kind: 'elsewhere', name: null, state: 'on', wallet: w.wallet });
    for (const s of w.stays)
      stays.add(s.why === 'protects' ? 'Stops that protect a coin in your wallet' : 'Orders you signed for one price in your wallet');
  }
  const tradesNothing =
    [...unread].every((one) => one === UNREAD.payment) &&
    ours?.tradesNothing === true &&
    (wallets === 'none' || (wallets !== null && wallets.isOff)) &&
    acts.every((one) => one.state === 'off' || one.state === 'needs');
  return {
    off: tradesNothing && unread.size === 0 && pays.length === 0 && ours?.isOff === true && acts.every((one) => one.state === 'off'),
    tradesNothing,
    ...(ours?.hasAssistantAccess && { hasAssistantAccess: true }),
    pays,
    acts: acts.filter((one) => one.state !== 'off'),
    unread: [...unread],
    wallets: own.flatMap((w) => {
      const count = w.runs.length + w.elsewhere.length;
      return count
        ? [{ wallet: w.wallet, here: open !== null && w.wallet.toLowerCase() === open.toLowerCase(), count, elsewhere: w.elsewhere.length }]
        : [];
    }),
    stays: [...stays],
  };
}

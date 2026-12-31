/**
 * One run as both sides of the app take it: the page of an idea or a copied trader, and whatever counts all that somebody has. The second stands on the first
 * picture, so this file holds only what it needs, and the rest (`shape.ts`) comes with the page.
 */
import type { STRATEGY_RUNS_LIST } from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { z } from 'zod';
import type { Dec } from '../../plug';
import type { AloneHeld, AloneRun } from '../../plug/alone';
import type { AlsoRun } from '../../plug/also';

export type RunView = z.output<(typeof STRATEGY_RUNS_LIST)['output']>['runs'][number];

export const at = (iso: string): number => Date.parse(iso);
export const atOf = (iso: string | null): number | null => (iso === null ? null : at(iso));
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
export const limitsOf = ({ limits }: RunView): AloneRun['limits'] => ({
  open: limits.maxOpen,
  times: limits.maxLeverage,
  day: limits.dailyLoss,
  total: limits.totalLoss,
});
/** An order that had left before the end has no answer yet. One that never traded sent none: `left` says what still comes of it. */
export const isLeaving = (r: RunView): boolean => r.state === 'over' && r.isOnItsWay && !r.left;
export const isByItself = (r: RunView): boolean => r.state === 'over' && r.ended !== null && !BY_THEM.has(r.ended.why);
/** What a run is beside the trades of the account, an idea or a copy. */
export const alsoRunOf = (r: RunView, all: readonly RunView[]): AlsoRun => ({
  id: r.runId,
  name: r.name,
  ...(r.source === 'trader' || r.symbol === null ? { coin: null, what: 'copy' as const } : { coin: coinOf(r.symbol) }),
  state: r.state,
  closing: r.isClosing,
  leaving: isLeaving(r),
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
export const madeOf = ({ made }: RunView): AloneRun['made'] =>
  made && { today: made.today, total: made.total, worth: made.worth, at: at(made.asOf) };

/**
 * One run as both sides of the app take it: the page of an idea or a copied trader, and whatever counts all that somebody has. The second stands on the first
 * picture, so this file holds only what it needs, and the rest (`shape.ts`) comes with the page.
 */
import type { STRATEGY_RUNS_LIST } from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { z } from 'zod';
import type { AloneHeld, AloneRun } from '../../plug/alone';

export type RunView = z.output<(typeof STRATEGY_RUNS_LIST)['output']>['runs'][number];

export const at = (iso: string): number => Date.parse(iso);
export const atOf = (iso: string | null): number | null => (iso === null ? null : at(iso));
export const coinOf = (symbol: string): string => symbol.replace(/-PERP$/, '');

/** These ends are their own press. Any other one, a new one too, is told to them. */
const BY_THEM: ReadonlySet<string> = new Set(['user_stop', 'liquidated', 'account_frozen']);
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
export const madeOf = ({ made }: RunView): AloneRun['made'] => made && { today: made.today, at: at(made.asOf) };

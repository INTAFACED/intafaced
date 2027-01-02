/** A stop or a take profit that fired and still has a part to go, said the same way on every screen. The rest takes whatever the book gives, so nothing guarantees its price. */
import type { Fired, Position } from '../plug.ts';
import { coverOf } from './cover.ts';

const WAYS = { long: ['sold', 'being sold', 'selling'], short: ['bought back', 'being bought back', 'buying back'] } as const;
/** What a stop does to a trade of this side: what is done, what still goes on, and the same in one word for a narrow line. */
export const firedWay = (side: Position['side']): readonly [string, string, string] => WAYS[side];
/** "0.0094 BTC still being sold". `size` writes an amount the way the screen does. */
export const stillGoes = (one: Pick<Position, 'side'> & { fired: Fired }, coin: string, size: (x: Fired['left']) => string): string =>
  `${size(one.fired.left)} ${coin} still ${firedWay(one.side)[1]}`;
/** "Take profit fired, 0.1696 ETH left". `left` is `targetFired.left` as the screen writes it, with its coin where there is room. */
export const targetFiredSays = (left: string): string => `Take profit fired, ${left} left`;
/** Whether it has no stop, and that is certain: one that fired and still goes on is told by itself. */
export const isWithout = (p: Pick<Position, 'stop' | 'fired' | 'guardsRead'>): boolean => coverOf({ ...p, size: '0' }).is === 'none';

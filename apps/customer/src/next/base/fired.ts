/** A stop that fired and still has a part to go, said the same way on every screen. The rest takes whatever the book gives, so nothing guarantees its price. */
import type { Fired, Position } from '../plug.ts';

const WAYS = { long: ['sold', 'being sold'], short: ['bought back', 'being bought back'] } as const;
/** What a stop does to a trade of this side: what is done, and what still goes on. */
export const firedWay = (side: Position['side']): readonly [string, string] => WAYS[side];
/** "0.0094 BTC still being sold". `size` writes an amount the way the screen does. */
export const stillGoes = (one: Pick<Position, 'side'> & { fired: Fired }, coin: string, size: (x: Fired['left']) => string): string =>
  `${size(one.fired.left)} ${coin} still ${firedWay(one.side)[1]}`;
/** Whether it has no stop, and that is certain: one that fired and still goes on is told by itself. */
export const isWithout = (p: Pick<Position, 'stop' | 'fired' | 'guardsRead'>): boolean => !p.stop && !p.fired && p.guardsRead === 'known';

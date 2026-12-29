/** With how much of their own money and at which leverage an order goes in, as one row under a review. */
import type { Dec, Preview } from '../plug.ts';
import { plain } from './dec.ts';

/** Null: it opens nothing, or the leverage isn't known. `cash`: how the page writes dollars. */
export const ownIn = ({ leverage, own, effect }: Preview, cash: (money: Dec) => string): readonly [name: string, value: string] | null =>
  leverage && own ? [effect === 'adds' ? 'Your own money, added' : 'Your own money', `${cash(own)} at ${plain(leverage)}×`] : null;

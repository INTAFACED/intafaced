/** The judge of "Can I walk away?" (`packages/spendable`), with the app's one sentence about trades without a stop. */
import { judge as judged, type How, type Judged } from '@intafaced/spendable/night/judge';
import { bareTradesLine } from '../base/bare-trades.ts';
import type { Facts } from './facts';

export { nextAt, type Judged } from '@intafaced/spendable/night/judge';
const bare: How['bare'] = (trades) => bareTradesLine(trades)?.words ?? null;
export const judge = (f: Facts, how: Omit<How, 'bare'> = {}): Judged => judged(f, { ...how, bare });

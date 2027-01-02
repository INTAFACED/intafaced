// The prices of an order as the app's own review works them out.
import { venueBound } from '../../packages/contracts/src/venue-price.ts';
import { decimal, units } from './day-there.mjs';

/** A price as the exchange takes it: five figures. */
export const figures = (price) => String(Number(Number(price).toPrecision(5)));
/** The worst price an exit may fetch, as the review shows it: a tenth past its trigger (TRADE_CLOSE_SLIPPAGE_BPS in the TEST values), by the app's own rule. */
export const worst = (side, trigger, tick) =>
  venueBound(side, { moved: decimal((units(trigger) * (side === 'sell' ? 9n : 11n)) / 10n), reference: trigger, tick });

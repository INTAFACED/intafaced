/**
 * The desk's money reviews go through the foundation's review host as they are: a futures order from the docked ticket,
 * and flatten. Nothing sends from a held key; only ⌘↵ or a click on Confirm sends, and Escape goes back with the draft intact.
 */
import type { PerpSpec } from '../box/actions';
import { getWorld } from '../box/store';
import { getUi, openForm, say } from '../box/ui';
import { estimate } from './Desk';
import { getWs } from './ws';

export const reviewOpen = () => getUi().open;

/** The coin size the ticket shows, as the decimal text the review takes. */
const coinSize = (qty: number) => qty.toPrecision(6).replace(/\.?0+$/, '');

export function openPerpReview(coin: string) {
  const d = getWs().draft;
  const e = estimate(coin, d);
  if (e.problem) return say(e.problem);
  if (d.type === 'stop') return say('Stop orders have no review in this trial yet', 'Use Market or Limit');
  if (d.tpsl && (d.tp || d.sl)) return say('Targets and stops are set after the order fills', 'Clear TP / SL, then review');
  const spec: PerpSpec = {
    form: 'trade',
    market: 'perp',
    side: d.side === 'long' ? 'buy' : 'sell',
    coin,
    size: d.unit === 'coin' ? d.size.trim() : coinSize(e.qty),
    leverage: String(e.lev),
    type: d.type,
    ...(d.type === 'limit' ? { price: d.price.trim() } : {}),
    ...(d.reduceOnly ? { reduceOnly: true } : {}),
  };
  openForm(spec, true);
}

export function openFlatten() {
  if (!getWorld().positions.length) return say('You have no positions to flatten');
  openForm({ form: 'flatten' }, true);
}

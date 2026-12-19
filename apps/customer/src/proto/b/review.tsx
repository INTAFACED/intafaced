import { perpDraft, type PerpSpec } from '../box/actions';
import { getWorld } from '../box/store';
import { doAction, getUi, openForm, say } from '../box/ui';
import { estimate } from './Desk';
import { getWs } from './ws';

export const reviewOpen = () => getUi().open;

const coinSize = (qty: number) => qty.toPrecision(6).replace(/\.?0+$/, '');

export function perpSpecOf(coin: string): PerpSpec | null {
  const d = getWs().draft;
  if (d.type === 'stop') return null;
  const e = estimate(coin, d);
  return {
    ...perpDraft(d.side === 'long' ? 'buy' : 'sell', coin, d.unit === 'coin' ? d.size.trim() : coinSize(e.qty)),
    leverage: String(e.lev),
    type: d.type,
    ...(d.type === 'limit' ? { price: d.price.trim() } : {}),
    ...(d.reduceOnly ? { reduceOnly: true } : {}),
  };
}

export function openPerpReview(coin: string) {
  const d = getWs().draft;
  const e = estimate(coin, d);
  if (e.problem) return say(e.problem);
  if (d.type === 'stop') return say('Stop orders have no review in this trial yet', 'Use Market or Limit');
  if (d.tpsl && (d.tp || d.sl)) return say('Targets and stops are set after the order fills', 'Clear TP / SL, then review');
  const spec = perpSpecOf(coin);
  if (spec) openForm(spec, true);
}

export function openFlatten() {
  if (!getWorld().positions.length) return say('You have no positions to flatten');
  doAction('flatten', { kind: 'balance', account: 'futures' });
}

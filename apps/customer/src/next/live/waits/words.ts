/** What a waiting order waits for and does, in the words a person would use. */
import { ONE, mul, num, parse } from '../say/seen';
import { coinOf, shown } from '../orders/words';
import type { Dec, Draft, Market, MarketId, Size } from '../../plug';
import type { Away, CandleStep, When } from '../../plug/waits';

const LENGTH: Readonly<Record<CandleStep, string>> = {
  '5m': '5 minutes',
  '15m': '15 minutes',
  '1h': 'the hour',
  '4h': '4 hours',
  '1d': 'the day',
};

/** "BTC closes the hour below 44,000" */
export function waitsFor(market: MarketId, when: When): string {
  if (when.is === 'watch') return `${coinOf(market)} ${when.says}`;
  const [name, at] = [coinOf(market), shown(when.price)];
  return when.is === 'touch'
    ? `${name} ${when.way === 'up' ? 'rises' : 'falls'} to ${at}`
    : `${name} closes ${LENGTH[when.step]} ${when.way === 'up' ? 'above' : 'below'} ${at}`;
}

/** The same once it has happened, with the price that did it. */
export function came(market: MarketId, when: When, price: Dec): string {
  if (when.is === 'watch') return `${coinOf(market)} ${when.past}, with the price at ${shown(price)}`;
  const [name, at] = [coinOf(market), shown(when.price)];
  return when.is === 'touch'
    ? `${name} ${when.way === 'up' ? 'rose' : 'fell'} to ${at}`
    : `${name} closed ${LENGTH[when.step]} at ${shown(price)}, ${when.way === 'up' ? 'over' : 'under'} your ${at}`;
}

const sizeWords = (size: Size, market: Market | null, coin: string): string =>
  size.in === 'risk'
    ? `risk ${shown(size.amount)} ${market?.quote ?? ''}`.trim()
    : `${shown(size.amount)} ${size.in === 'quote' ? (market?.quote ?? '') : coin}`.trim();
const partOf = (share: Dec): string => {
  const part = parse(share);
  return part >= ONE ? '' : part === ONE / 2n ? 'half of ' : `${num(mul(part, 100n * ONE), 2)}% of `;
};
const at = (price: Dec | 'entry'): string => (price === 'entry' ? 'entry' : shown(price));
const joined = (...parts: readonly (string | false | undefined)[]): string => parts.filter(Boolean).join(', ');

/** "close half of BTC", "long ETH, 500 USDC, stop 1,617", and with `away` "stop 2% away" */
export function actWords(draft: Draft | null, market: (id: MarketId) => Market | null, away: Away = {}): string {
  if (!draft) return 'tell me';
  const one = 'market' in draft && draft.market ? market(draft.market) : null;
  const coin = 'market' in draft && draft.market ? coinOf(draft.market) : '';
  switch (draft.do) {
    case 'open':
      return joined(
        `${one?.kind === 'spot' ? (draft.side === 'long' ? 'buy' : 'sell') : draft.side} ${coin}`,
        sizeWords(draft.size, one, coin),
        draft.kind === 'limit' && draft.price && `at ${at(draft.price)}`,
        draft.leverage && `${shown(draft.leverage)}×`,
        draft.stop !== 'none' && `stop ${away.stop ? `${shown(away.stop)}% away` : at(draft.stop)}`,
        draft.target !== 'none' && `target ${away.target ? `${shown(away.target)}% away` : at(draft.target)}`,
      );
    case 'ladder':
      return joined(
        `${draft.side} ${coin} with ${draft.count} orders`,
        sizeWords(draft.size, one, coin),
        `from ${at(draft.from)} to ${at(draft.to)}`,
        draft.stop !== 'none' && `stop ${at(draft.stop)}`,
        draft.target !== 'none' && `target ${at(draft.target)}`,
      );
    case 'close':
      return joined(
        `close ${partOf(draft.share)}${coin}`,
        draft.kind === 'limit' && draft.price && `at ${at(draft.price)}`,
        draft.stopTo && `stop to ${at(draft.stopTo)}`,
        draft.targetTo && `take profit to ${at(draft.targetTo)}`,
      );
    case 'protect':
      return `${coin} ${joined(
        draft.stop === 'none' ? 'remove stop loss' : draft.stop !== 'keep' && `stop to ${at(draft.stop)}`,
        draft.target === 'none' ? 'remove take profit' : draft.target !== 'keep' && `take profit to ${at(draft.target)}`,
      )}`;
    case 'flip':
      return `turn ${coin} around`;
    case 'close all': {
      const part = draft.share ? partOf(draft.share) : '';
      return draft.only || draft.except ? `close ${part}several positions` : `close ${part}everything`;
    }
    case 'leave':
      return 'get ready to walk away';
    case 'protect all':
      return 'set a stop on several positions';
    case 'cancel':
      return coin ? `cancel the ${coin} orders` : 'cancel the orders';
    default:
      return 'change something else';
  }
}

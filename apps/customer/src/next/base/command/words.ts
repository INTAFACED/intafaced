/** A draft in a few words, as a row and as what it means. */
import { leaveTitle } from '../leave-words.ts';
import type { Aim, Dec, Draft, Market, MarketId, Outcome, Size, Trail } from '../../plug.ts';
import { abs, cmp, isDec, mul, plain as short, round, sign } from '../dec.ts';
import { assertNever } from '../exhaustive.ts';
import { percent, price, size } from '../format.ts';
import { plainly } from './number-read.ts';
import { cap } from './cap.ts';

export const comma = (a: Dec): string => {
  const [w = '', f] = short(a).split('.');
  return w.replace(/\B(?=(\d{3})+$)/g, ',') + (f ? `.${f}` : '');
};
/** Money and amounts as a sentence shows them: "1,240.50". `most`: how many digits behind the point when it isn't money. */
export const cash = (a: Dec, plus = false, most = 2): string => {
  const r = round(a, most === 2 && cmp(abs(a), '0.01') < 0 && sign(a) ? 6 : most, 'half-up'),
    t = comma(abs(r));
  return `${sign(r) < 0 ? '−' : plus && sign(r) > 0 ? '+' : ''}${most !== 2 ? t : /\.\d$/.test(t) ? `${t}0` : t.includes('.') ? t : `${t}.00`}`;
};

function sizeWords(s: Size, m: Market | undefined): string {
  switch (s.in) {
    case 'risk':
      return `risk ${comma(s.amount)} ${m?.quote ?? ''}`.trim();
    case 'quote':
      return `${comma(s.amount)} ${m?.quote ?? ''}`.trim();
    case 'base':
      return `${comma(s.amount)} ${m?.base ?? ''}`.trim();
    case 'free':
      return cmp(s.amount, '1') === 0
        ? 'max'
        : `${percent(s.amount, { plus: false, places: 0 })} of free ${m?.kind === 'spot' ? m.quote || 'cash' : 'margin'}`;
    default:
      return assertNever(s, 'size unit');
  }
}

export function moveTitle(d: Extract<Draft, { do: 'move orders' }>, name: string): string {
  const which = d.side === 'buy' ? 'bids' : d.side === 'sell' ? 'asks' : 'orders';
  return `Move the ${name} ${which} ${sign(d.by.amount) > 0 ? 'up' : 'down'}`;
}

/** "50% at 60,000, 50% at 65,000". */
export const aimWords = (aims: readonly Aim[], at: (p: Dec) => string): string =>
  aims.map((x) => `${percent(x.share, { plus: false, places: 0 })} at ${at(x.at)}`).join(', ');
/** A stop that follows the price says by how much, beside where it begins. */
const behind = (trail: Trail | undefined): string =>
  trail ? `, follows ${trail.by === 'percent' ? `${short(trail.away)}%` : `$${comma(trail.away)}`} behind` : '';
export function describe(d: Draft, by: ReadonlyMap<MarketId, Market>, label: (m: Market) => string): { title: string; note: string } {
  const m = 'market' in d && d.market ? by.get(d.market) : undefined,
    name = m ? label(m) : 'market' in d ? (d.market ?? '') : '';
  const at = (p: Dec): string => (m ? price(p, m.priceStep(p)) : comma(p));
  switch (d.do) {
    case 'open': {
      const verb = m?.kind === 'spot' ? (d.side === 'long' ? 'Buy' : 'Sell') : cap(d.side);
      return {
        title: `${verb} ${name}, ${sizeWords(d.size, m)}${d.spread ? ` over ${d.spread.minutes} minutes` : ''}`,
        note: [
          d.spread ? 'in pieces' : d.kind === 'limit' && d.price ? `at ${at(d.price)}` : 'at market',
          d.stop === 'none' ? (m?.kind === 'spot' ? '' : 'no stop') : `stop ${at(d.stop)}${behind(d.trail)}`,
          d.targets ? `take profits ${aimWords(d.targets, at)}` : d.target !== 'none' && `take profit ${at(d.target)}`,
          d.leverage && `${short(d.leverage)}× ${d.marginMode ?? ''}`.trim(),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'ladder':
      return {
        title: `${cap(d.side)} ${name}, ${sizeWords(d.size, m)}`,
        note: [
          `${d.count} orders from ${at(d.from)} to ${at(d.to)}`,
          d.stop === 'none' ? 'no stop' : `stop ${at(d.stop)}`,
          d.target !== 'none' && `take profit ${at(d.target)}`,
          d.leverage && `${short(d.leverage)}× ${d.marginMode ?? ''}`.trim(),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'close': {
      const all = cmp(d.share, '1') >= 0,
        part = cmp(d.share, '0.5') === 0 ? 'half' : percent(d.share, { plus: false, places: 0 });
      return {
        title:
          // a coin he owns is sold, a trade is closed
          m?.kind === 'spot' ? `Sell ${all ? 'all' : part} of your ${m.base}` : `Close ${all ? '' : `${part} of `}${name}`,
        note: [
          d.kind === 'limit' && d.price ? `at ${at(d.price)}` : 'at market',
          d.stopTo && `stop to ${d.stopTo === 'entry' ? 'entry' : at(d.stopTo)}`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'flip':
      return { title: `Reverse ${name}`, note: 'closes it and opens the other side' };
    case 'close all': {
      const names = (ids: readonly MarketId[]): string =>
        ids
          .map((id) => {
            const x = by.get(id);
            return x ? label(x) : id;
          })
          .join(', ');
      const part =
        d.share && cmp(d.share, '1') < 0
          ? cmp(d.share, '0.5') === 0
            ? 'half of '
            : `${percent(d.share, { plus: false, places: cmp(d.share, '0.99') > 0 ? 1 : 0 })} of `
          : '';
      return {
        title: d.only
          ? `Close ${part}${names(d.only)}`
          : d.except?.length
            ? `Close ${part}everything except ${names(d.except)}`
            : `Close ${part}everything${d.orders ? ', cancel all orders' : ''}`,
        note: 'at market',
      };
    }
    case 'protect':
      return {
        title: `Protect ${name}`,
        note: [
          d.stop !== 'keep' &&
            (d.stop === 'none' ? 'no stop' : d.stop === 'entry' ? 'stop to entry' : `stop ${at(d.stop)}${behind(d.trail)}`),
          d.targets
            ? `take profits ${aimWords(d.targets, at)}`
            : d.target !== 'keep' && (d.target === 'none' ? 'no take profit' : `take profit ${at(d.target)}`),
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'leave':
      return { title: leaveTitle(d), note: 'before you walk away' };
    case 'protect all': {
      const each = d.stops.map(({ market, stop }) => {
        const x = by.get(market);
        if (stop === 'entry') return x?.base ?? market;
        return `${x?.base ?? market} ${x ? price(stop, x.priceStep(stop)) : comma(stop)}`;
      });
      return {
        title: `Stop ${d.stops.every((one) => one.stop === 'entry') ? 'to entry ' : ''}on ${d.stops.length} open trades`,
        note: [...each.slice(0, 3), ...(each.length > 3 ? [`${each.length - 3} more`] : [])].join(' · '),
      };
    }
    case 'change order':
      return {
        title: 'Change the order',
        note: [d.price && `price ${comma(d.price)}`, d.size && `size ${comma(d.size)}`].filter(Boolean).join(' · '),
      };
    case 'move orders': {
      const by = d.by.in === 'share' ? percent(abs(d.by.amount), { plus: false, places: 2 }) : at(abs(d.by.amount));
      return { title: moveTitle(d, name), note: `by ${by}` };
    }
    case 'cancel':
      return { title: name ? `Cancel the ${name} orders` : d.orders === 'all' ? 'Cancel all orders' : 'Cancel the order', note: '' };
    case 'leverage':
      return { title: `${name} at ${short(d.leverage)}×`, note: d.marginMode };
    case 'margin':
      return {
        title: d.change === 'add' ? `Add margin to ${name}` : `Take margin out of ${name}`,
        note: `${cash(d.amount)} ${m?.quote ?? ''}`.trim(),
      };
    case 'withdraw':
      return { title: `Send out ${comma(d.amount)} ${d.asset}`, note: `to ${d.to.slice(0, 6)}…${d.to.slice(-4)}` };
    default:
      return assertNever(d, 'draft');
  }
}
/**
 * How many orders of a ladder are there, counted by what became of each: the leverage that was set first is none of them, and one that is there without its
 * target is one of them.
 */
function laddered(count: number, o: Extract<Outcome, { result: 'accepted' }>, m: Market | undefined): string {
  const each = o.parts?.filter((p) => p.placed !== undefined) ?? [],
    there = each.filter((p) => p.placed),
    bare = there.filter((p) => p.state !== 'done').length,
    filled = cmp(o.filled, '0') > 0 ? `${m ? size(o.filled, m.sizeStep) : o.filled}${m ? ` ${m.base}` : ''} filled at once` : null;
  if (!each.length) return 'Not every order is confirmed. Check your orders.';
  const said =
    there.length === count
      ? filled
        ? `All ${count} orders are in, and ${filled}.`
        : `All ${count} orders ${bare ? 'are in' : 'wait'}.`
      : `${there.length} of ${count} orders ${there.length === 1 ? 'is' : 'are'} in${filled ? `, and ${filled}` : ''}. The rest ${count - there.length === 1 ? 'was' : 'were'} not placed.`;
  // Whatever ends a ladder ends it at once, so this is about one of them at most. Its stop can be missing, or have been set by itself afterwards.
  return bare
    ? `${said} ${there.length === 1 ? 'It' : 'One of them'} didn’t get the stop loss or take profit you asked for. Check it.`
    : said;
}
/** What happened, in the past tense. Never "closed" while a part is open, and never silent about a stop that doesn't stand. */
export function answered(d: Draft, o: Extract<Outcome, { result: 'accepted' }>, m: Market | undefined): string {
  const open = o.parts?.filter((p) => p.state !== 'done').length ?? 0,
    at = (p: Dec): string => (m ? price(p, m.priceStep(p)) : comma(p));
  if (open && d.do === 'move orders') {
    const stays = o.parts!.filter((p) => p.state !== 'done').map((p) => p.words);
    return `${o.parts!.length - open} of ${o.parts!.length} moved. ${stays.join('. ')}.`;
  }
  if (d.do === 'ladder') return laddered(d.count, o, m);
  if (open) return `${o.parts!.length - open} of ${o.parts!.length} went through. Look at the rest.`;
  switch (d.do) {
    case 'open':
    case 'close': {
      if (cmp(o.filled, '0') <= 0) return `The order waits${d.price ? ` at ${at(d.price)}` : ''}.`;
      const stop = d.do === 'open' && d.stop !== 'none' ? (o.protected ? ' Its stop stands.' : ' Its stop doesn’t stand yet.') : '';
      return `${d.do === 'open' ? (d.side === 'long' ? 'Bought' : 'Sold') : 'Closed'} ${m ? size(o.filled, m.sizeStep) : o.filled} ${m?.base ?? ''}${o.price ? ` at ${at(o.price)}` : ''}.${stop}`;
    }
    case 'close all':
      return d.share && cmp(d.share, '1') < 0
        ? 'Closed the requested part.'
        : d.only || d.except?.length
          ? 'Closed.'
          : 'Everything is closed.';
    case 'flip':
      return 'Reversed.';
    case 'move orders':
      return `${o.parts?.length ?? 0} ${o.parts?.length === 1 ? 'order' : 'orders'} moved.`;
    case 'cancel':
      return 'Cancelled.';
    case 'margin':
      return d.change === 'add' ? 'The margin is in.' : 'The margin is out.';
    case 'withdraw':
      return 'Accepted. It is on its way out.';
    case 'leave':
      return 'Done. Check whether you can go.';
    case 'protect all': {
      // Only those that were sent: one that the review left as it was may have no stop.
      const set = new Set(o.parts?.map((p) => p.market)).size;
      return set ? `${set} ${set === 1 ? 'stop' : 'stops'} set.` : 'Changed.';
    }
    case 'protect':
    case 'change order':
    case 'leverage':
      return 'Changed.';
    default:
      return assertNever(d, 'draft');
  }
}
/** What must be the same when Enter lands: the market, the side and how much. Prices that follow the market may move; the review fixes them. */
export function meaning(d: Draft | null): string {
  if (!d) return '';
  const m = 'market' in d ? (d.market ?? '') : '';
  if (d.do === 'open')
    return [
      'open',
      m,
      d.side,
      d.size.in,
      d.size.amount,
      d.kind,
      d.price ?? '',
      d.stop === 'none',
      d.leverage ?? '',
      d.marginMode ?? '',
    ].join('|');
  if (d.do === 'protect') return ['protect', m, d.stop === 'none', d.target === 'none'].join('|');
  if (d.do === 'protect all') return ['protect all', ...d.stops.map((one) => one.market)].join('|');
  return JSON.stringify(d);
}
/** What a person types for one amount: "88,000", "88k", "0,5", "$1.5k". Null when it isn't one clear number. */
export function amountOf(raw: string): Dec | null {
  const m = /^\$?\s*([\d.,\s]+?)\s*(k)?$/i.exec(raw.trim());
  if (!m) return null;
  const t = plainly(m[1]!.replace(/\s/g, ''));
  if (!isDec(t)) return null;
  return m[2] ? mul(t, '1000', 'half-up') : short(t);
}

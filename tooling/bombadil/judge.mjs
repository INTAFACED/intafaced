// What may never be, worked out from what the exchange holds and what left the browser. No screen in here: that is rules.ts.
// Everything in decimal text, compared as whole numbers of 10^-18. Each answer names its rule, so one broken rule never hides another.
import { wayOfYes } from './moved.mjs';

export const units = (text) => {
  const m = /^(-?)(\d+)(?:\.(\d{1,18}))?$/.exec(
    String(text ?? '')
      .replace(/,/g, '')
      .trim(),
  );
  return m ? BigInt(`${m[1]}${m[2]}${(m[3] ?? '').padEnd(18, '0')}`) : null;
};
/** The most of `amount` that an exchange takes in whole steps, as it is written. */
export const inSteps = (amount, step) => {
  const [all, one] = [units(amount), units(step)];
  const most = String(all - (all % one)).padStart(19, '0');
  return `${most.slice(0, -18)}.${most.slice(-18)}`.replace(/\.?0+$/, '');
};
const ordersOf = (intent) => (intent?.kind === 'place_order' ? [intent] : intent?.kind === 'place_orders' ? intent.orders : []);
/** The order a person meant: the first that is no exit of another one. */
const main = (sent) => ordersOf(sent.intent).find((o) => !o.parentClientOrderKey) ?? null;
const SETTLES = 10_000;
/** How many orders one yes sends, into a trade and out of one. */
function allows({ words, label }) {
  const about = `${words} ${label ?? ''}`;
  // Dollars that go somewhere are no order (moved.mjs). "Confirm close and cancel all" closes too.
  if ((/cancel/i.test(words) && !/close/i.test(words)) || wayOfYes({ words })) return { in: 0, out: 0 };
  // One-click trading: one press is one order, and the way it goes stands in it.
  if (/^One (press|row): /.test(words)) return /: Close/.test(words) ? { in: 0, out: 1 } : { in: 1, out: 0 };
  // The phone says "Hold to turn BTC around".
  if (/reverse|\bturn \w+ around/i.test(about)) return { in: 1, out: 1 };
  // A ladder is one yes for each of its rungs, whichever way it goes.
  const rungs = Number(/with (\d+) orders/i.exec(about)?.[1] ?? 1);
  if (/close|half|reduce|sell/i.test(about))
    return { in: /sell/i.test(about) ? rungs : 0, out: /\ball\b|every/i.test(about) ? Infinity : 1 };
  return { in: rungs, out: 0 };
}
/** The way a yes to a new order goes, where its words say so. */
function wayOf({ words, review }) {
  const turns = /(?:→|into a) (long|short)/i.exec(review ?? '');
  const way = (
    /reverse/i.test(words) ? turns : /^(?:Confirm|Hold to|One (?:press|row):).*?\b(buy|sell|long|short)\b/i.exec(words)
  )?.[1]?.toLowerCase();
  return way ? (/buy|long/.test(way) ? 'buy' : 'sell') : null;
}

/** `settles`: for how long something may be wrong before it counts. With 0 it says what is wrong at this moment already. */
export function judge({ at, positions, orders, yes, sent, elsewhere = 0, marks = [], settles = SETTLES }) {
  const wrong = [];
  const say = (rule, what) => wrong.push({ rule, what });
  const meant = new Map();
  for (const one of sent) if (main(one) && !meant.has(one.name)) meant.set(one.name, one);

  // Nothing is sent that nobody said yes to, and one yes sends one order. Each order takes the newest yes before it that means its kind and its market.
  const left = yes.map((y) => ({ ...y, ...allows(y), goes: wayOf(y) }));
  for (const one of meant.values()) {
    const o = main(one);
    const coin = o.symbol.replace(/^\w+:/, '').split('-')[0];
    const way = o.reduceOnly ? 'out' : 'in';
    const mine = left.findLast(
      (y) =>
        y.at <= one.at + 250 &&
        one.at - y.at < 45_000 &&
        y[way] > 0 &&
        (way === 'out' || !y.goes || y.goes === o.side) &&
        (!y.review || y.review.includes(coin)),
    );
    if (!mine) say('sentOnlyAfterYes', `${o.side} ${o.amount} ${o.symbol} left without a press of its own (${one.name.split(':').at(-1)})`);
    else {
      mine[way]--;
      one.said = mine;
    }
  }

  // What was reviewed is what was sent: the side, the market and the amount.
  for (const one of meant.values()) {
    const o = main(one);
    const words = one.said?.review ?? '';
    if (
      !/^(Confirm|Hold to|One press)\b/.test(one.said?.words ?? '') ||
      !words ||
      /with \d+ orders/.test(one.said.label) ||
      (o.reduceOnly && /\ball\b/i.test(`${one.said.words} ${one.said.label}`))
    )
      continue;
    const coin = o.symbol.replace(/^\w+:/, '').split('-')[0];
    const amounts = (words.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(units);
    const side = o.reduceOnly
      ? /\b(close|half|reduce|sell|buy|reverse|turn \w+ around)/i
      : o.side === 'buy'
        ? /\b(buy|long|reverse|turn \w+ around|add)\b/i
        : /\b(sell|short|reverse|turn \w+ around|add)\b/i;
    if (!words.includes(coin) || !side.test(words) || !amounts.includes(units(o.amount)))
      say('reviewedIsSent', `the review said "${words.slice(0, 120)}", sent was ${o.side} ${o.amount} ${o.symbol}`);
    // So are the price of a limit order and the price its stop goes off at. ears.js cuts a long review off, and then what is missing proves nothing.
    const stop = ordersOf(one.intent).find((x) => x.trigger?.role === 'stop_loss');
    for (const [what, price] of [
      ['limit', o.type === 'limit' && !o.trigger ? o.price : null],
      ['stop loss', stop?.trigger.price],
    ])
      if (price && words.length < 890 && !amounts.includes(units(price)))
        say('reviewedIsSent', `the review said "${words.slice(0, 200)}", and the ${what} price sent was ${price}`);
  }

  // A trade that is gone leaves no exit behind that could open the other way, and no exit is larger than its trade.
  for (const o of orders) {
    if (!o.reduceOnly || o.waits || (o.parent && orders.some((p) => p.id === o.parent))) continue;
    const trade = positions.find((p) => p.market === o.market);
    if (!trade) say('noExitWithoutTrade', `${o.role ?? 'an exit'} ${o.side} ${o.left} ${o.market} waits, and no trade is open`);
    else if ((trade.side === 'long') === (o.side === 'buy'))
      say('exitsPointOut', `${o.role ?? 'an exit'} would ${o.side} more of the ${trade.side} in ${o.market}`);
  }

  // An order that says it protects does: what a person sent with a stop has one a moment after it filled.
  for (const trade of positions) {
    const last = [...meant.values()]
      .filter(
        (one) =>
          main(one).symbol === trade.market &&
          !main(one).reduceOnly &&
          (main(one).side === 'buy') === (trade.side === 'long') &&
          one.went.startsWith('accepted'),
      )
      .at(-1);
    const stop = last && ordersOf(last.intent).find((o) => o.trigger?.role === 'stop_loss');
    const withStop = !!stop;
    // A price that jumped past the stop let it go off, and in a gap it may find nobody to trade with.
    const long = trade.side === 'long';
    const went = marks.some(
      (m) => stop && m.at > last.at && m.market === trade.market && (long ? m.price <= stop.trigger.price : m.price >= stop.trigger.price),
    );
    // A stop that still waits for its entry counts only while that one is filling. Together they cover what was sent with one, as far as it is still open.
    const covers = orders
      .filter((o) => o.market === trade.market && o.role === 'stop_loss' && o.reduceOnly)
      .filter((o) => !o.waits || (o.parent && orders.some((p) => p.id === o.parent)))
      .reduce((sum, o) => sum + (units(o.left) ?? 0n), 0n);
    // Of an order that is still filling only what filled: the rest lies in the book.
    const rests = orders.find(
      (o) => last && o.market === trade.market && !o.reduceOnly && !o.role && units(o.price) === units(main(last).price),
    );
    const [open, sentWith] = [units(trade.size) ?? 0n, (units(stop?.amount) ?? 0n) - (units(rests?.left) ?? 0n)];
    const has = covers > 0n && covers >= (open < sentWith ? open : sentWith);
    // What they did in this market afterwards may have taken the stop away. In another market it can't.
    const here = (intent) => !/"symbol"/.test(JSON.stringify(intent ?? '')) || JSON.stringify(intent).includes(`"${trade.market}"`);
    // Nor can one that never went, or another order the same way: that one only adds.
    const takes = ({ intent, name }) =>
      intent?.kind?.startsWith('place_order')
        ? ordersOf(intent).some((o) => o.reduceOnly || (o.side === 'buy') !== long)
        : /cancel|order|exit|protect|change/i.test(intent?.kind ?? name);
    const since = sent.some((one) => one.at > last?.at && !/^(refused|never arrived)/.test(one.went) && takes(one) && here(one.intent));
    if (withStop && !has && !since && !went && elsewhere < last.at && at - last.at > settles)
      say('sentWithStopHasStop', `${trade.side} ${trade.size} ${trade.market} was sent with a stop, and none stands`);
  }
  return wrong;
}

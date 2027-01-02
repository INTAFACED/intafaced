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
export const main = (sent) => ordersOf(sent.intent).find((o) => !o.parentClientOrderKey) ?? null;
/** A stop loss, and no order that enters on a breakout: the exchange calls the trigger of both the same. */
export const protects = (o) => !!o.reduceOnly && (o.trigger ?? o).role === 'stop_loss';
const SETTLES = 10_000;
const coinOf = (symbol) =>
  String(symbol ?? '')
    .replace(/^\w+:/, '')
    .split('-')[0];
const numbers = (words) => (words.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(units);
/** ears.js cuts a long review off, and then what is missing proves nothing. */
const isWhole = ({ review }) => (review?.length ?? 0) < 890;
/** A yes that turns a trade around. The phone says "Hold to turn BTC around". */
export const turnsAround = ({ words, label }) => /reverse|\bturn \w+ around/i.test(`${words} ${label ?? ''}`);
/** What changes something that waits already, or sets a stop or a target by itself. */
export const changes = ({ intent }) =>
  /^(cancel_orders?|protect|move_trigger|stop_loss|take_profit|trailing_stop)$/.test(intent?.kind ?? '');
/** The newest yes before this one that speaks of its market, or of several at once. */
const yesFor = (one, yes, is = () => true) => {
  const coin = coinOf(one.intent.symbol ?? one.intent.orders?.[0]?.symbol);
  return yes.findLast(
    (y) =>
      y.at <= one.at + 250 &&
      one.at - y.at < 45_000 &&
      !wayOfYes(y) &&
      (!y.review ||
        !isWhole(y) ||
        y.review.includes(coin) ||
        /\b(all|every|\d+ (orders|positions|stops|trades))\b/i.test(`${y.words} ${y.label}`)) &&
      is(y),
  );
};
/** How many orders one yes sends, into a trade and out of one. */
function allows({ words, label }) {
  const about = `${words} ${label ?? ''}`;
  // Dollars that go somewhere are no order (moved.mjs). "Confirm close and cancel all" closes too.
  if ((/cancel/i.test(words) && !/close/i.test(words)) || wayOfYes({ words })) return { in: 0, out: 0 };
  // A stop, a target or the leverage that is set or moved opens nothing and closes nothing.
  if (
    /^(?:Hold to |Review · )?(?:set|move|change|remove)\b.*\b(?:stops?|take profits?|trailing|leverage|margin)\b/i.test(
      words.startsWith('Confirm by') ? (label ?? '') : words,
    )
  )
    return { in: 0, out: 0 };
  // One-click trading: one press is one order, and the way it goes stands in it.
  if (/^One (press|row): /.test(words)) return /: Close/.test(words) ? { in: 0, out: 1 } : { in: 1, out: 0 };
  if (turnsAround({ words, label })) return { in: 1, out: 1 };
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
export function judge({
  at,
  positions,
  orders,
  yes,
  sent,
  elsewhere = {},
  marks = [],
  settles = SETTLES,
  cutUntil = 0,
  looked = () => {},
}) {
  const wrong = [];
  const say = (rule, what) => wrong.push({ rule, what });
  const meant = new Map();
  for (const one of sent) if (main(one) && !meant.has(one.name)) meant.set(one.name, one);

  // Nothing is sent that nobody said yes to, and one yes sends one order. Each order takes the newest yes before it that means its kind and its market.
  const left = yes.map((y) => ({ ...y, ...allows(y), goes: wayOf(y) }));
  for (const one of meant.values()) {
    const o = main(one);
    const coin = coinOf(o.symbol);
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
    const coin = coinOf(o.symbol);
    const amounts = numbers(words);
    const side = o.reduceOnly
      ? /\b(close|half|reduce|sell|buy|reverse|turn \w+ around)/i
      : o.side === 'buy'
        ? /\b(buy|long|reverse|turn \w+ around|add)\b/i
        : /\b(sell|short|reverse|turn \w+ around|add)\b/i;
    if (!words.includes(coin) || !side.test(words) || !amounts.includes(units(o.amount)))
      say('reviewedIsSent', `the review said "${words.slice(0, 120)}", sent was ${o.side} ${o.amount} ${o.symbol}`);
    // Nobody reads a review before one press, so there the worst price of an order at the market stands beside the key.
    const atOnce = /^One press: /.test(one.said.words);
    // So are the price of a limit order and the price its stop goes off at.
    const stop = ordersOf(one.intent).find(protects);
    for (const [what, price] of [
      ['stop entry', o.reduceOnly ? null : o.trigger?.price],
      ['limit', o.type === 'limit' && !o.trigger ? o.price : null],
      ['stop loss', stop?.trigger.price],
      ['worst', atOnce && o.type === 'market' && !o.trigger && !o.reduceOnly ? o.price : null],
    ])
      if (price && isWhole(one.said) && !amounts.includes(units(price)))
        say('reviewedIsSent', `the review said "${words.slice(0, 200)}", and the ${what} price sent was ${price}`);
    // So does its stop, or that it has none. One that it names and doesn't send is the one of the trade it adds to.
    if (
      (atOnce || /^(At|Fills now, up to) [\d.,]+/.test(words)) &&
      !o.reduceOnly &&
      !stop &&
      /-PERP$/.test(o.symbol) &&
      !/no stop/i.test(words)
    ) {
      const adds = one.had === undefined || (one.had && (one.had.side === 'long') === (o.side === 'buy'));
      if (!/\bSL [\d.,]+/.test(words) || !adds)
        say('reviewedIsSent', `beside the key stood "${words.slice(0, 200)}", and it left without a stop`);
    }
  }

  // A reversal closes first and only closes. The other side opens when nothing of the old one is open any more, with the stop that its review names.
  for (const one of meant.values()) {
    const o = main(one);
    if (o.reduceOnly || !one.said || !turnsAround(one.said)) continue;
    const first = [...meant.values()].some(
      (x) => main(x).reduceOnly && main(x).symbol === o.symbol && x.said === one.said && x.at <= one.at,
    );
    if (!first) say('turnsWhenFlat', `${o.side} ${o.amount} ${o.symbol} opened the other side, and nothing was closed before it`);
    if (one.had && (one.had.side === 'long') !== (o.side === 'buy'))
      say('turnsWhenFlat', `${o.side} ${o.amount} ${o.symbol} left while ${one.had.size} of the old ${one.had.side} was still open`);
    if (!ordersOf(one.intent).some(protects) && isWhole(one.said) && !/\bno stop/i.test(one.said.review ?? ''))
      say('turnsWhenFlat', `the other side of ${o.symbol} left without a stop, and its review didn’t say so`);
  }

  // Nothing that waits is cancelled, and no stop is set or moved, without a yes of its own that names its price.
  const changed = new Map();
  for (const one of sent) if (changes(one) && !changed.has(one.name)) changed.set(one.name, one);
  for (const one of changed.values()) {
    const { kind, triggerPrice, symbol } = one.intent;
    const price = units(triggerPrice);
    const names = (y) =>
      /^cancel/.test(kind) ||
      !y.review ||
      !isWhole(y) ||
      // A row of the book names the side and the coin alone.
      /^One row: /.test(y.words) ||
      (price === null ? /stop|trail|take profit/i.test(`${y.words} ${y.review}`) : numbers(y.review).includes(price));
    if (!yesFor(one, yes, names)) {
      say(
        'changesOnlyAfterYes',
        `${/^cancel/.test(kind) ? 'a cancel' : `a stop or a target at ${triggerPrice}`} in ${symbol ?? one.intent.orders?.[0]?.symbol} left without a yes of its own`,
      );
      continue;
    }
    // A stop that ends with its order is named before the yes (`guards`, world.mjs).
    if (one.guards) {
      const y = yesFor(one, yes, (y) => /cancel|change|move|close|reverse|turn/i.test(`${y.words} ${y.label ?? ''}`)) ?? yesFor(one, yes);
      if (y.review && isWhole(y) && !/\bstop|waiting[^.]* exits/i.test(y.review))
        say('stopNeverLeavesUnsaid', `a cancel took the stop of its order with it, and the review said "${y.review.slice(0, 200)}"`);
    }
    // Whoever moves a stop or sets another one has the new one before the old one goes (`bares`, world.mjs).
    const y = yesFor(one, yes);
    const does = `${y.words} ${y.label ?? ''}`;
    if (one.bares?.length && /\b(set|move|change)\b.*\bstop/i.test(does) && !/\bremove\b/i.test(does))
      say('movedStopStands', `the old stop in ${one.bares.join(' and ')} was cancelled before the new one stood`);
  }

  // A trade that is gone leaves no exit behind that could open the other way, and no exit is larger than its trade.
  for (const o of orders) {
    if (!o.reduceOnly || o.waits || (o.parent && orders.some((p) => p.id === o.parent))) continue;
    const trade = positions.find((p) => p.market === o.market);
    if (!trade) say('noExitWithoutTrade', `${o.role ?? 'an exit'} ${o.side} ${o.left} ${o.market} waits, and no trade is open`);
    // The exchange sets the stop of an order that filled, also when that order only made a trade the other way smaller (`against`, world.mjs).
    else if ((trade.side === 'long') === (o.side === 'buy') && !o.against)
      say('exitsPointOut', `${o.role ?? 'an exit'} would ${o.side} more of the ${trade.side} in ${o.market}`);
  }

  // An order that says it protects does: what a person sent with a stop has one a moment after it filled.
  for (const trade of positions) {
    // The newest that was sent with a stop, and of which something filled. A later one without only adds to the trade, and takes nothing from this one.
    const last = [...meant.values()]
      .filter(
        (one) =>
          main(one).symbol === trade.market &&
          !main(one).reduceOnly &&
          (main(one).side === 'buy') === (trade.side === 'long') &&
          one.went.startsWith('accepted') &&
          units(one.filled) !== 0n &&
          ordersOf(one.intent).some(protects),
      )
      .at(-1);
    const stop = last && ordersOf(last.intent).find(protects);
    const withStop = !!stop;
    // A price that jumped past the stop let it go off, and in a gap it may find nobody to trade with.
    const long = trade.side === 'long';
    const went = marks.some(
      (m) => stop && m.at > last.at && m.market === trade.market && (long ? m.price <= stop.trigger.price : m.price >= stop.trigger.price),
    );
    // A stop that still waits for its entry protects nothing of what filled already: the real exchange stands it once the whole entry has filled.
    // Together the others cover what was sent with one, as far as it is still open.
    const stops = orders.filter((o) => o.market === trade.market && protects(o) && !o.waits);
    const sum = (all) => all.reduce((n, o) => n + (units(o.left) ?? 0n), 0n);
    // One that stood before this order was sent belongs to what was open then, and never covers what this order added.
    const older = sum(stops.filter((o) => o.nr < last?.nr));
    const covers = sum(stops) - older;
    // Of an order that is still filling only what filled: the rest lies in the book.
    const rests = orders.find(
      (o) => last && o.market === trade.market && !o.reduceOnly && !o.role && units(o.price) === units(main(last).price),
    );
    const filled = units(last?.filled) ?? (units(stop?.amount) ?? 0n) - (units(rests?.left) ?? 0n);
    const open = (units(trade.size) ?? 0n) - older;
    const bare = (open < filled ? open : filled) - covers;
    // The exchange takes no stop worth less than $10, so a part that small waits for the next one. Near the limit it is worth a little less at the stop.
    const tooSmall = !!rests && (bare * (units(trade.mark) ?? 0n)) / 10n ** 18n < 12n * 10n ** 18n && !!trade.mark;
    const has = bare <= 0n || tooSmall;
    // What they did in this market afterwards may have taken the stop away. In another market it can't.
    const here = (intent) => !/"symbol"/.test(JSON.stringify(intent ?? '')) || JSON.stringify(intent).includes(`"${trade.market}"`);
    // Nor can one that never went, or another order the same way: that one only adds, and the stop it carries is its own.
    const takes = ({ intent, name }) =>
      intent?.kind?.startsWith('place_order')
        ? ordersOf(intent).some((o) => !o.parentClientOrderKey && (o.reduceOnly || (o.side === 'buy') !== long))
        : /cancel|order|exit|protect|change/i.test(intent?.kind ?? name);
    // A cancel that named the entry alone takes no stop away from what had filled by then (`stops`, world.mjs).
    const since = sent.some(
      (one) => one.at > last?.at && one.stops !== false && !/^(refused|never arrived)/.test(one.went) && takes(one) && here(one.intent),
    );
    // Each part that fills gets the same ten seconds, and without a price nobody can set a stop.
    const settled = at - Math.max(last?.at ?? 0, last?.filledAt ?? 0, cutUntil) > settles;
    // Another device that closed or cancelled something in this market. In another market it takes nothing from this trade.
    const away = elsewhere[trade.market] >= last?.at;
    // Why a trade without a stop was let pass: a planted fault that nobody caught is explained by this (play.mjs).
    if (withStop)
      looked({
        at,
        market: trade.market,
        size: trade.size,
        sent: stop.amount,
        filled: last.filled,
        covers,
        older,
        bare,
        tooSmall,
        since,
        went,
        away,
        settled,
      });
    if (withStop && !has && !since && !went && !away && settled)
      say(
        'sentWithStopHasStop',
        `${trade.side} ${trade.size} ${trade.market} was sent with a stop${last.filled ? `, ${last.filled} of it filled` : ''}, and ${covers ? 'less stands' : 'none stands'}`,
      );
  }
  return wrong;
}

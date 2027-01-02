// What must always hold while Bombadil uses the desk in ways nobody would think of: `node tooling/bombadil/bombadil.mjs --help`.
// Each rule compares what a person reads with what the exchange holds at the same moment (world.mjs). A rule that looks at something rare has a
// count beside it of how often it really looked (tested.mjs), because a rule that never looked at anything also never fails.
import { always, eventually, now } from '@antithesishq/bombadil';
import { extract } from '@antithesishq/bombadil/browser';

export { actions } from './moves.ts';

/** One look at the page and the exchange together. Runs in the browser, so it holds everything it needs. */
const look = extract((state) => {
  const { document, window } = state;
  const text = (e) => (e?.innerText ?? e?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const number = (words) => (/-?[\d,]+(?:\.\d+)?/.exec((words ?? '').replace('−', '-'))?.[0] ?? '').replace(/,/g, '') || null;
  const shown = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility());
  const truth = window.__truth ?? null;
  const table = (name, row) => {
    const now = shown(`table.${name}:not([data-last]) > tbody > tr`);
    return now.length ? now.map(row) : null;
  };
  const tab = (name) => shown('[role="tab"]').find((e) => text(e).startsWith(name));
  const count = (name) => number(text(tab(name)?.querySelector('small')));
  const tally = (name) => (tab(name)?.ariaSelected === 'true' ? count(name) : null);
  const positions = table('openPositions', (tr) => {
    const exits = text(tr.cells[8]).split('/');
    return {
      market: `${text(tr.querySelector('.marketLink b'))}-PERP`,
      side: /Long/.test(text(tr.cells[0])) ? 'long' : 'short',
      size: number(text(tr.cells[1])),
      entry: tr.querySelector('.entryPrice data')?.value ?? null,
      stop: number(exits[0]),
      target: number(exits[1] ?? ''),
    };
  });
  const orders = table('openOrders', (tr) => ({ ref: tr.dataset.orderRef ?? null, price: number(text(tr.cells[3])), size: number(text(tr.cells[4])) }));
  const pair = (name) => shown('section.wallet .pair').find((e) => text(e).startsWith(name))?.querySelector('data')?.value ?? null;
  const review = document.querySelector('dialog.review[open]');
  const body = text(document.body);
  const wide = document.documentElement.scrollWidth - window.innerWidth;
  const waiting = /\b(Loading|Reading|Checking|Waiting for|Opening|Sending)[^.]{0,40}…/.exec(body)?.[0] ?? null;
  return {
    at: Date.now(),
    path: window.location.pathname,
    truth,
    positions: positions ?? (tally('Positions') === '0' ? [] : null),
    orders: orders ?? (tally('Open orders') === '0' ? [] : null),
    tallies: { positions: count('Positions'), orders: count('Open orders') },
    equity: shown('section.wallet strong data')[0]?.value ?? null,
    free: pair('Available'),
    review: review ? { label: review.ariaLabel, words: text(review).slice(0, 600) } : null,
    nonsense: /(?:^|[\s($:])(?:NaN|undefined|null|Infinity)(?=$|[\s),.%])|\[object Object\]/.exec(body)?.[0] ?? null,
    crashed: /Something went wrong|Unexpected Application Error/.exec(body)?.[0] ?? null,
    empty: body.length < 20 && window.location.pathname !== '/__world/begin',
    wide,
    waiting,
    broken: window.__brokenStep ?? null,
    signedOut: /^\/(login|register)/.test(window.location.pathname),
  };
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = (n) => (n === null ? null : String(Number(n)));
/** Good weather for a while: what bad weather shows in between is judged by the rules that say `always`, and the rest has to come back. */
const calm = (ms = 0) => (look.current.truth?.calmFor ?? 0) > ms;
const soon = (holds, seconds) => eventually(() => !calm() || holds()).within(seconds, 'seconds');

const positionsTrue = () => {
  const { positions, truth } = look.current;
  if (!positions || !truth) return true;
  const of = (all) => all.map((p) => `${p.market} ${p.side} ${plain(p.size)}`).sort();
  return same(of(positions), of(truth.positions));
};
/** The trades on the desk are the trades at the exchange. */
export const positionsAreReal = always(now(() => !positionsTrue()).implies(soon(positionsTrue, 12)));

const ordersTrue = () => {
  const { orders, truth } = look.current;
  if (!orders || !truth) return true;
  return same(orders.map((o) => o.ref).sort(), truth.orders.map((o) => o.ref).sort());
};
/** The waiting orders on the desk are the ones at the exchange. */
export const ordersAreReal = always(now(() => !ordersTrue()).implies(soon(ordersTrue, 12)));

const talliesTrue = () => {
  const { tallies, truth } = look.current;
  return !truth || tallies.positions === null || Number(tallies.positions) === truth.positions.length;
};
/** The number beside "Positions" is how many trades are open, whichever list is in front. */
export const talliesAreReal = always(now(() => !talliesTrue()).implies(soon(talliesTrue, 12)));

const stopsTrue = () => {
  const { positions, truth } = look.current;
  if (!positions || !truth) return true;
  return positions.every((p) => {
    const real = truth.orders.filter((o) => o.market === p.market && o.role === 'stop_loss' && !o.waits).map((o) => plain(o.price));
    // "3 levels" says that there are several: then no single price is read.
    return p.stop === null ? real.length === 0 || real.length > 1 : real.includes(plain(p.stop)) || real.length > 1;
  });
};
/** A stop the desk shows stands at the exchange, and a trade shown without one has none. */
export const stopsAreReal = always(now(() => !stopsTrue()).implies(soon(stopsTrue, 12)));

const freeTrue = () => {
  const { free, truth } = look.current;
  return free === null || !truth?.free || Math.abs(Number(free) - Number(truth.free)) <= 1 + Number(truth.free) * 0.002;
};
/** "Available" is what the exchange lets them use. */
export const availableIsReal = always(now(() => !freeTrue()).implies(soon(freeTrue, 15)));

const judged = (rule) => () => !(look.current.truth?.wrong ?? []).some((one) => one.rule === rule);
/** No order leaves without a press of its own, in any weather. */
export const sentOnlyAfterYes = always(judged('sentOnlyAfterYes'));
/** Side, market and amount of an order are those of the review a person confirmed. */
export const reviewedIsSent = always(judged('reviewedIsSent'));
export const exitsPointOut = always(judged('exitsPointOut'));
export const noExitWithoutTrade = always(now(() => !judged('noExitWithoutTrade')()).implies(soon(judged('noExitWithoutTrade'), 15)));
export const sentWithStopHasStop = always(judged('sentWithStopHasStop'));

/** A step of our own that finds its button gone says so, or a renamed button would leave every night green. */
export const ourStepsWork = always(() => look.current.broken === null);
export const nothingReadsNonsense = always(() => look.current.nonsense === null);
export const nothingCrashes = always(() => look.current.crashed === null);
export const neverEmpty = always(now(() => look.current.empty).implies(eventually(() => !look.current.empty).within(10, 'seconds')));
export const noSideways = always(now(() => look.current.wide > 2).implies(eventually(() => look.current.wide <= 2).within(2, 'seconds')));
export const staysSignedIn = always(() => !look.current.signedOut);
/** "Checking…" ends: with an answer, or by saying that there is none. */
export const waitingEnds = always(() => {
  const words = look.current.waiting;
  return now(() => words !== null && calm(3000)).implies(soon(() => look.current.waiting !== words, 10));
});
export { noUncaughtExceptions, noUnhandledPromiseRejections } from '@antithesishq/bombadil/browser/defaults/properties';

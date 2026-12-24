import { add, compare, sub, SCALE, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from './user-venue.js';

const BPS = 10_000n;

type OpeningFill = Pick<UserVenueFill, 'side' | 'amount' | 'venueFee' | 'builderFee' | 'filledAt' | 'positionBefore'>;
type Walk = { readonly held: Amount; readonly fees: Amount; readonly openedAt: Date | null };

// Mixed buys and sells at one moment with no position-before chain are tried in every order up to this many fills.
const MOST_TRIED_AT_ONCE = 6;

export function openingFeesOf(
  position: { readonly side: 'long' | 'short'; readonly size: Amount },
  fills: readonly OpeningFill[],
): Amount | null {
  return openingOf(position, fills)?.fees ?? null;
}

export function openingOf(
  position: { readonly side: 'long' | 'short'; readonly size: Amount },
  fills: readonly OpeningFill[],
): { readonly fees: Amount; readonly openedAt: Date | null } | null {
  const sorted = [...fills].sort((x, y) => x.filledAt.getTime() - y.filledAt.getTime());
  const moments: OpeningFill[][] = [];
  for (const f of sorted) {
    const last = moments.at(-1);
    if (last?.[0]?.filledAt.getTime() === f.filledAt.getTime()) last.push(f);
    else moments.push([f]);
  }
  let walk: Walk | null = { held: ZERO, fees: ZERO, openedAt: null };
  for (const moment of moments) {
    walk = throughMoment(walk, moment);
    if (walk === null) return null;
  }
  const want = position.side === 'long' ? position.size : -position.size;
  return walk.held === want ? { fees: walk.fees, openedAt: walk.held === ZERO ? null : walk.openedAt } : null;
}

// Fills that share a time are walked in the order the venue's position before each one proves. Without that proof,
// one side's fills are one fill, and mixed sides count only when every order they could have come in agrees.
function throughMoment(walk: Walk, moment: readonly OpeningFill[]): Walk | null {
  const [head, ...rest] = moment;
  if (head === undefined) return walk;
  if (rest.length === 0) return step(walk, head);
  const chain = fillChainFrom(walk.held, moment);
  if (chain) return chain.reduce(step, walk);
  const side = head.side;
  if (moment.every((f) => f.side === side)) {
    const sum = (pick: (f: OpeningFill) => Amount) => moment.reduce((total, f) => add(total, pick(f)), ZERO);
    return step(walk, {
      side,
      amount: sum((f) => f.amount),
      venueFee: sum((f) => f.venueFee),
      builderFee: sum((f) => f.builderFee),
      filledAt: head.filledAt,
    });
  }
  if (moment.length > MOST_TRIED_AT_ONCE) return null;
  const ends: Walk[] = [];
  const tryFrom = (at: Walk, left: readonly OpeningFill[]): void => {
    if (left.length === 0) return void ends.push(at);
    left.forEach((f, i) => {
      if (f.positionBefore !== undefined && compare(f.positionBefore, at.held) !== 0) return;
      tryFrom(
        step(at, f),
        left.filter((_, k) => k !== i),
      );
    });
  };
  tryFrom(walk, moment);
  const first = ends[0];
  if (!first) return null;
  const same = (w: Walk) => w.held === first.held && w.fees === first.fees && w.openedAt?.getTime() === first.openedAt?.getTime();
  return ends.every(same) ? first : null;
}

// Two fills can start at the same size when the position visits it twice. Only a single complete ordering proves the path.
function uniqueTail<F extends OpeningFill>(held: Amount, fills: readonly F[]): F[] | null {
  if (fills.length > MOST_TRIED_AT_ONCE) return null;
  const paths: F[][] = [];
  const follow = (at: Amount, left: readonly F[], path: F[]): void => {
    if (left.length === 0) {
      paths.push(path);
      return;
    }
    for (const [i, f] of left.entries()) {
      if (paths.length > 1) return;
      if (f.positionBefore !== at) continue;
      follow(
        add(at, f.side === 'buy' ? f.amount : -f.amount),
        left.filter((_, j) => j !== i),
        [...path, f],
      );
    }
  };
  follow(held, fills, []);
  return paths.length === 1 ? (paths[0] ?? null) : null;
}

export function fillChainFrom<F extends OpeningFill>(held: Amount, moment: readonly F[]): F[] | null {
  if (moment.some((f) => f.positionBefore === undefined)) return null;
  const left = [...moment];
  const chain: F[] = [];
  let at = held;
  while (left.length > 0) {
    const next = left.filter((f) => f.positionBefore !== undefined && compare(f.positionBefore, at) === 0);
    const f = next[0];
    if (f === undefined) return null;
    if (next.length > 1) {
      const tail = uniqueTail(at, left);
      return tail ? [...chain, ...tail] : null;
    }
    left.splice(left.indexOf(f), 1);
    chain.push(f);
    at = add(at, f.side === 'buy' ? f.amount : -f.amount);
  }
  return chain;
}

function step(walk: Walk, f: OpeningFill): Walk {
  const { held, fees } = walk;
  const move = f.side === 'buy' ? f.amount : -f.amount;
  const paid = add(f.venueFee, f.builderFee);
  if (held === ZERO || held > ZERO === move > ZERO) {
    return { held: add(held, move), fees: add(fees, paid), openedAt: held === ZERO ? f.filledAt : walk.openedAt };
  }
  const size = held > ZERO ? held : -held;
  const amount = move > ZERO ? move : -move;
  if (compare(amount, size) <= 0) {
    const left = sub(size, amount);
    return { held: add(held, move), fees: left === ZERO ? ZERO : (fees * left) / size, openedAt: walk.openedAt };
  }
  const over = sub(amount, size);
  return { held: move > ZERO ? over : -over, fees: (paid * over) / amount, openedAt: f.filledAt };
}

export function netIfClosedAt(input: {
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly openingFees: Amount;
  readonly closeFeeBps: Amount;
  readonly price: Amount;
}): Amount {
  const { side, size, entryPrice, openingFees, closeFeeBps, price } = input;
  const move = side === 'long' ? price - entryPrice : entryPrice - price;
  const gross = move * size;
  const closeFee = price * size * closeFeeBps;
  const den = SCALE * SCALE * BPS;
  const num = gross * SCALE * BPS - closeFee - openingFees * SCALE * SCALE * BPS;
  const q = num / den;
  return q * den > num ? q - 1n : q;
}

/** The exact price at which closing gives back the fees both ways, rounded against the trader; whoever sends it puts it on the venue's price rule. */
export function breakevenAt(input: {
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly entryPrice: Amount;
  readonly openingFees: Amount;
  readonly closeFeeBps: Amount;
}): Amount {
  const { side, size, entryPrice, openingFees, closeFeeBps } = input;
  if (size <= ZERO) throw new RangeError('a position to break even has a size above zero');
  if (closeFeeBps < ZERO || closeFeeBps >= BPS * SCALE) throw new RangeError('the close fee rate is between 0 and 10000 bps');
  const cost = entryPrice * size + (side === 'long' ? openingFees : -openingFees) * SCALE;
  const keep = side === 'long' ? BPS * SCALE - closeFeeBps : BPS * SCALE + closeFeeBps;
  const num = cost * BPS * SCALE;
  const den = size * keep;
  if (num <= 0n) throw new RangeError('the opening fees are larger than the position is worth: no price breaks even');
  const floor = num / den;
  return side === 'long' && floor * den !== num ? floor + 1n : floor;
}

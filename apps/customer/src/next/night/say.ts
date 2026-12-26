/** What the judgement says, in whole sentences. */
import type { PublicOrder } from '@intafaced/account-reader';
import type { Answer, Doubt, Reason } from './answer';
import type { Calls, Late } from './judge';
import type { Repair, Row, ShrinkOffer, TightenedStop } from './rows';
import { ONE, mul, shortName, type Amount, type MarketId, min, sum } from './sums';
import { money, names, num, pct, some } from './words';

export const WORDS = {
  answer: {
    go: 'You can go.',
    empty: 'Nothing is open. You can go.',
    ring: 'Go. I’ll ring.',
    'not yet': 'Not yet.',
    'cant tell': 'I can’t tell.',
  } satisfies Record<Answer['is'], string>,
  nothing: 'Nothing is open.',
  quiet: { words: 'The sound is off, so you wouldn’t hear me.', todo: null },
  market: 'A stop sells at the market, at most 10% past its price. When a price leaps further than that at once, it may not fill.',
  works: { todo: 'Stop it, or wait until it is done.' },
};

/** The judge counts with the forced close at the end of the night, its fees paid. The one of now can still lie behind every stop. */
const beforeForcedNow = ({ open, loose, pos }: Row): boolean => {
  const { forced } = open;
  return forced !== null && loose.length > 0 && loose.every(({ price }) => BigInt(pos.dir) * (price - forced) > 0n);
};

function whatIsWrong(r: Row): string {
  const name = shortName(r.open.market);
  switch (r.what) {
    case 'small stop':
      return `The ${name} ${r.outs.length === 1 ? 'stop covers' : 'stops cover'} only ${num(min(r.open.size, sum(r.outs.map(({ size }) => size))))} of ${num(r.open.size)}.`;
    case 'late stop':
      if (r.upTo === null && beforeForcedNow(r))
        return `The ${name} stop is only just ahead of the forced close, and a day of fees can put the forced close first.`;
      return r.upTo === null
        ? `The ${name} stop comes too late. The exchange closes you first.`
        : `The ${name} stop holds until ${pct(r.upTo - (r.upTo % (ONE / 1000n)))} past its price. In a crash it can fill worse, and the exchange closes you first.`;
    case 'limit stop':
      return `The ${name} stop has a price limit, so it may never fill.`;
    case 'unsure stop':
      return `The ${name} stop hangs on a smaller profit target and may go with it.`;
    default:
      return `${name} has no stop.`;
  }
}

/** Why no price for a stop can be named, and the markets it hangs on. `stuck`: the market takes nothing of it near this price. */
export interface Block {
  why: 'margin' | 'book' | 'stuck';
  who: readonly MarketId[];
}
interface About {
  /** All positions of the account: two of them can have the same short name. */
  among: readonly MarketId[];
  /** The stop that would repair it. Null: none does, or nobody can say. */
  repair: Repair | null;
  /** With these stops so much money is still missing for a crash. Zero: none. Null: nobody can say. */
  short: Amount | null;
  block: Block | null;
  /** It is more than the market would take, and so much of it would fit. */
  fit: Amount | null;
  /** It stands on money of its own. */
  alone: boolean;
  /** The exchange takes no new stop, because too many orders wait. */
  crowded: boolean;
  /** In so many orders: one alone would be bigger than the exchange takes. Null: one is enough. */
  parts: { parts: number; each: Amount } | null;
  /** So near is its forced close that no ring helps. */
  near: Amount | null;
  /** No ring can promise to come first, because of what its stops, the others or waiting orders may cost before. */
  mute: boolean;
  quick: number;
  late: Late | null;
}
/** "GOLD", or "GOLD (xyz)" where the account holds another GOLD. */
function called(id: MarketId, among: readonly MarketId[]): string {
  const name = shortName(id);
  const twice = among.some((other) => other !== id && shortName(other) === name);
  return twice && id.includes(':') ? `${name} (${id.split(':')[0]})` : name;
}
/** Rounded up to a whole one: "1,240 USDC". */
const about = (a: Amount, { market }: Row): string => `${num((a / ONE + 1n) * ONE, 0)} ${market.money}`;
function cantSay(r: Row, which: string, block: Block | null): string {
  const can = `I can’t say at which price a stop on ${which}`;
  if (block === null) return `${can} holds. Check it at the exchange.`;
  const all = names(block.who);
  if (block.why === 'margin') return `${can} holds, because I can’t judge its margin. Check it at the exchange.`;
  if (block.why === 'book') return `${can} holds until I’ve read the order book of ${all}.`;
  if (!block.who.includes(r.open.market)) return `${can} holds while you hold ${all}. Close that first, or stay with it.`;
  return `Close ${which}, or stay with it. The market takes too little of it, so ${can} fills.`;
}
function whatToDo(r: Row, { among, repair, short, block, fit, alone, crowded, parts }: About): string {
  const which = `your ${called(r.open.market, among)} ${r.pos.dir === 1 ? 'long' : 'short'}`;
  const first = crowded ? 'With 1,000 orders waiting the exchange takes no new stop, so cancel some. Then on' : 'On';
  const split = parts === null ? '' : `, split into ${parts.parts} orders`;
  const smaller = alone ? 'make it smaller' : 'make one of them smaller';
  const holds = short === null || short === 0n;
  const more = holds ? '' : `about ${about(short, r)}${r.pos.iso === null ? '' : ' to its own margin'}`;
  if (repair === null) return holds ? cantSay(r, which, block) : `Add ${more}, or ${smaller}.`;
  const old = r.loose.length + r.outs.length > 1 ? 'the old ones' : 'the old one';
  if (fit !== null) {
    const name = shortName(r.open.market);
    const each = parts === null ? '' : `${split} of ${num(parts.each)} ${name}`;
    const cancel = `${crowded ? 'cancel some of the 1,000 waiting orders, and ' : ''}`;
    return `First make ${which} smaller, to ${num(fit)} ${name} at the most, because the market takes no more at once. Then ${cancel}set a stop loss for all of it at ${num(repair.price)}${each}${repair.instead ? `, and cancel ${old}` : ''}.${holds ? '' : ` Also add ${more}.`} For more than that I can’t say at which price a stop fills.`;
  }
  const set = `${which}, set a stop loss for the whole position at ${num(repair.price)}${split}${repair.instead ? `, and cancel ${old}` : ''}.`;
  if (holds) return `${first} ${set}`;
  // Without the money the exchange would close it before this stop.
  if (r.forced !== null && BigInt(r.pos.dir) * (repair.price - r.forced) <= 0n)
    return `First add ${more}, or ${smaller}. Then on ${set}${crowded ? ' With 1,000 orders waiting the exchange takes no new stop, so cancel some.' : ''}`;
  return `${first} ${set} To hold in a crash too, add ${more}, or ${smaller}.`;
}
/** The stops would hold if these orders for coins weren't there. */
export function paidWords(orders: readonly PublicOrder[]): { words: string; todo: string } {
  const all = names(orders.map(({ coin }) => coin));
  const [who, it] = orders.length === 1 ? ['order', 'that order'] : ['orders', 'those orders'];
  return { words: ` I count your waiting ${who} for ${all} as paid.`, todo: ` Or cancel ${it}.` };
}
export function missingWords(r: Row, how: About): Pick<Reason, 'words' | 'todo'> {
  const { near, mute, quick, late } = how;
  const why = ((): string => {
    if (near !== null) return ` Its forced close is only ${pct(near)} away, too near for a ring.`;
    if (mute) return ' My ring could come after its forced close.';
    if (quick === 0 || late === null || r.forced === null) return '';
    return ` On ${quick} of ${late.of} ${late.noun}s my ring might have come less than an hour before its forced close.`;
  })();
  return { words: whatIsWrong(r) + why, todo: whatToDo(r, how) };
}
const namesOf = (rows: readonly Row[]): string => names(rows.map((r) => r.open.market));
export const togetherWords = (rows: readonly Row[]): string =>
  `If ${namesOf(rows)} leap against you together, the exchange can close you before the stops do.`;
export const togetherTodo = (short: Amount | null, r: Row): string =>
  short === null
    ? 'Move the stops nearer, or make a position smaller.'
    : `Move the stops nearer, make a position smaller, or add about ${about(short, r)}.`;
export function togetherTightenTodo(stops: readonly TightenedStop[], loss: Amount, short: Amount | null, r: Row): string {
  const list = stops.map((s) => `${shortName(s.market)} to ${num(s.price)}`).join(', ');
  const lossNote = `new loss about ${about(loss, r)}`;
  const more = short === null ? '' : `, or add about ${about(short, r)}`;
  return `Move ${stops.length === 1 ? 'stop' : 'stops'} closer (${list}; ${lossNote})${more}.`;
}
export function togetherShrinkTodo(shrink: ShrinkOffer, rows: readonly Row[], short: Amount | null, r: Row): string {
  const row = rows.find((x) => x.open.market === shrink.market) ?? r;
  const which = `your ${shortName(shrink.market)} ${row.pos.dir === 1 ? 'long' : 'short'}`;
  const action =
    shrink.share >= ONE
      ? `Close ${which}`
      : `Make ${which} smaller by ${pct(shrink.share)} (${num(shrink.close)} ${shortName(shrink.market)})`;
  const more = short === null ? '' : `, or add about ${about(short, r)}`;
  return `Moving the stops closer isn’t enough. ${action}${more}.`;
}
export const lateRingWords = (rows: readonly Row[]): string => `The forced close of ${namesOf(rows)} moved. My ring would come too late.`;
export function opensWords(orders: readonly PublicOrder[]): string {
  const all = names(orders.map(({ coin }) => coin));
  const who = orders.length === 1 ? `An order for ${all} waits and` : `${orders.length} orders wait (${all}) and`;
  return `${who} can open something while you’re away.`;
}
export const readingWords = (unread: ReadonlySet<MarketId>): string => `I’m still reading the past prices of ${names([...unread])}.`;
export const worksWords = (works: readonly { market: MarketId }[]): string =>
  `${works.length === 1 ? 'An order is' : `${works.length} orders are`} still being worked in ${names(works.map(({ market }) => market))} and can add to a position.`;

export function stockNote(rows: readonly Row[]): string[] {
  const others = rows.filter((r) => r.market.kind !== null || /^(?:PAXG|XAUT)$/.test(r.market.coin));
  if (others.length === 0) return [];
  return [
    `${namesOf(others)} trade${others.length === 1 ? 's' : ''} on while the exchange behind it is shut, and can leap when that opens again.`,
  ];
}

interface Line {
  is: Answer['is'];
  why: readonly Reason[];
  doubts: readonly Reason<Doubt>[];
  /** How many positions are open, and how many of them have a stop in time. */
  open: number;
  covered: number;
  /** How many need none, because they can't be closed by force. */
  safe: number;
  /** Orders to buy coins: they can't cost more than their price. */
  waits: readonly PublicOrder[];
  /** What it rings for. */
  keep: Calls;
}
export function lineOf({ is, why, doubts, open, covered, safe, waits, keep }: Line): string {
  switch (is) {
    case 'cant tell':
      return doubts[0]!.words;
    case 'not yet':
      return missingLine(why);
    case 'ring':
      return ringLine(open, covered, safe, keep);
    case 'go':
      if (safe > 0) return safeLine(open, covered, safe);
      return open === 1
        ? 'Your position has a stop in time, even if it fills at the worst price the exchange allows.'
        : `All ${open} positions have a stop in time, even if each fills at the worst price the exchange allows.`;
    default:
      return emptyLine(waits);
  }
}
function missingLine(why: readonly Reason[]): string {
  const [first] = why;
  const bare = why.filter(({ what }) => what === 'no stop');
  const several = bare.length > 1 && bare[0] === first;
  const said = several ? `${names(bare.map(({ market }) => market!))} have no stop` : first!.words.replace(/\.$/, '');
  const more = why.length - (several ? bare.length : 1);
  return more === 0 ? `${said}.` : `${said}, and ${some(more, 'more thing')} ${more === 1 ? 'is' : 'are'} missing.`;
}
/** What a yes without a stop has to say: that no price can force a close, and that all of it can still be lost. */
function safeLine(open: number, covered: number, safe: number): string {
  if (open === 1)
    return 'Your position can’t be closed by force, even if its price falls to zero. Without a stop you can still lose all it’s worth.';
  if (covered === 0)
    return `None of your ${open} positions can be closed by force, even if every price falls to zero. Without a stop you can still lose all they’re worth.`;
  return `${covered} of ${open} positions ${covered === 1 ? 'has' : 'have'} a stop in time. The other ${safe === 1 ? 'one' : safe} can’t be closed by force, even at a price of zero. Without a stop you can still lose all ${safe === 1 ? 'it’s' : 'they’re'} worth.`;
}
function ringLine(open: number, covered: number, safe: number, { marks, orders }: Calls): string {
  if (covered + safe === open) {
    const rings = [
      ...(Object.keys(marks).length > 0 ? ['a price comes too far'] : []),
      ...(orders.length > 0 ? ['a waiting order opens something'] : []),
    ];
    const each = `Every position has a stop in time${safe > 0 ? ' or can’t be closed by force' : ''}`;
    return `${open > 0 ? each : 'Nothing is open'}. I ring if ${rings.join(' or ')}.`;
  }
  if (safe > 0)
    return `${safe} of ${open} positions can’t be closed by force${covered > 0 ? `, and ${covered} ${covered === 1 ? 'has' : 'have'} a stop in time` : ''}. For the rest I ring.`;
  if (covered > 0) return `${covered} of ${open} positions ${covered === 1 ? 'has' : 'have'} a stop in time. For the rest I ring.`;
  return open === 1
    ? 'Your position has no stop in time, so I ring for it.'
    : `None of ${open} positions has a stop in time, so I ring for them.`;
}
function emptyLine(waits: readonly PublicOrder[]): string {
  if (waits.length === 0) return 'No position and no order that could open one.';
  if (waits.length === 1) return `No position. An order to buy ${names([waits[0]!.coin])} waits. It can’t cost more than its price.`;
  return `No position. ${waits.length} orders to buy coins wait. They can’t cost more than their price.`;
}

/** "I ring if BTC reaches 44,000 (−214.30 USDC from now), or if one of 2 more does." */
export function ringWords({ marks, orders }: Calls, rows: readonly Row[]): string {
  const all = Object.entries(marks)
    .map(([id, { price }]) => {
      const r = rows.find(({ open }) => open.market === id);
      return { id, price, cost: r === undefined ? 0n : mul(r.pos.size, price - r.mark) * BigInt(r.pos.dir), name: r?.market.money };
    })
    // What costs most first.
    .sort((a, b) => (a.cost < b.cost ? -1 : 1));
  const parts = all
    .slice(0, 2)
    .map(({ id, price, cost, name }) => `${shortName(id)} reaches ${num(price)} (${money(cost, name)} from now)`);
  if (all.length > 2) parts.push(`one of ${all.length - 2} more does`);
  if (orders.length > 0) parts.push(orders.length === 1 ? 'your waiting order opens something' : 'a waiting order opens something');
  return `I ring if ${parts.length > 1 ? `${parts.slice(0, -1).join(', if ')}, or if ${parts.at(-1)}` : parts.join('')}.`;
}

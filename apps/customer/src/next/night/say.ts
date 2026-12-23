/** What the judgement says, in whole sentences. */
import type { PublicOrder } from '@intafaced/account-reader';
import type { Answer, Doubt, Reason } from './answer';
import type { Calls, Late } from './judge';
import type { Repair, Row } from './rows';
import { ONE, mul, parse, shortName, type Amount, type MarketId } from './sums';
import { money, names, num, pct, some } from './words';

export const WORDS = {
  answer: {
    go: 'You can go.',
    empty: 'Nothing is open. You can go.',
    ring: 'Go. I’ll ring.',
    'not yet': 'Not yet.',
    'cant tell': 'I can’t tell.',
  } satisfies Record<Answer['is'], string>,
  quiet: { words: 'The sound is off, so you wouldn’t hear me.', todo: null },
  market: 'A stop sells at the market, at most 10% past its price. When a price leaps further than that at once, it may not fill.',
  works: { todo: 'Stop it, or wait until it is done.' },
};
const ALMOST = parse('0.995');

function whatIsWrong(r: Row): string {
  const name = shortName(r.open.market);
  switch (r.what) {
    case 'small stop':
      return `The ${name} ${r.outs.length === 1 ? 'stop covers' : 'stops cover'} ${r.share > ALMOST ? 'almost all' : pct(r.share, 0)} of the position.`;
    case 'late stop':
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

interface About {
  /** All positions of the account: two of them can have the same short name. */
  among: readonly MarketId[];
  /** The stop that would repair it. Null: none does, or nobody can say. */
  repair: Repair | null;
  /** With these stops so much money is still missing for a crash. */
  short: Amount | null;
  /** It stands on money of its own. */
  alone: boolean;
  /** The exchange takes no new stop, because too many orders wait. */
  crowded: boolean;
  /** In so many orders: one alone would be bigger than the exchange takes. */
  parts: number;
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
function whatToDo(r: Row, { among, repair, short, alone, crowded, parts }: About): string {
  const which = `your ${called(r.open.market, among)} ${r.pos.dir === 1 ? 'long' : 'short'}`;
  const first = crowded ? 'With 1,000 orders waiting the exchange takes no new stop, so cancel some. Then on' : 'On';
  const split = parts > 1 ? `, split into ${parts} orders` : '';
  const smaller = alone ? 'make it smaller' : 'make one of them smaller';
  const more = short === null ? '' : `about ${about(short, r)}${r.pos.iso === null ? '' : ' to its own margin'}`;
  if (repair === null)
    return short === null
      ? `${first} ${which}, set a stop loss for the whole position${split}. I can’t say at which price.`
      : `Add ${more}, or ${smaller}.`;
  const old = r.loose.length + r.outs.length > 1 ? 'the old ones' : 'the old one';
  const set = `${which}, set a stop loss for the whole position at ${num(repair.price)}${split}${repair.instead ? `, and cancel ${old}` : ''}.`;
  if (short === null) return `${first} ${set}`;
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
export const lateRingWords = (rows: readonly Row[]): string => `The forced close of ${namesOf(rows)} moved. My ring would come too late.`;
export function opensWords(orders: readonly PublicOrder[]): string {
  const all = names(orders.map(({ coin }) => coin));
  const who = orders.length === 1 ? `An order for ${all} waits and` : `${orders.length} orders wait (${all}) and`;
  return `${who} can open something while you’re away.`;
}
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
  /** Orders to buy coins: they can't cost more than their price. */
  waits: readonly PublicOrder[];
  /** What it rings for. */
  keep: Calls;
}
export function lineOf({ is, why, doubts, open, covered, waits, keep }: Line): string {
  switch (is) {
    case 'cant tell':
      return doubts[0]!.words;
    case 'not yet':
      return missingLine(why);
    case 'ring':
      return ringLine(open, covered, keep);
    case 'go':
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
function ringLine(open: number, covered: number, { marks, orders }: Calls): string {
  if (covered === open) {
    const rings = [
      ...(Object.keys(marks).length > 0 ? ['a price comes too far'] : []),
      ...(orders.length > 0 ? ['a waiting order opens something'] : []),
    ];
    return `${open > 0 ? 'Every position has a stop in time' : 'Nothing is open'}. I ring if ${rings.join(' or ')}.`;
  }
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

/**
 * Every sentence of page one of a signed file, and when it is true. Nothing here is taken from the service: what there is to know comes from
 * the books of the made-up exchange. **A sentence that is not in this list fails the test,** so whoever writes a new one has to say here what
 * makes it true, and when it has to be there.
 */
/** What was there beside the dollars: how much of each coin, and how many perps were open. Amounts are whole numbers of 10^-12. */
export interface Beside {
  readonly coins: ReadonlyMap<string, bigint>;
  readonly open: number;
}
export interface Facts {
  /** It was read at a stand-in for the exchange. */
  readonly isMadeUp: boolean;
  /** It is a file that was handed out, and the key it was signed with is a test key. */
  readonly isSigned: boolean;
  readonly isTestKey: boolean;
  readonly from: string;
  readonly to: string;
  /** The day that was asked for. Undefined: this test doesn't know. */
  readonly askedFrom: string | null | undefined;
  /** The venue lists everything that ever happened to them. Undefined: this test doesn't know. */
  readonly isAllListed: boolean | undefined;
  readonly readAt: string;
  /** Beside the dollars, at the start of a record that begins later, and at the end. */
  readonly atStart: Beside;
  readonly atEnd: Beside;
  /** Something happened before the record starts. */
  readonly isLater: boolean;
  readonly hasOpen: boolean;
  /** Some coin was there, came or went in the period. */
  readonly hasCoins: boolean;
  readonly hasPerps: boolean;
  /** Coins came in from somewhere, and were not bought. */
  readonly receivedCoins: boolean;
  readonly soldCoins: boolean;
  /** Something went to a vault or into staking, or came back: in the period, and ever up to its end. */
  readonly placesInside: boolean;
  readonly placesEver: boolean;
  /** How many trades of the period the venue did not list any more when the reading began, and when it was over. */
  readonly forgotten: readonly [number, number];
  /** By how much the dollars at the start and at the end, and the funding, are really off. In dollars. */
  readonly offAtStart: number;
  readonly offAtEnd: number;
  readonly fundingOff: number;
  /** Crumbs that the venue sold, before the start and in all. */
  readonly crumbsBefore: boolean;
  readonly crumbs: boolean;
  /** What apps really took, and what the rows say for how many trades nobody confirms the app, and for how much. */
  readonly appFees: number;
  readonly unnamed: { readonly trades: number; readonly fees: number };
  readonly allFees: number;
}

const money = (text: string): number => Number(text.replaceAll(/[$,]/g, ''));
/** Whole cents, cut and never rounded up. The rest is what a sum of these numbers is off by. */
const isCents = (says: string, real: number): boolean => money(says) <= real + 1e-6 && real - money(says) < 0.01 + 1e-6;
const TINY = 1e-6;
/** Results of perps are divided among parts, and that leaves a last digit here and there. */
const ROUNDED = 2e-4;

const exact = (text: string): bigint => {
  const [, sign, whole = '', part = ''] = /^(-)?(\d+)(?:\.(\d{1,12}))?$/.exec(text) ?? [];
  if (whole === '') return -999n;
  const value = BigInt(whole + part) * 10n ** BigInt(12 - part.length);
  return sign ? -value : value;
};
const isAnything = ({ coins, open }: Beside): boolean => coins.size > 0 || open > 0;
/** Reads "7.6 HYPE, 3 PURR, 90000 JUNK, 2 other coins and 1 open perp position", and holds each of them against the books. */
function isBeside(verb: string, list: string, end: string, { coins, open }: Beside): boolean {
  const items = list.split(/, | and /);
  const position = /^(\d+) open perp positions?$/;
  const others = /^(\d+) other coins?$/;
  const [perps] = items.flatMap((item) => position.exec(item)?.[1] ?? []);
  const [rest] = items.flatMap((item) => others.exec(item)?.[1] ?? []);
  const named = items.filter((item) => !position.test(item) && !others.test(item));
  const isRight = named.every((item) => {
    const [, amount = '', coin = ''] = /^(\S+) (.+)$/.exec(item) ?? [];
    return coins.get(coin) === exact(amount);
  });
  const isOne = coins.size === 0 && open === 1;
  return (
    isRight &&
    new Set(named).size === named.length &&
    named.length === Math.min(3, coins.size) &&
    Number(rest ?? 0) === coins.size - named.length &&
    (rest === undefined || Number(rest) > 0) &&
    Number(perps ?? 0) === open &&
    (perps === undefined || open > 0) &&
    `${verb} ${end}` === (isOne ? 'was It is' : 'were They are')
  );
}

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
/** "5 December 2026" of a moment in the machine's form. */
const dayOf = (iso: string): string => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const minuteOf = (iso: string): string => `${dayOf(iso)}, ${iso.slice(11, 16)}`;
const isAsked = (said: string | undefined, f: Facts): boolean =>
  f.askedFrom === undefined || (said === undefined ? f.askedFrom === null : f.askedFrom !== null && dayOf(f.askedFrom) === said);

interface Sentence {
  readonly name: string;
  readonly is: RegExp;
  /** Whether what it says is so. */
  readonly holds: (found: RegExpExecArray, f: Facts) => boolean;
  /** Whether it has to be there. Left out: always. */
  readonly needed?: (f: Facts) => boolean;
}

const SENTENCES: readonly Sentence[] = [
  {
    name: 'who signs',
    is: /^Signed by INTAFACED(\.|, but only with a TEST KEY\. That proves nothing yet: anybody could have made this file\.) INTAFACED is not an auditor or an authority\.$/,
    holds: ([, rest], f) => f.isSigned && (rest !== '.') === f.isTestKey,
    needed: (f) => f.isSigned,
  },
  {
    name: 'the period',
    is: /^Period: (.+?) to (.+?), UTC\. Read at (.+?)\. (Later|Earlier and later) entries are not in it\.$/,
    holds: ([, from, to, readAt, which], f) =>
      from === minuteOf(f.from) && to === minuteOf(f.to) && readAt === minuteOf(f.readAt) && (which === 'Earlier and later') === f.isLater,
  },
  {
    name: 'that it is made up',
    is: /^The exchange and the person in this file are made up, for trying out\.$/,
    holds: (_, f) => f.isMadeUp,
    needed: (f) => f.isMadeUp,
  },
  {
    name: 'why it starts later',
    is: /^(?:A start on (.+?) was asked for\. )?This file starts on (.+?)( and not at the first deposit)?, because Hyperliquid does not list everything from before that\.$/,
    holds: ([, asked, from, not], f) =>
      f.isLater && from === dayOf(f.from) && isAsked(asked, f) && (not !== undefined) === (asked === undefined) && f.isAllListed !== true,
    needed: (f) => f.isLater && f.askedFrom !== undefined && f.askedFrom !== f.from,
  },
  {
    name: 'that it starts as it was asked for',
    is: /^This file starts on (.+), as it was asked for\.$/,
    holds: ([, from], f) => f.isLater && from === dayOf(f.from) && isAsked(from, f),
    needed: (f) => f.isLater && f.askedFrom === f.from,
  },
  {
    name: 'that a start was asked for before anything happened',
    is: /^A start on (.+) was asked for\. The first entry is from (.+), so nothing is left out\.$/,
    holds: ([, asked, first], f) => !f.isLater && first === dayOf(f.from) && isAsked(asked, f),
    needed: (f) => !f.isLater && typeof f.askedFrom === 'string',
  },
  {
    name: 'what it relies on',
    is: /^This file relies on Hyperliquid\. If its records were wrong in the same way everywhere, this file would be wrong too\. Only deposits and withdrawals over the bridge are confirmed outside Hyperliquid, by the Arbitrum chain\.$/,
    holds: () => true,
  },
  {
    name: 'the dollar account',
    is: /^The dollar account covers USDC and nothing else: what was there at the start, every line that changed it, and what was there at the end\.( Positions that were still open are not dollars yet\. They stand below it, at the last price before the end\.)?$/,
    holds: ([, open], f) => (open !== undefined) === f.hasOpen,
  },
  {
    name: 'coins by number',
    is: /^Coins are listed by number\. What they were worth is not in this file\.$/,
    holds: (_, f) => f.hasCoins,
    needed: (f) => f.hasCoins,
  },
  {
    name: 'coins that were received',
    is: /^For coins that were received, the row gives the exact time, so that their price can be looked up\.$/,
    holds: (_, f) => f.receivedCoins,
    needed: (f) => f.receivedCoins,
  },
  {
    name: 'coins held against perps',
    is: /^The result of perps doesn't include what coins gained or lost\. Somebody who held coins against a perp can show a loss here without having lost money\.$/,
    holds: (_, f) => f.hasCoins && f.hasPerps,
    needed: (f) => f.hasCoins && f.hasPerps,
  },
  {
    name: 'stated only once',
    is: /^Stated only once, with nothing to compare against: trade numbers, whether a trade was a buy or a sell when it opened and closed at the same price in the same moment(, the last price of a position that was still open)?(, and the result Hyperliquid gives for a sale of coins)?\.$/,
    holds: ([, open, sale], f) => (open !== undefined) === f.hasOpen && (sale !== undefined) === f.soldCoins,
  },
  {
    // What is missing in the rows, and that nothing but such pairs is, `compare` holds against the truth, row by row.
    name: 'pairs that could be missing',
    is: /^The gap we cannot see: if money or coins went out and the same amount came back, or the other way round, and Hyperliquid lists neither, we cannot notice it\. What was there at the end and the results of perps would still be right\. What came in and went out, also to and from vaults and staking, (what was there at the start, )?and the balances in between would not\.$/,
    holds: ([, start], f) => (start !== undefined) === f.isLater,
  },
  {
    name: 'trades the venue has forgotten',
    is: /^Hyperliquid no longer lists (\d+) of these entries\. We saved (it|them) when it did\.$/,
    holds: ([, n, them], { forgotten: [before, after] }) => Number(n) >= before && Number(n) <= after && (them === 'it') === (n === '1'),
    needed: (f) => f.forgotten[0] > 0,
  },
  {
    name: 'vaults and staking',
    is: /^Vaults and staking count as outside this account\. What was gained or lost there, and what is there now, is not in this file\.$/,
    // What was before the period the service may not know.
    holds: (_, f) => f.placesEver,
    needed: (f) => f.placesInside,
  },
  {
    name: 'crumbs of a coin',
    is: /^The dollars (at the start and )?at the end could be off by up to (\$[\d,.]+), because Hyperliquid rounds the price at which it sells the last crumbs of a coin\.$/,
    holds: ([, start, most], f) =>
      f.crumbs &&
      f.offAtEnd <= money(most!) + ROUNDED &&
      (start === undefined ? f.offAtStart <= ROUNDED : f.crumbsBefore && f.offAtStart <= money(most!) + ROUNDED),
    needed: (f) => f.offAtEnd > ROUNDED || f.offAtStart > ROUNDED,
  },
  {
    name: 'funding',
    is: /^Funding in this period could be off by up to (\$[\d,.]+), because Hyperliquid does not publish the prices behind it\.$/,
    holds: ([, most], f) => f.fundingOff <= money(most!) + TINY,
    needed: (f) => f.fundingOff > TINY,
  },
  {
    name: 'apps that nobody confirms',
    is: /^Hyperliquid says apps took (\$[\d,.]+)\. For (\$[\d,.]+) of that, in (\d+) trades? marked "app not confirmed", neither the app nor a signed order confirms it\. The fees in total are not affected\.$/,
    holds: ([, all, some, n], f) => isCents(all!, f.appFees) && isCents(some!, f.unnamed.fees) && Number(n) === f.unnamed.trades,
    needed: (f) => f.unnamed.trades > 0,
  },
  {
    name: 'fees that can be read two ways',
    is: /^For (\d+) trades? it is not known how (\$[\d,.]+) splits between Hyperliquid and an app\. The fees in total are not affected\.$/,
    holds: ([, n, some], f) => Number(n) > 0 && money(some!) <= f.allFees + 0.01,
    needed: () => false,
  },
  {
    name: 'what else was there at the start',
    is: /^At the start there (was|were) also (.+)\. (It is|They are) not in the dollars above\. See (below|above|above and below)\.$/,
    holds: ([, verb, list, end, see], f) => isBeside(verb!, list!, end!, f.atStart) && see === 'below',
    needed: (f) => isAnything(f.atStart),
  },
  {
    name: 'what else was there at the end',
    is: /^At the end there (was|were) also (.+)\. (It is|They are) not in the dollars above\. See (below|above|above and below)\.$/,
    // The open perps stand with the result, above the dollars, and the coins below them.
    holds: ([, verb, list, end, see], f) =>
      isBeside(verb!, list!, end!, f.atEnd) &&
      see === [...(f.atEnd.open > 0 ? ['above'] : []), ...(f.atEnd.coins.size > 0 ? ['below'] : [])].join(' and '),
    needed: (f) => isAnything(f.atEnd),
  },
  {
    name: 'the signature',
    is: /^The signature (shows who made this file and that it has not changed since|proves nothing yet, because the key is a test key)\. It does not say who owns the address\. This is not tax advice\.$/,
    holds: ([, what], f) => what!.startsWith('proves') === f.isTestKey,
  },
];

/** What page one says that is not so, and what it should say and doesn't. */
export function readPageOne(statement: readonly string[], facts: Facts): string[] {
  const wrong: string[] = [];
  const there = new Set<string>();
  for (const says of statement) {
    const sentence = SENTENCES.find((s) => s.is.test(says));
    if (sentence === undefined) {
      wrong.push(`page one has a sentence nobody has checked: ${says}`);
      continue;
    }
    if (there.has(sentence.name)) wrong.push(`page one says twice: ${sentence.name}`);
    there.add(sentence.name);
    if (!sentence.holds(sentence.is.exec(says)!, facts)) wrong.push(`page one is wrong about ${sentence.name}: ${says}`);
  }
  for (const { name, needed = () => true } of SENTENCES)
    if (!there.has(name) && needed(facts)) wrong.push(`page one says nothing about ${name}`);
  return wrong;
}

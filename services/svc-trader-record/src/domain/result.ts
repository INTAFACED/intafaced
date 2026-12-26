import type { RecordEvent, RecordResult } from '@intafaced/trader-record-contract';
import type { OurFee } from '../env.js';
import { abs, Balances, CENT, formatAmount, mul, parseAmount, sum, ZERO, type Amount } from '../money.js';
import { Book, type Held } from './book.js';
import { notional, rawMoves, sizeChange, type Event, type Fill } from './events.js';
import { atTime, iso, minute, onDay } from './evidence.js';
import { NOTE_ON_DAY_SUMS, PERPS_AND_COINS, showCents, tablesOf, toCents } from './tables.js';
import type { Verdict } from './verdict.js';
import { sure } from '@intafaced/feature-kit';

const isFill = (event: Event): event is Fill => event.kind === 'fill';
const BPS = parseAmount('10000');
/** Trades nobody placed through an app: the venue settles, merges and liquidates by itself. */
const VENUE_MADE = /settlement|dust|merge|split|liquidat|deleverag/i;

export interface KnownApp {
  readonly address: string;
  readonly name: string;
  readonly source: string;
}

/** An app fee that neither the app nor a signed order confirms. The same words in every row and in the sentence on page one. */
export const NOT_CONFIRMED = 'app not confirmed';
/** Basis points as people read them: 5 is 0.05%. */
const percent = (bps: Amount): string => `${formatAmount(bps / 100n)}%`;
/** At most so much: never less than it is. */
const dollarsUp = (amount: Amount): string => dollars(((amount + CENT - 1n) / CENT) * CENT);

/** Whole cents, for sentences, cut like those of the tables, so that both name the same amount. The figures themselves are exact. */
function dollars(amount: Amount): string {
  const cents = abs(amount) / CENT;
  const whole = (cents / 100n).toString().replace(/\B(?=(\d{3})+$)/g, ',');
  return `$${whole}.${(cents % 100n).toString().padStart(2, '0')}`;
}

type Described = Omit<RecordResult, 'signedBy' | 'files' | 'overviews' | 'noFile' | 'events'>;

interface Input {
  readonly verdict: Verdict;
  /** When the venue was read, by its own clock. */
  readonly readAt: number;
  /** The start that was asked for. */
  readonly askedFrom: number | null;
  readonly ourFee: OurFee | null;
  readonly apps: ReadonlyMap<string, KnownApp>;
  readonly label: (coin: string) => string;
  /** It was read at a stand-in for the exchange. */
  readonly isMadeUp: boolean;
  /** What is signed is signed with a key for trying things out. */
  readonly isTestKey?: boolean;
  /** Whether the venue has forgotten it. */
  readonly isForgotten?: (event: Event) => boolean;
}

type Line = RecordResult['totals']['accounts'][number]['lines'][number]['line'];
/** In the order they stand in the file. The second name is for coins, where it is another. */
const LINES: readonly (readonly [Line, string, string?])[] = [
  ['paid_in', 'Paid in', 'Received'],
  ['paid_out', 'Paid out', 'Sent'],
  ['to_vaults', 'Into vaults'],
  ['from_vaults', 'Back from vaults'],
  ['to_staking', 'Into staking'],
  ['from_staking', 'Back from staking'],
  ['given', 'Given by Hyperliquid'],
  ['perps_closed', 'Perps: closed trades, before funding and fees'],
  ['funding', 'Perps: funding'],
  ['perps_venue_fees', "Perps: Hyperliquid's fees"],
  ['perps_app_fees', 'Perps: app fees'],
  ['bought', 'Bought'],
  ['sold', 'Sold'],
  ['paid_for_coins', 'Paid for coins'],
  ['got_for_coins', 'Got for coins'],
  ['coin_venue_fees', "Coins: Hyperliquid's fees", "Hyperliquid's fees on trades"],
  ['coin_app_fees', 'Coins: app fees', 'App fees'],
  ['transfer_fees', 'Transfer fees'],
];

/** Where each change of a balance belongs. Every row's change goes into one line or is split over some, so the lines are the rows. */
class Tally {
  private readonly by = new Map<string, Map<Line, Amount>>();

  private add(token: string, line: Line, amount: Amount): void {
    const lines = this.by.get(token) ?? sure(this.by.set(token, new Map()).get(token));
    lines.set(line, (lines.get(line) ?? ZERO) + amount);
  }
  /** `closed`: the result of what a perp trade closed. */
  count(event: Event, closed: Amount): void {
    if (event.kind === 'funding') return this.add(event.token, 'funding', event.amount);
    if (event.kind === 'transfer') {
      for (const { token, amount } of event.moves) {
        const into = amount < ZERO;
        const place = event.place === 'vault' ? 'vaults' : 'staking';
        const line: Line =
          event.place !== null
            ? into
              ? `to_${place}`
              : `from_${place}`
            : event.row === 'reward'
              ? 'given'
              : into
                ? 'paid_out'
                : 'paid_in';
        this.add(token, line, amount);
      }
      for (const { token, amount } of event.fees) this.add(token, 'transfer_fees', -amount);
      return;
    }
    const { market } = event;
    if (market.kind === 'perp') this.add(market.token, 'perps_closed', closed);
    else {
      this.add(market.base, event.buy ? 'bought' : 'sold', sizeChange(event));
      this.add(market.token, event.buy ? 'paid_for_coins' : 'got_for_coins', event.buy ? -notional(event) : notional(event));
    }
    this.add(event.feeToken, market.kind === 'perp' ? 'perps_venue_fees' : 'coin_venue_fees', -event.venueFee);
    this.add(event.feeToken, market.kind === 'perp' ? 'perps_app_fees' : 'coin_app_fees', -event.appFee);
  }
  get tokens(): string[] {
    return [...this.by].flatMap(([token, lines]) => ([...lines.values()].some((amount) => amount !== ZERO) ? [token] : []));
  }
  get(token: string, line: Line): Amount {
    return this.by.get(token)?.get(line) ?? ZERO;
  }
  lines(token: string): { line: Line; says: string; amount: Amount }[] {
    return LINES.flatMap(([line, dollars, coins = dollars]) => {
      const amount = this.get(token, line);
      return amount === ZERO ? [] : [{ line, says: token === 'USDC' ? dollars : coins, amount }];
    });
  }
}

/** Totals, comparison and rows of a record. */
export function describe({
  verdict,
  readAt,
  askedFrom,
  isMadeUp,
  ourFee,
  apps,
  label,
  isForgotten = () => false,
  isTestKey = false,
}: Input): {
  result: Described;
  rows: RecordEvent[];
} {
  const { end } = verdict;
  // Rows and sums end at the same moment.
  const all = verdict.all.filter((e) => e.t < end.t);
  const { rows, book, opening, tally } =
    verdict.start === null ? listed(verdict, apps, label) : followed(verdict, { start: verdict.start, apps, label });

  const inside = verdict.events.filter((e) => e.t >= verdict.from);
  const fills = inside.filter(isFill);
  const transfers = inside.flatMap((e) => (e.kind === 'transfer' ? [e] : []));
  const positions = end.positions.map((p) => {
    const cost = book?.positions.get(p.coin)?.cost ?? p.cost;
    const price = p.price ?? null;
    return { market: label(p.coin), token: p.token, size: p.size, cost, price, result: price === null ? null : mul(p.size, price) - cost };
  });
  if (verdict.signable && positions.some((p) => p.result === null))
    throw new Error('no price for a position in a record that is to be signed');
  const openResult = sum(positions.map((p) => (p.token === 'USDC' ? (p.result ?? ZERO) : ZERO)));

  // --- the accounts: one of dollars, and one of each coin
  const venueEnd = (token: string): Amount => end.cash.get(token) + sum(positions.map((p) => (p.token === token ? p.cost : ZERO)));
  const there = new Set([
    ...tally.tokens,
    ...[...(opening?.balances.by ?? [])].flatMap(([token, amount]) => (amount === ZERO ? [] : [token])),
    ...[...end.cash.by].flatMap(([token, amount]) => (amount === ZERO ? [] : [token])),
  ]);
  there.delete('USDC');
  const accounts = ['USDC', ...[...there].sort()].map((coin) => {
    const lines = tally.lines(coin);
    const start = book === null ? null : (opening?.balances.get(coin) ?? ZERO);
    const last = book === null ? venueEnd(coin) : book.wallet.get(coin);
    if (book !== null) {
      // The checks have shown all of it already. Should it ever not hold, there is no file at all.
      const slack = coin === 'USDC' ? verdict.dollarsRoom : ZERO;
      if (sure(start) + sum(lines.map((l) => l.amount)) !== last || (verdict.signable && abs(last - venueEnd(coin)) > slack))
        throw new Error(`the account of ${coin} does not add up in a record that is to be signed`);
    }
    return { coin, start, lines, end: last };
  });
  const afterCosts =
    tally.get('USDC', 'perps_closed') +
    tally.get('USDC', 'funding') +
    tally.get('USDC', 'perps_venue_fees') +
    tally.get('USDC', 'perps_app_fees');
  const held = accounts.filter(({ coin, end: amount }) => coin !== 'USDC' && amount !== ZERO);
  const estimates = held.map(({ coin, end: amount }) => {
    const price = verdict.signable ? null : (end.estimate(coin) ?? null);
    return { coin, amount: formatAmount(amount), worth: price === null ? null : mul(amount, price) };
  });
  const totals: RecordResult['totals'] = {
    accounts: accounts.map(({ coin, start, lines, end: last }) => ({
      coin,
      start: text(start),
      lines: lines.map(({ line, says, amount }) => ({ line, says, amount: formatAmount(amount) })),
      end: formatAmount(last),
    })),
    perps: {
      afterCosts: formatAmount(afterCosts),
      openResult: formatAmount(openResult),
      together: formatAmount(afterCosts + openResult),
    },
    positions: positions.map(({ market, token, size, cost, price, result }) => ({
      market,
      paidIn: token,
      size: formatAmount(size),
      cost: formatAmount(cost),
      price: text(price),
      result: text(result),
    })),
    traded: formatAmount(sum(fills.map((f) => (f.market.token === 'USDC' ? notional(f) : ZERO)))),
    estimate: verdict.signable
      ? null
      : {
          coins: estimates.map((c) => ({ ...c, worth: text(c.worth) })),
          together: formatAmount(sure(accounts[0]).end + openResult + sum(estimates.map((c) => c.worth ?? ZERO))),
        },
  };

  // --- fees by app
  const appFeeOf = (fill: Fill): Amount => (fill.feeToken === 'USDC' ? fill.appFee : ZERO);
  const appFees = sum(fills.map(appFeeOf));
  const byApp = new Map<string | null, { trades: number; fees: Amount }>();
  for (const fill of fills) {
    if (appFeeOf(fill) === ZERO) continue;
    const entry = byApp.get(fill.app) ?? { trades: 0, fees: ZERO };
    byApp.set(fill.app, { trades: entry.trades + 1, fees: entry.fees + fill.appFee });
  }
  const appList = [...byApp].map(([address, { trades, fees }]) => {
    const app = address === null ? undefined : apps.get(address);
    return { address, name: app?.name ?? null, source: app?.source ?? null, trades, fees: formatAmount(fees) };
  });

  const { unconfirmed, unclear } = verdict.split;
  const splitOf = (list: Iterable<readonly [Fill, Amount]>) => {
    const inIt = [...list].filter(([fill]) => fill.t >= verdict.from && fill.t < end.t);
    return { trades: inIt.length, fees: sum(inIt.map(([, fee]) => fee)) };
  };
  const notConfirmed = splitOf([...unconfirmed].map((fill) => [fill, fill.appFee] as const));
  const notClear = splitOf(unclear);
  const from = iso(verdict.from);
  const to = iso(end.t);
  // Up to the moment of reading all funding adds up exactly. What was paid after the end of the record, or before its start, takes up what is
  // off inside.
  const fundingOffBy = verdict.signable && verdict.fundingRoom > ZERO ? verdict.fundingRoom : null;
  const dollarsOffBy = verdict.signable && verdict.dollarsRoom > ZERO ? verdict.dollarsRoom : null;
  const savedRows = inside.filter((e) => isForgotten(e)).length;
  const hasCoins = accounts.length > 1;
  const hasPerps = positions.length > 0 || inside.some((e) => e.kind === 'funding' || (isFill(e) && e.market.kind === 'perp'));
  const comesIn = transfers.some((t) => t.moves.some((m) => m.token !== 'USDC' && m.amount > ZERO));
  const others = verdict.completeness === 'complete_from' ? 'Earlier and later' : 'Later';
  const period = `Period: ${minute(verdict.from)} to ${minute(end.t)}, UTC. Read at ${minute(readAt)}. ${others} entries are not in it.`;
  const begins = [
    ...sayWhyThen(verdict, askedFrom),
    ...(isMadeUp ? ['The exchange and the person in this file are made up, for trying out.'] : []),
  ];
  const statement = verdict.signable
    ? [
        period,
        ...begins,
        'This file relies on Hyperliquid. If its records were wrong in the same way everywhere, this file would be wrong too. Only deposits and withdrawals over the bridge are confirmed outside Hyperliquid, by the Arbitrum chain.',
        `The dollar account covers USDC and nothing else: what was there at the start, every line that changed it, and what was there at the end.${positions.length === 0 ? '' : ' Positions that were still open are not dollars yet. They stand below it, at the last price before the end.'}`,
        ...(hasCoins ? ['Coins are listed by number. What they were worth is not in this file.'] : []),
        ...(comesIn ? ['For coins that were received, the row gives the exact time, so that their price can be looked up.'] : []),
        ...(hasCoins && hasPerps ? [PERPS_AND_COINS] : []),
        `Stated only once, with nothing to compare against: trade numbers, whether a trade was a buy or a sell when it opened and closed at the same price in the same moment${positions.length === 0 ? '' : ', the last price of a position that was still open'}${rows.some((r) => r.statedResult !== null) ? ', and the result Hyperliquid gives for a sale of coins' : ''}.`,
      ]
    : [
        period,
        ...begins,
        'These are the figures as Hyperliquid lists them. They have a gap or a contradiction, or something in them could not be checked. What it is stands above.',
      ];
  if (verdict.signable) {
    statement.push(
      `The gap we cannot see: if money or coins went out and the same amount came back, or the other way round, and Hyperliquid lists neither, we cannot notice it. What was there at the end and the results of perps would still be right. What came in and went out, also to and from vaults and staking, ${verdict.completeness === 'complete_from' ? 'what was there at the start, ' : ''}and the balances in between would not.`,
    );
  }
  if (savedRows > 0)
    statement.push(
      `Hyperliquid no longer lists ${savedRows === 1 ? '1 of these entries' : `${savedRows} of these entries`}. We saved ${savedRows === 1 ? 'it' : 'them'} when it did.`,
    );
  if (all.some((e) => e.kind === 'transfer' && e.place !== null))
    statement.push(
      'Vaults and staking count as outside this account. What was gained or lost there, and what is there now, is not in this file.',
    );
  if (dollarsOffBy !== null)
    statement.push(
      `The dollars ${verdict.startRoom > ZERO ? 'at the start and ' : ''}at the end could be off by up to ${dollarsUp(dollarsOffBy)}, because Hyperliquid rounds the price at which it sells the last crumbs of a coin.`,
    );
  if (fundingOffBy !== null)
    statement.push(
      `Funding in this period could be off by up to ${dollarsUp(fundingOffBy)}, because Hyperliquid does not publish the prices behind it.`,
    );
  if (notConfirmed.trades > 0)
    statement.push(
      `Hyperliquid says apps took ${dollars(appFees)}. For ${dollars(notConfirmed.fees)} of that, in ${tradesOf(notConfirmed.trades)} marked "${NOT_CONFIRMED}", neither the app nor a signed order confirms it. The fees in total are not affected.`,
    );
  // Page one counts in cents. On tiny trades the last digit alone leaves two readings open, and that is a note.
  const unclearIsSmall = notClear.fees < CENT;
  if (notClear.trades > 0 && !unclearIsSmall)
    statement.push(
      `For ${tradesOf(notClear.trades)} it is not known how ${dollars(notClear.fees)} splits between Hyperliquid and an app. The fees in total are not affected.`,
    );
  if (verdict.signable)
    statement.push(
      `${isTestKey ? 'The signature proves nothing yet, because the key is a test key.' : 'The signature shows who made this file and that it has not changed since.'} It does not say who owns the address. This is not tax advice.`,
    );
  else statement.push('It does not say who owns the address. This is not tax advice.');

  const notes = [
    'Everything is read from the public data of Hyperliquid. Other exchanges and other addresses of the same person are not in it.',
    `The record ends at the last midnight (UTC) that was at least an hour past when it was read, because the newest entries can come late. Rows and sums both end there.`,
    'Moves between the balances of the address itself change nothing and are not listed.',
    'The rows have every digit. In the tables a line in dollars is cut to whole cents, and what they come to is the exact figure, cut to cents. The difference has a line of its own.',
  ];
  if (verdict.signable) {
    notes.push(
      'The result of a perp trade is worked out from size and price, at average cost, before fees. Hyperliquid rounds its own figure, so it can differ.',
      'The time of day is the one Hyperliquid lists.',
    );
    if (rows.some((r) => r.statedResult !== null))
      notes.push(
        "Coins that were bought and sold for USDC have their dollars in the row. The result of such a sale is Hyperliquid's own figure. It stands in the row and in no sum, because Hyperliquid does not say what it takes for the cost of coins that were sent or staked.",
      );
    if (inside.some((e) => e.kind === 'funding') && fundingOffBy === null)
      notes.push(
        'All funding together adds up exactly. A single amount is checked against its rate and the lowest and highest price of its day.',
      );
  } else {
    notes.push(
      `What was there at the end is worked out from what is there now, less what Hyperliquid lists after the end. If entries are missing there, it is wrong.${end.stated === null ? '' : ` Hyperliquid itself counted ${end.stated.value < ZERO ? '-' : ''}${dollars(end.stated.value)} on ${atTime(end.stated.t)}, with coins, vaults and staking.`}`,
    );
    if (held.length > 0)
      notes.push('What coins were worth is an estimate, at the last price we found. Nobody checked it, and it is in no other sum.');
  }
  if (opening && opening.positions.size > 0)
    notes.push(
      'The result of a position that was open at the start counts in full when it is closed, also what it had made before the start.',
    );
  if (inside.some((e) => e.kind === 'funding' && e.samples !== null))
    notes.push(verdict.signable ? NOTE_ON_DAY_SUMS.withBalances : NOTE_ON_DAY_SUMS.plain);
  if (notConfirmed.trades > 0)
    notes.push("An app's own file comes out about a day and a half after the day. A record made later can confirm more.");
  if (notClear.trades > 0 && unclearIsSmall)
    notes.push(
      `For ${tradesOf(notClear.trades)} it is not known how a part of the fee, less than $0.01 in all, splits between Hyperliquid and an app.`,
    );
  const start: RecordResult['opening'] = opening && {
    at: from,
    balances: [...opening.balances.by]
      .filter(([, amount]) => amount !== ZERO)
      .map(([token, amount]) => ({ token, amount: formatAmount(amount) })),
    positions: [...opening.positions].map(([coin, held]) => ({
      market: label(coin),
      size: formatAmount(held.size),
      cost: formatAmount(held.cost),
    })),
  };
  return {
    result: {
      completeness: verdict.completeness,
      signable: verdict.signable,
      says: sayWhat(verdict),
      statement,
      exchange: isMadeUp ? 'made up, for trying out' : 'Hyperliquid, main network',
      readAt: iso(readAt),
      from,
      to,
      timeZone: 'UTC',
      opening: start,
      checks: verdict.checks.map((check) =>
        check.name === 'start' && verdict.signable ? { ...check, says: sayStart(verdict, start) } : check,
      ),
      problem: verdict.problem,
      notes,
      totals,
      tables: tablesOf({ totals, opening: start }, { from, to, fundingOffBy, hasPerps }),
      apps: appList,
      split: {
        notConfirmed: { trades: notConfirmed.trades, fees: formatAmount(notConfirmed.fees) },
        unclear: { trades: notClear.trades, fees: formatAmount(notClear.fees) },
      },
      fundingOffBy: text(fundingOffBy),
      dollarsOffBy: text(dollarsOffBy),
      savedRows,
      comparison: compare(fills, {
        ourFee,
        feeOf: iso(readAt).slice(0, 10),
        appFeeOf,
        isOpen: (f) => unconfirmed.has(f) || unclear.has(f),
      }),
    },
    rows,
  };
}

/** Why the file starts when it does, whenever that is not simply at the first entry or not the day that was asked for. */
function sayWhyThen({ start, from, all, completeness, signable }: Verdict, askedFrom: number | null): string[] {
  const asked = askedFrom === null ? '' : `A start on ${onDay(askedFrom)} was asked for. `;
  const first = all[0]?.t;
  if (askedFrom !== null && first !== undefined && askedFrom <= first && completeness !== 'complete_from')
    return [`${asked}The first entry is from ${onDay(first)}, so nothing is left out.`];
  if (!signable)
    return askedFrom === null
      ? []
      : [
          `${asked}That does not help here: what was there on that day is not confirmed. So this overview shows everything from the first entry on.`,
        ];
  if (completeness !== 'complete_from') return [];
  if (askedFrom === from) return [`This file starts on ${onDay(from)}, as it was asked for.`];
  // Only where the beginning is missing does a record start later than it was asked to.
  if (start === null || start.t === 0) throw new Error('a record starts later than it was asked to, and nothing is missing');
  return [
    `${asked}This file starts on ${onDay(from)}${askedFrom === null ? ' and not at the first deposit' : ''}, because Hyperliquid does not list everything from before that.`,
  ];
}

/** Where the file starts, and from where on everything was held against another figure: the two are not the same. */
function sayStart({ start, from, completeness }: Verdict, opening: RecordResult['opening']): string {
  if (start === null || completeness === 'complete') return 'It starts at nothing, before the first deposit.';
  const usdc = opening?.balances.find((b) => b.token === 'USDC')?.amount ?? '0';
  const also = (opening?.balances.length ?? 0) > (Number(usdc) === 0 ? 0 : 1) || (opening?.positions.length ?? 0) > 0;
  const here = `This file starts on ${onDay(from)}, with ${showCents(toCents(usdc))} USDC${also ? ' and what else was there then' : ''}.`;
  if (start.t === 0) return `Everything was checked from the first deposit on. ${here}`;
  const value = showCents(toCents(formatAmount(start.cash.get('USDC'))));
  return `Everything was checked from ${atTime(start.t)} on. At that moment only USDC was held, and Hyperliquid published the value of the account: ${value}. ${here}`;
}

/** INTAFACED decided these words on 23 December 2026, letter for letter. Whoever wants others asks there first. */
export const PROMISE =
  "This is what Hyperliquid's public records said about this address, complete for this period. We looked for gaps and contradictions in them and found none.";
/** The first sentences of the page and of both files. */
function sayWhat(verdict: Verdict): string {
  switch (verdict.completeness) {
    case 'complete':
    case 'complete_from':
      return `${PROMISE} One kind of gap we cannot see: see below.`;
    case 'not_confirmed':
      return `NOT SIGNED. We found nothing wrong, but this could not be checked: ${verdict.problem?.says ?? ''}`;
    case 'no_match':
      return `NOT SIGNED. Hyperliquid's records of this address have a gap or a contradiction: ${verdict.problem?.says ?? ''}`;
  }
}
const tradesOf = (n: number): string => (n === 1 ? '1 trade' : `${n} trades`);

/** Trades that an app of ours could have carried. The venue lets no app charge on the buying side of a spot trade. */
const comparable = (fill: Fill): boolean =>
  !fill.liquidated &&
  !VENUE_MADE.test(fill.dir) &&
  fill.market.token === 'USDC' &&
  (fill.market.kind === 'perp' || (fill.market.kind === 'spot' && !fill.buy));

function compare(
  fills: readonly Fill[],
  {
    ourFee,
    feeOf,
    appFeeOf,
    isOpen,
  }: { ourFee: OurFee | null; feeOf: string; appFeeOf: (fill: Fill) => Amount; isOpen: (fill: Fill) => boolean },
): RecordResult['comparison'] {
  if (ourFee === null)
    return {
      state: 'refused',
      code: 'trader_record.our_fee_unset',
      says: 'INTAFACED has not set an app fee yet, so this record makes no comparison with it.',
    };
  const same = fills.filter(comparable);
  const out = fills.filter((fill) => !comparable(fill));
  const paid = sum(same.map(appFeeOf));
  const paidOnOthers = sum(out.map(appFeeOf));
  const withUs = sum(same.map((f) => (notional(f) * (f.market.kind === 'perp' ? ourFee.perpBps : ourFee.spotBps)) / BPS));
  const difference = paid - withUs;
  const open = same.filter(isOpen).length;
  const caveat =
    open === 0
      ? ''
      : ` For ${open === same.length ? (open === 1 ? 'it' : 'all of them') : tradesOf(open)} only Hyperliquid says what an app took, or the split is not clear, so this is as sure as that.`;
  const what =
    same.length === 0
      ? 'There is no trade an app of ours could have carried.'
      : difference > ZERO
        ? `On ${same.length === 1 ? 'this one trade' : `these ${same.length} trades`} you would have paid ${dollars(difference)} less in app fees with us.`
        : difference < ZERO
          ? `On ${same.length === 1 ? 'this one trade' : `these ${same.length} trades`} you would have paid ${dollars(difference)} more in app fees with us.`
          : `On ${same.length === 1 ? 'this one trade' : `these ${same.length} trades`} you would have paid the same in app fees with us.`;
  const without =
    out.length === 0
      ? ''
      : ` ${out.length === 1 ? '1 trade is' : `${out.length} trades are`} left out on both sides, with ${dollars(paidOnOthers)} in app fees: settlements, liquidations, yes/no markets and spot purchases.`;
  return {
    state: 'ready',
    feeOf,
    trades: same.length,
    leftOut: { trades: out.length, appFees: formatAmount(paidOnOthers) },
    perpFeeBps: formatAmount(ourFee.perpBps),
    spotFeeBps: formatAmount(ourFee.spotBps),
    paidToApps: formatAmount(paid),
    withUs: formatAmount(withUs),
    difference: formatAmount(difference),
    says: `${what}${caveat}${without} That is with INTAFACED's app fee of ${onDay(Date.parse(feeOf))}: ${percent(ourFee.perpBps)} on perps and ${percent(ourFee.spotBps)} on spot sales. Hyperliquid's own fee stays the same. This is a sum over past trades and says nothing about future results.`,
  };
}

interface Listed {
  readonly rows: RecordEvent[];
  /** Null when there is no start to follow the account from. */
  readonly book: Book | null;
  readonly opening: { readonly balances: Balances; readonly positions: ReadonlyMap<string, Held> } | null;
  readonly tally: Tally;
}

const EMPTY: Omit<RecordEvent, 'seq' | 'time' | 'type'> = {
  market: null,
  side: null,
  size: null,
  price: null,
  result: null,
  statedResult: null,
  venueFee: null,
  appFee: null,
  feeToken: null,
  app: null,
  funding: null,
  token: null,
  change: null,
  balanceAfter: null,
  hash: null,
  tradeId: null,
  note: null,
};
const text = (amount: Amount | null): string | null => (amount === null ? null : formatAmount(amount));

/** What the venue says about an event. */
function plain(event: Event, apps: ReadonlyMap<string, KnownApp>, label: (coin: string) => string): Partial<RecordEvent> {
  if (event.kind === 'funding')
    return {
      market: label(event.coin),
      funding: formatAmount(event.amount),
      note: event.samples === null ? null : `whole day in one sum, ${event.samples} hours`,
    };
  if (event.kind === 'transfer') return { hash: event.hash, note: event.note };
  return {
    market: label(event.coin),
    side: event.buy ? 'buy' : 'sell',
    size: formatAmount(event.sz),
    price: formatAmount(event.px),
    venueFee: formatAmount(event.venueFee),
    appFee: formatAmount(event.appFee),
    feeToken: event.feeToken,
    app: event.appFee === ZERO ? null : event.app === null ? NOT_CONFIRMED : (apps.get(event.app)?.name ?? event.app),
    hash: event.hash,
    tradeId: event.tid,
    statedResult: event.market.kind !== 'perp' && !event.buy ? formatAmount(event.closed) : null,
    note: event.liquidated ? `${event.dir} (liquidated)` : event.dir,
  };
}
const typeOf = (event: Event): RecordEvent['type'] => (event.kind === 'fill' ? 'trade' : event.kind === 'funding' ? 'funding' : event.row);
/** A move between own balances changes nothing, and nothing the venue publishes bears it out. */
const silent = (event: Event): boolean => event.kind === 'transfer' && event.known && event.moves.length === 0 && event.fees.length === 0;

/** The rows of a record that can be signed: the account followed step by step, with the balance after each. */
function followed(
  verdict: Verdict,
  { start, apps, label }: { start: NonNullable<Verdict['start']>; apps: ReadonlyMap<string, KnownApp>; label: (coin: string) => string },
): Listed {
  const rows: RecordEvent[] = [];
  const row = (t: number, type: RecordEvent['type'], rest: Partial<RecordEvent>): void =>
    void rows.push({ seq: rows.length + 1, time: iso(t), type, ...EMPTY, ...rest });
  const book = new Book(start.cash);
  const events = verdict.events.filter((e) => e.t >= verdict.from);
  for (const event of verdict.events) if (event.t < verdict.from) book.apply(event);
  let opening: Listed['opening'] = null;
  if (verdict.completeness === 'complete_from') {
    const balances = new Balances();
    balances.addAll([...book.wallet.by].map(([token, amount]) => ({ token, amount })));
    opening = { balances, positions: new Map([...book.positions].filter(([, held]) => held.size !== ZERO)) };
    for (const [token, amount] of balances.by)
      if (amount !== ZERO)
        row(verdict.from, 'opening', {
          token,
          change: formatAmount(amount),
          balanceAfter: formatAmount(amount),
          note: 'opening balance, without the result of open positions',
        });
    for (const [coin, held] of opening.positions)
      row(verdict.from, 'opening', {
        market: label(coin),
        size: formatAmount(held.size),
        note: `position open at the start, cost ${formatAmount(held.cost)}`,
      });
  }
  const tally = new Tally();
  for (const event of events) {
    const { moves, result } = book.apply(event);
    tally.count(event, result ?? ZERO);
    if (silent(event)) continue;
    const main = event.kind === 'fill' ? event.market.token : [...moves.by.keys()][0];
    const balance = (token: string, amount: Amount): Partial<RecordEvent> => ({
      token,
      change: formatAmount(amount),
      balanceAfter: formatAmount(book.wallet.get(token)),
    });
    /** A transfer can cost two fees in one coin. */
    const feeIn = (token: string | undefined): Partial<RecordEvent> => {
      const fees = event.kind === 'transfer' ? event.fees.filter((f) => f.token === token) : [];
      return fees.length === 0 ? {} : { venueFee: formatAmount(sum(fees.map((f) => f.amount))), feeToken: sure(token) };
    };
    row(event.t, typeOf(event), {
      ...plain(event, apps, label),
      result: text(result),
      ...(main === undefined ? {} : balance(main, moves.get(main))),
      ...feeIn(main),
    });
    for (const [token, amount] of moves.by) {
      if (token === main || amount === ZERO) continue;
      row(event.t, typeOf(event), {
        ...(event.kind === 'fill'
          ? { market: label(event.coin), tradeId: event.tid, note: 'same trade, coin side' }
          : { note: 'same entry, other coin' }),
        ...balance(token, amount),
        ...feeIn(token),
        hash: event.kind === 'funding' ? null : event.hash,
      });
    }
  }
  return { rows, book, opening, tally };
}

/** The rows of a record that is not signed: what the venue lists, with the venue's own results and without a balance. */
function listed(verdict: Verdict, apps: ReadonlyMap<string, KnownApp>, label: (coin: string) => string): Listed {
  const tally = new Tally();
  const rows: RecordEvent[] = [];
  const row = (event: Event, rest: Partial<RecordEvent>): void =>
    void rows.push({ seq: rows.length + 1, time: iso(event.t), type: typeOf(event), ...EMPTY, ...rest });
  for (const event of verdict.events) {
    tally.count(event, event.kind === 'fill' ? event.closed : ZERO);
    if (silent(event)) continue;
    if (event.kind === 'fill') {
      row(event, { ...plain(event, apps, label), result: event.market.kind === 'perp' ? formatAmount(event.closed) : null });
      continue;
    }
    const net = new Balances();
    net.addAll(rawMoves(event));
    const fees = event.kind === 'transfer' ? event.fees : [];
    const moves = [...net.by];
    if (moves.length === 0) row(event, plain(event, apps, label));
    moves.forEach(([token, amount], i) => {
      const own = fees.filter((f) => f.token === token);
      row(event, {
        ...(i === 0 ? plain(event, apps, label) : { note: 'same entry, other coin', hash: event.kind === 'transfer' ? event.hash : null }),
        token,
        change: formatAmount(amount),
        ...(own.length > 0 ? { venueFee: formatAmount(sum(own.map((f) => f.amount))), feeToken: token } : {}),
      });
    });
  }
  return { rows, book: null, opening: null, tally };
}

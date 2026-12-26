import { csvOf } from '../../src/files/csv.js';
import { signedBy } from '../../src/files/signed-by.js';
import type { RecordResult } from '@intafaced/trader-record-contract';
import type { Assessed } from './assess.js';
import { fits } from './fits.js';
import { readPageOne } from './page-one.js';
import { accountsIn, addUp, readCsv, type Printed } from './read-back.js';
import { DAY, endOf, HOUR, SPOT, type Closes, type Trader, type Truth, type Why } from './trader.js';

const BY = signedBy({ label: 'INTAFACED', test: true, keyId: 'TEST-0123456789abcdef' }, 'http://127.0.0.1');

/** The service writes up to 18 decimals, the model has twelve. */
const read = (text: string | null): bigint => {
  const [, sign, whole = '0', part = ''] = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text ?? '0')!;
  const value = (BigInt(whole + part) * 10n ** BigInt(18 - part.length)) / 1_000_000n;
  return sign ? -value : value;
};
const abs = (v: bigint): bigint => (v < 0n ? -v : v);
/** Rounding of results that are divided among parts. */
const NEAR = 5n * 10n ** 6n;
const CENT = 10n ** 10n;
const label = (coin: string): string => (coin === SPOT ? 'HYPE/USDC' : coin);
const times = (a: bigint, b: bigint): bigint => (a * b) / 10n ** 12n;

/**
 * Transfers that are not in the record, and of which page one says that it could lack them: money or coins that went one way
 * and the other and came to nothing.
 */
function pairsAdmitted(
  truth: readonly Truth[],
  statement: readonly string[],
  listed: ReadonlySet<string | null>,
  isCalm: boolean,
): Set<Truth> {
  const note = statement.find((n) => n.startsWith('The gap we cannot see'));
  if (note === undefined) return new Set();
  // Staking is held against a history of its own. So nothing of it can be missing, unless that one lacks it as well at this moment.
  const gone = truth.filter((e) => e.kind === 'transfer' && !listed.has(e.id) && !(isCalm && e.coin === 'cStakingTransfer'));
  const out = new Set<Truth>();
  const add = (some: readonly Truth[]): void => {
    if (some.reduce((sum, e) => sum + e.amount, 0n) === 0n) for (const e of some) out.add(e);
  };
  for (const e of gone) {
    const alike = gone.filter((x) => x.token === e.token && x.place === e.place && !out.has(x));
    if (out.has(e)) continue;
    add(alike);
    const other = alike.find((x) => x.amount === -e.amount);
    if (!out.has(e) && other !== undefined) add([e, other]);
  }
  return out;
}

/** A printed file adds up in itself, and says what the record says. */
/**
 * Whoever reads no further than the dollar account has to find right there what else was there, and on which page. The pages are looked up in
 * the finished file, by the headings that are printed on them.
 */
function checkPages({ pages }: Printed, { totals, opening }: Pick<Assessed['result'], 'totals' | 'opening'>): string[] {
  if (pages === null) return [];
  const pageOf = (heading: string): number => pages.findIndex((page) => page.includes(heading)) + 1;
  const dollars = pageOf('Dollar account: USDC');
  const text = pages[dollars - 1]!.join(' ');
  const coins = totals.accounts.slice(1);
  const isThere = (amount: string | null): boolean => amount !== null && Number(amount) !== 0;
  return (['start', 'end'] as const).flatMap((when) => {
    const where = [
      ...coins.filter((a) => isThere(a[when])).map((a) => pageOf(`${a.coin}, in coins`)),
      ...(when === 'end' ? totals.positions : (opening?.positions ?? [])).map((p) => pageOf(`Open at the ${when}: ${p.market}`)),
    ].sort((a, b) => a - b);
    const isOpen = when === 'end' && totals.positions.length > 0;
    const isBelow = coins.some((a) => isThere(a[when])) || (when === 'start' && (opening?.positions.length ?? 0) > 0);
    const beside = [...(isOpen ? ['above'] : []), ...(isBelow ? ['below'] : [])].join(' and ');
    const says = new RegExp(
      `At the ${when} there (?:was|were) also .+? not in the dollars above\\. See (below|above and below|above|pages? [^.]+)\\.`,
    ).exec(text)?.[1];
    const [first, last] = [where[0], where.at(-1)];
    const is =
      first === undefined
        ? undefined
        : first === last
          ? first === dollars
            ? beside
            : `page ${first}`
          : `pages ${first} ${last === first + 1 ? 'and' : 'to'} ${last}`;
    return says === is && first !== 0 ? [] : [`under the dollars it says "${says}" for the ${when}, and it is "${is}"`];
  });
}

export function checkPrinted(printed: Printed, result: Pick<Assessed['result'], 'totals' | 'opening'>): string[] {
  const wrong = [
    ...addUp(printed),
    ...checkPages(printed, result),
    ...printed.lone.map((heading) => `a heading stands alone at the end of a page: ${heading}`),
  ];
  const accounts = accountsIn(printed);
  const cents = (value: bigint): bigint => (value + (value < 0n ? -CENT / 2n : CENT / 2n)) / CENT;
  for (const { coin, end } of result.totals.accounts) {
    const there = accounts.get(coin)?.end;
    if (there === undefined || (coin === 'USDC' ? there / 10n ** 16n !== cents(read(end)) : there / 10n ** 6n !== read(end)))
      wrong.push(`the file has another end of ${coin}`);
  }
  if (accounts.size !== result.totals.accounts.length) wrong.push('the file has other accounts');
  return wrong;
}

/** What stands in one line of an account, or at its start or end. A line of nothing is left out there. */
export function amountOf({ totals }: Pick<Assessed['result'], 'totals'>, coin: string, line: string): string | null {
  const account = totals.accounts.find((a) => a.coin === coin);
  if (account === undefined) return null;
  return line === 'start' ? account.start : line === 'end' ? account.end : (account.lines.find((l) => l.line === line)?.amount ?? '0');
}

export interface Difference {
  /** Not what happened. */
  readonly wrong: string[];
  /** What the file itself says is stated only once. */
  readonly stated: string[];
}

/** Holds a record against what really happened, row by row and sum by sum. `trader.account()` must have been called. */
export function compare(
  { result, rows }: Pick<Assessed, 'rows'> & { readonly result: Assessed['result'] & Partial<Pick<RecordResult, 'signedBy' | 'files'>> },
  trader: Trader,
  /** The last prices of the venue, where it has others than those of this trader. */
  closes?: Closes,
  /** The hashes of all entries the service has of them, also from before the start of the record. Left out: those in its rows. */
  held: ReadonlySet<string | null> = new Set(rows.map((r) => r.hash)),
  /** The venue is well, so no answer lacks anything by mistake. */
  isCalm = true,
  /** How many trades of the period the venue did not list any more, when the reading began and when it was over. */
  forgotten: readonly [number, number] = [0, 0],
  /** What was asked for, and whether the venue lists all there ever was of them. Left out: the test doesn't know. */
  known: { readonly askedFrom?: number | null; readonly isAllListed?: boolean; readonly isMadeUp?: boolean } = {},
): Difference {
  const wrong: string[] = [];
  const stated = new Set<string>();
  const whole = result.completeness === 'complete';
  const from = whole ? 0 : Date.parse(result.from);
  // Rows and sums end at the same moment, and that one is long enough past.
  // By the clock of the server that answered: one that is behind can still be at the day before, and then the record ends there.
  const end = endOf(Date.parse(result.readAt));
  if (Date.parse(result.to) !== end) wrong.push(`ends at ${result.to} and not ${new Date(end).toISOString()}`);
  for (const r of rows) if (Date.parse(r.time) >= end) wrong.push(`a row after the end: ${r.time}`);
  const dust = BigInt(trader.fills.filter((f) => f.tid === 0).length) * CENT;
  const same = (what: string, ours: string | null, real: bigint, slack = 0n): void => {
    if (abs(read(ours) - real) > slack) wrong.push(`${what}: ${ours} and not ${Number(real) / 1e12}`);
  };

  // Older funding is one row per day and market, at the end of the day.
  const excused = pairsAdmitted(
    trader.truth.filter((e) => e.t < end),
    result.statement,
    held,
    isCalm,
  );
  if (excused.size > 0) stated.add('money that went back and forth');
  const past = trader.truth.filter((e) => e.t < end && !excused.has(e));
  const truth: Truth[] = [];
  const days = new Map<string, Truth>();
  // Which days are merged is up to the server that answered. Hour by hour or in one sum, it has to be the same money.
  const merged = new Set(
    rows.filter((r) => r.type === 'funding' && Date.parse(r.time) % DAY === DAY - 1).map((r) => `${Date.parse(r.time)} ${r.market}`),
  );
  // Whoever reads a balance on such a day has to know that its funding comes later in the rows.
  const explained = result.notes.some((note) =>
    note.includes('the balance after a trade or a transfer earlier that day does not have it in yet'),
  );
  if (explained !== (result.signable && merged.size > 0))
    wrong.push(`${explained ? 'says' : 'does not say'} that balances lack the funding of their day`);
  for (const e of past) {
    const t = Math.floor(e.t / DAY) * DAY + DAY - 1;
    const key = `${t} ${e.coin}`;
    if (e.kind !== 'funding' || !merged.has(key)) {
      truth.push(e);
      continue;
    }
    days.set(key, { ...e, t, amount: e.amount + (days.get(key)?.amount ?? 0n) });
  }
  truth.push(...days.values());
  const inside = truth.filter((e) => e.t >= from);

  const main = rows.filter((r) => r.type !== 'opening' && r.note !== 'same trade, coin side' && r.note !== 'same entry, other coin');
  const ours = new Map<string, (typeof main)[number][]>();
  for (const r of main) {
    const key =
      r.type === 'trade'
        ? `trade ${r.tradeId}`
        : r.type === 'funding'
          ? `funding ${r.market} ${Math.floor(Date.parse(r.time) / HOUR)}`
          : `transfer ${r.hash}`;
    (ours.get(key) ?? ours.set(key, []).get(key)!).push(r);
  }
  for (const e of inside) {
    const key =
      e.kind === 'trade' ? `trade ${e.id}` : e.kind === 'funding' ? `funding ${e.coin} ${Math.floor(e.t / HOUR)}` : `transfer ${e.id}`;
    const list = ours.get(key) ?? [];
    // Entries without a hash of their own: the one of that moment.
    const at = Math.max(
      0,
      list.findIndex((r) => Date.parse(r.time) === e.t && (r.change === null || abs(read(r.change) - e.amount) <= NEAR)),
    );
    let [row] = list.splice(at, 1);
    if (row === undefined && e.kind === 'trade') {
      // The same trade under another number.
      for (const [number, others] of ours) {
        const twin = others.findIndex(
          (r) =>
            r.type === 'trade' &&
            Date.parse(r.time) === e.t &&
            r.market === label(e.coin) &&
            r.side === e.side &&
            read(r.size) === e.size &&
            read(r.price) === e.price,
        );
        if (twin >= 0 && !inside.some((x) => `trade ${x.id}` === number)) {
          [row] = others.splice(twin, 1);
          stated.add('number of a trade');
          break;
        }
      }
    }
    if (row === undefined) {
      wrong.push(`missing: ${key} of ${new Date(e.t).toISOString()}`);
      continue;
    }
    if (Date.parse(row.time) !== e.t) wrong.push(`${key} is at ${row.time} and not ${new Date(e.t).toISOString()}`);
    if (e.kind === 'funding') {
      same(key, row.funding, e.amount);
      continue;
    }
    if (e.kind === 'transfer') {
      same(`${key} ${e.coin}`, row.change, e.amount);
      same(`${key} fee`, row.venueFee, e.venueFee);
      if (row.token !== e.token) wrong.push(`${key}: in ${row.token} and not ${e.token}`);
      if (row.type !== e.row) wrong.push(`${key}: called ${row.type} and not ${e.row}`);
      if (e.other !== null && !row.note?.includes(e.other)) wrong.push(`${key}: "${row.note}" and not ${e.other}`);
      continue;
    }
    if (row.market !== label(e.coin) || row.side !== e.side || row.feeToken !== e.feeToken) wrong.push(`${key}: ${row.side} ${row.market}`);
    same(`${key} size`, row.size, e.size);
    same(`${key} price`, row.price, e.price);
    same(`${key} venue fee`, row.venueFee, e.venueFee);
    same(`${key} app fee`, row.appFee, e.appFee);
    if (e.coin !== SPOT) same(`${key} result`, row.result, e.amount, NEAR);
    else {
      if (row.result !== null) wrong.push(`${key}: a result of a coin that is ours`);
      const stated = e.side === 'sell' ? trader.fills.find((f) => String(f.tid) === e.id && f.time === e.t)?.closedPnl : null;
      if (row.statedResult === null ? stated !== null : read(row.statedResult) !== read(stated))
        wrong.push(`${key}: Hyperliquid's own result`);
    }
    const app = e.appFee === 0n ? null : trader.appOf(e.id);
    const named = result.apps.find((a) => a.name !== null && a.name === row.app)?.address ?? row.app;
    if (named !== null && named !== 'app not confirmed' && named !== app) wrong.push(`${key}: app ${row.app} and not ${app}`);
    if ((row.app === null) !== (e.appFee === 0n)) wrong.push(`${key}: app ${row.app}, and it took ${Number(e.appFee) / 1e12}`);
  }
  for (const [key, list] of ours) if (list.length > 0) wrong.push(`never happened: ${key}`);

  // The opening is what was there at that moment.
  if (result.opening) {
    const before = trader.truth.findLast((e) => e.t < from);
    const held = new Map([...(before?.held ?? [])].map(([coin, size]) => [coin, size]));
    for (const p of result.opening.positions) {
      same(`opening ${p.market}`, p.size, held.get(p.market) ?? 0n);
      held.delete(p.market);
    }
    for (const coin of held.keys()) wrong.push(`opening: no ${coin}`);
  } else if (truth.some((e) => e.t < from)) wrong.push('events before the start, and no opening balance');

  const sum = (list: readonly Truth[], of: (e: Truth) => bigint): bigint => list.reduce((total, e) => total + of(e), 0n);
  const trades = inside.filter((e) => e.kind === 'trade');

  // --- the accounts, against the books of the exchange. Everything here is added up from what it wrote down, line by line.
  // What the exchange does by itself has a hash of zeros, so there the moment and the coin belong to its name.
  const nameOf = (id: string, t: number, coin: string): string => (/^0x0+$/.test(id) ? `${t} ${coin}` : id);
  const excusedNames = new Set([...excused].map((e) => nameOf(e.id, e.t, e.token)));
  const isIn = (b: { id: string; t: number; coin: string }): boolean => b.id === '' || !excusedNames.has(nameOf(b.id, b.t, b.coin));
  const total = (lines: ReadonlyMap<Why, bigint> | undefined): bigint => [...(lines?.values() ?? [])].reduce((a, b) => a + b, 0n);
  const [earlier, booked] = [trader.booked(0, from, isIn), trader.booked(from, end, isIn)];
  // Between the cash of the exchange and a balance without open results lies what the open positions cost.
  const [costFrom, costEnd] = [trader.costAt(from), trader.costAt(end)];
  const accounts = new Map(result.totals.accounts.map((a) => [a.coin, a]));
  if (accounts.size !== result.totals.accounts.length || result.totals.accounts[0]?.coin !== 'USDC') wrong.push('accounts');
  const isFundingOff = read(result.fundingOffBy);
  const off = { atStart: 0, atEnd: 0, funding: 0 };
  const inDollars = (value: bigint): number => Number(abs(value)) / 1e12;
  for (const coin of new Set([...accounts.keys(), ...earlier.keys(), ...booked.keys()])) {
    const isDollars = coin === 'USDC';
    const own = accounts.get(coin);
    const real = new Map<string, bigint>(booked.get(coin) ?? []);
    if (isDollars) {
      real.set('perps_closed', (real.get('perps') ?? 0n) + costEnd - costFrom);
      real.delete('perps');
    }
    const start = total(earlier.get(coin)) + (isDollars ? costFrom : 0n);
    const last = start + [...real.values()].reduce((a, b) => a + b, 0n);
    if (own === undefined) {
      if (start !== 0n || real.size > 0) wrong.push(`no account of ${coin}`);
      continue;
    }
    same(`${coin} at the start`, own.start, start, isDollars ? NEAR * 20n + dust : 0n);
    same(`${coin} at the end`, own.end, last, isDollars ? NEAR * 20n + dust : 0n);
    if (isDollars) {
      off.atStart = inDollars(read(own.start) - start);
      off.atEnd = inDollars(read(own.end) - last);
      off.funding = inDollars(read(amountOf(result, coin, 'funding')) - (real.get('funding') ?? 0n));
    }
    const ours = new Map(own.lines.map((l) => [l.line as string, l.amount]));
    for (const line of new Set([...ours.keys(), ...real.keys()])) {
      const slack = line === 'funding' ? isFundingOff : line === 'perps_closed' ? NEAR * 20n : line === 'got_for_coins' ? dust : 0n;
      same(`${coin} ${line}`, ours.get(line) ?? '0', real.get(line) ?? 0n, slack);
    }
  }

  // --- open positions
  const then = trader.truth.findLast((e) => e.t < end);
  const open = new Map(then?.held ?? []);
  let openResult = 0n;
  for (const p of result.totals.positions) {
    const size = open.get(p.market);
    open.delete(p.market);
    if (size === undefined) {
      wrong.push(`${p.market} was not open`);
      continue;
    }
    const [cost, price] = [then!.costs.get(p.market)!, trader.closeAt(p.market, end, closes)];
    same(`size of ${p.market}`, p.size, size);
    same(`cost of ${p.market}`, p.cost, cost, NEAR);
    same(`last price of ${p.market}`, p.price, price);
    same(`open result of ${p.market}`, p.result, times(size, price) - cost, NEAR);
    openResult += times(size, price) - cost;
  }
  for (const coin of open.keys()) wrong.push(`${coin} was open`);
  const { perps, traded, estimate } = result.totals;
  same('open results', perps.openResult, openResult, NEAR * 20n);
  const four = ['perps_closed', 'funding', 'perps_venue_fees', 'perps_app_fees'];
  const after = result.totals.accounts[0]!.lines.reduce((all, l) => (four.includes(l.line) ? all + read(l.amount) : all), 0n);
  same('perps after costs', perps.afterCosts, after, 10n);
  same('perps together', perps.together, after + openResult, NEAR * 20n);
  same(
    'traded',
    traded,
    sum(trades, (e) => times(e.size, e.price)),
    NEAR,
  );
  if (estimate !== null) wrong.push('an estimate in a signed record');
  same(
    'app fees by app',
    String(result.apps.reduce((all, app) => all + Number(app.fees), 0).toFixed(6)),
    sum(trades, (e) => e.appFee),
  );

  // What we say about our own price is over the right trades.
  if (result.comparison.state === 'ready') {
    const liquidated = new Set(trader.fills.filter((f) => f.liquidation).map((f) => String(f.tid)));
    const comparable = trades.filter((e) => !liquidated.has(e.id) && e.id !== '0' && !(e.coin === SPOT && e.side === 'buy'));
    same(
      'compared app fees',
      result.comparison.paidToApps,
      sum(comparable, (e) => e.appFee),
    );
    if (result.comparison.trades !== comparable.length)
      wrong.push(`compared ${result.comparison.trades} trades and not ${comparable.length}`);
  }

  // --- the file itself, read back
  wrong.push(
    ...checkPrinted(readCsv(csvOf(trader.address, { result: { ...result, events: rows.length }, rows, by: BY }).toString()), result),
  );

  // Every sentence with a figure in it fits this file.
  wrong.push(...fits({ result, rows }));

  // What page one says about what nobody confirms.
  const unnamed = main.filter((r) => r.app === 'app not confirmed');
  if (result.split.notConfirmed.trades !== unnamed.length)
    wrong.push(`says ${result.split.notConfirmed.trades} trades without a confirmed app, and there are ${unnamed.length}`);
  const coinFlows = [...booked].filter(([coin]) => coin !== 'USDC');
  // Also crumbs that were sold after the end: what is there now is compared with the rows, and the same cent of room is in that.
  const isSigned = (result.files?.length ?? 0) > 0;
  const crumbs = trader.truth.filter((e) => e.kind === 'trade' && e.id === '0');
  // Right under the dollars, in the tables that everybody sees.
  const under = result.tables.find((t) => t.title === 'Dollar account: USDC')?.note ?? '';
  const sentences = under === '' ? [] : under.split(/(?<=See (?:below|above|above and below)\.) /);
  const beside = (sums: (coin: string) => bigint, held: number) => ({
    coins: new Map([...accounts.keys()].filter((coin) => coin !== 'USDC' && sums(coin) !== 0n).map((coin) => [coin, sums(coin)])),
    open: held,
  });
  const before = trader.truth.findLast((e) => e.t < from);
  wrong.push(
    ...readPageOne([...(isSigned ? [result.signedBy ?? ''] : []), ...result.statement, ...sentences], {
      isSigned,
      askedFrom: typeof known.askedFrom === 'number' ? new Date(known.askedFrom).toISOString() : known.askedFrom,
      isAllListed: known.isAllListed,
      // The real server reads at a stand-in in every test. What is judged without one can be either.
      isMadeUp: known.isMadeUp ?? result.exchange !== 'Hyperliquid, main network',
      isTestKey: isSigned && result.files![0]!.keyId.startsWith('TEST-'),
      atStart: whole ? { coins: new Map(), open: 0 } : beside((coin) => total(earlier.get(coin)), before?.held.size ?? 0),
      atEnd: beside((coin) => total(earlier.get(coin)) + total(booked.get(coin)), then?.held.size ?? 0),
      from: whole ? new Date(past[0]?.t ?? 0).toISOString() : result.from,
      to: new Date(end).toISOString(),
      readAt: result.readAt,
      isLater: truth.some((e) => e.t < from),
      hasOpen: (then?.held.size ?? 0) > 0,
      hasCoins: coinFlows.length > 0 || [...earlier].some(([coin, lines]) => coin !== 'USDC' && total(lines) !== 0n),
      hasPerps: (then?.held.size ?? 0) > 0 || inside.some((e) => e.kind === 'funding' || (e.kind === 'trade' && e.coin !== SPOT)),
      receivedCoins: coinFlows.some(([, lines]) => (['paid_in', 'given', 'from_staking'] as const).some((why) => lines.has(why))),
      soldCoins: trades.some((e) => e.coin === SPOT && e.side === 'sell'),
      placesInside: inside.some((e) => e.place),
      placesEver: past.some((e) => e.place),
      forgotten,
      offAtStart: off.atStart,
      offAtEnd: off.atEnd,
      fundingOff: off.funding,
      crumbs: crumbs.length > 0,
      crumbsBefore: crumbs.some((e) => e.t < from),
      appFees: Number(sum(trades, (e) => e.appFee)) / 1e12,
      unnamed: { trades: unnamed.length, fees: unnamed.reduce((all, row) => all + Number(row.appFee), 0) },
      allFees: Number(sum(trades, (e) => (e.feeToken === 'USDC' ? e.venueFee + e.appFee : 0n))) / 1e12,
    }),
  );

  // Row by row the balance is what it was. Several things in one second can be in another order, so there only the last one counts.
  const fine = truth.filter((e) => e.t >= trader.mergedBefore).sort((a, b) => a.t - b.t);
  const last = fine.filter((e, i) => fine[i + 1] === undefined || fine[i + 1]!.t - e.t > 1_000);
  const walletAt = new Map(
    last.filter((e) => e.kind !== 'funding' || fine.every((x) => x === e || Math.abs(x.t - e.t) > 1_000)).map((e) => [e.t, e.wallet]),
  );
  if (wrong.length === 0)
    for (const [i, r] of rows.entries()) {
      const isLast = !rows.slice(i + 1, i + 6).some((x) => x.token === 'USDC' && Date.parse(x.time) - Date.parse(r.time) <= 1_000);
      // Between the two ways of such a pair the balance is off, as page one says.
      const t = Date.parse(r.time);
      const isBetween = [...excused].some((e) => e.t <= t) && [...excused].some((e) => e.t >= t);
      const real =
        !isBetween && r.token === 'USDC' && r.balanceAfter !== null && r.type !== 'opening' && isLast
          ? walletAt.get(Date.parse(r.time))
          : undefined;
      if (real !== undefined) same(`balance after ${r.type} of ${r.time}`, r.balanceAfter, real, NEAR + dust);
    }
  return { wrong, stated: [...stated] };
}

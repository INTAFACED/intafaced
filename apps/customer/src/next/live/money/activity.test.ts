import { describe, expect, it } from 'vitest';
import { dec, str, sumOf } from '../../../data/decimal';
import type { VenueFill } from '../../../features/trade/venue-api';
import type { Trade } from '../../plug';
import {
  activityOf,
  coinsSold,
  daysOf,
  resultsBaseOf,
  resultsFromBase,
  resultsOf,
  rowsOf,
  sumsOf,
  uncounted,
  understood,
  yearsOf,
  type Row,
} from './activity';
import { boughtOf } from './coins';
import { activityFile, tradesFile } from './files';
import { ago, cost, DAY, fill, hash, month, moved, none, NOW, passed, past, price, soldOut } from './month.testkit';
import { movedOf, namedIn, type Left } from './moved';
import { changeOf } from './past';
import { tradesOf } from '../trades-of';

const trade = {
  id: 'BTC-PERP-1',
  market: 'BTC-PERP',
  side: 'long',
  size: '0.01',
  entry: '90000',
  exit: '92000',
  openedAt: ago(15),
  closedAt: ago(10),
  result: '18.8',
  ended: 'by hand',
} satisfies Trade;
const rows = rowsOf(moved, price, [trade]);
const sum = (all: readonly string[]) => str(sumOf(all.map((one) => dec(one)!)));
const ask = (of: Parameters<typeof activityOf>[1], all: readonly Row[] = rows) => activityOf(all, of, 100, [], NOW);

// Catches: what a copy closed told as a part of a trade of the account's own (#22497).
it('a day names what ideas and copies closed, and its sums stay the same', () => {
  const made = (id: string, market: string, net: string, fee: string) =>
    ({ id, at: ago(2), name: 'TEST', market, copies: true, net, fee }) as const;
  const ideas = { at: [], made: [made('1', 'STRK-PERP', '-20.1', '2.5'), made('2', 'ZEC-PERP', '-8', '1.21')] };
  const day = (fills: readonly VenueFill[]) =>
    daysOf(rowsOf(movedOf({ ...none, fills, ideas }), price), [], ago(2), NOW).find((one) => one.ideas !== undefined);
  expect(day([])).toMatchObject({ closed: '-24.39', ideas: '-24.39', fees: '-3.71', booked: '-28.1', won: 0, lost: 0 });
  expect(day([fill('BTC-PERP', 'sell', '0.01', '92000', 2, '5', '0.1')])).toMatchObject({ closed: '-19.39', ideas: '-24.39' });
  expect(daysOf(rows, [trade], ago(30), NOW).every((one) => !('ideas' in one))).toBe(true);
});

describe('the list of what happened', () => {
  // Catches: warnings counted from just the visible page, or kept when a different reading replaces it.
  it('counts a missing amount separately from unknown coin costs across pages', () => {
    const all = ['SOL', null, 'ETH', 'SOL'].map((blind, i): Row => ({
      ...rows[0]!,
      id: String(i),
      order: String(i),
      group: 'trades',
      effect: null,
      sold: null,
      blind,
    }));
    const first = activityOf(all, {}, 1, [], NOW);
    const next = activityOf(all, {}, 3, ['Older lines'], NOW);
    expect(first.lines).toHaveLength(1);
    expect(first.sums.blind).toEqual(['SOL', 'ETH']);
    expect(first.gaps).toEqual([
      'The effect of one line on your total is unknown. The sums leave it out',
      'Your PnL on the SOL, ETH you sold is unknown: some of it wasn’t bought here. Only the fees are counted',
    ]);
    expect(next.sums).toBe(first.sums);
    expect(next.gaps).toEqual(['Older lines', ...first.gaps]);
    const current = activityOf(
      all.map((row) => ({ ...row, effect: '0', blind: null })),
      {},
      1,
      [],
      NOW,
    );
    expect(current.gaps).toEqual([]);
    expect(current.sums.blind).toBeUndefined();
  });

  // Catches: a fill opening the other trade's result when both trades ended together.
  it('links each closing fill to its own trade', () => {
    const first = { ...trade, closingFillId: 'first' };
    const second = { ...trade, id: 'second trade', openedAt: trade.closedAt, closingFillId: 'second' };
    const exit = { ...fill('BTC-PERP', 'buy', '0.01', '92000', 10, '-2', '0.1'), fillId: 'second' };
    const [row] = rowsOf(movedOf({ ...none, fills: [exit] }), price, [first, second]);
    expect(row?.trade).toBe(second.id);
  });

  // Catches: sums above a list that aren't the sums of its lines, and another answer here than in "what changed".
  it('adds up to its lines, and says the same as the change of the total', () => {
    const all = ask({});
    const { moments } = past();
    const change = changeOf(moments[0]!, moments.at(-1)!);
    expect(all.sums.net).toBe(sum(all.lines.map((one) => one.effect!)));
    expect(all.sums).toMatchObject({
      in: change.deposits,
      out: change.withdrawals,
      funding: change.funding,
      fees: change.fees,
      closed: '20',
    });
    expect(sum([all.sums.net, change.coins])).toBe(sum([change.to, `-${change.from}`]));
    expect(all.sums.lines).toBe(8);
  });

  // Catches: a trade held for ten days whose story said what a hundred hours had cost, and an order of last week that no page could open (25 Dec 2026).
  it('brings all the funding between the orders of a page, and any order by its id', () => {
    const paid = rows.find((one) => one.group === 'funding')!,
      did = rows.find((one) => one.group === 'trades')!,
      hours = Array.from({ length: 240 }, (_, i): Row => ({ ...paid, id: `paid-${i}`, at: ago(1) - i * 3_600_000 })),
      orders = Array.from({ length: 5 }, (_, i): Row => ({ ...did, id: `did-${i}`, order: undefined, at: ago(1) - i * 172_800_000 - 1 })),
      all = [...hours, ...orders].sort((a, b) => b.at - a.at),
      page = activityOf(all, { what: 'all' }, 4, [], NOW);
    expect(page.lines.filter((one) => one.what !== 'funding').map((one) => one.id)).toEqual(['did-0', 'did-1', 'did-2', 'did-3']);
    expect(page.lines.filter((one) => one.what === 'funding')).toHaveLength(8 * 24 + 1);
    expect(page.more).toBe(true);
    expect(activityOf(all, {}, 5, [], NOW)).toMatchObject({ more: false, lines: { length: 245 } });
    expect(activityOf(all, { what: 'funding' }, 100, [], NOW)).toMatchObject({ more: true, lines: { length: 100 } });
    expect(activityOf(all, { id: 'did-4' }, 1, [], NOW).lines.map((one) => one.id)).toEqual(['did-4']);
  });

  // Catches: a close the exchange forced, told as an ordinary sale (#20330). Also of a part of a trade, and where no trade is read.
  it('says which close the exchange forced, on its line, in a search and in the saved file', () => {
    const close = (fillId: string, days: number, origin: VenueFill['origin']): VenueFill => ({
      ...fill('ETH-PERP', 'sell', '0.05', '2430', days, '-28', '0.05'),
      fillId,
      origin,
    });
    const fills = [
      close('own', 1, 'user'),
      close('forced-b', 2, 'liquidation'),
      close('forced-a', 2, 'liquidation'),
      close('adl', 4, 'adl'),
    ];
    const orders = new Map([
      ['forced-a', '0xforced'],
      ['forced-b', '0xforced'],
    ]);
    const all = rowsOf(movedOf({ ...none, fills }), price, [], orders);
    const told = ask({}, all);
    expect(told.lines.map((one) => [one.words, one.liquidation])).toEqual([
      ['ETH-PERP sold', undefined],
      ['ETH-PERP sold', true],
      ['ETH-PERP sold', undefined],
    ]);
    expect(told.lines[1]!.parts).toHaveLength(2);
    expect(ask({ text: 'liquidation' }, all).lines).toEqual([told.lines[1]]);
    expect(activityFile(told).match(/ETH-PERP sold · Liquidation/g)).toHaveLength(1);
  });

  // Catches: one press as five lines, and a sum that changes when they become one.
  it('tells an order that filled in parts as one line, and splits it where a sum is asked for a part of its time', () => {
    const part = (n: number, days: number, amount: string, at: string, made: string | null): VenueFill => ({
      ...fill('BTC-PERP', 'sell', amount, at, days, made, '0.2'),
      fillId: `part-${n}`,
    });
    // An hour is a 24th of a day; the first two on one day of the device, whatever its clock says, and the last a day later.
    const noon = new Date(ago(3)).setHours(12, 0, 0, 0);
    const daysAgo = (hours: number) => (NOW - noon) / DAY - hours / 24;
    const fills = [
      part(3, daysAgo(24), '0.005', '91000', '1'),
      part(2, daysAgo(1), '0.03', '92000', '-6'),
      part(1, daysAgo(0), '0.01', '90000', '2'),
    ];
    const orders = new Map(fills.map((one) => [one.fillId, '0xone']));
    const [apart, joined] = [undefined, orders].map((of) => rowsOf(movedOf({ ...none, fills }), price, [], of));
    const { lines, sums } = ask({}, joined);
    expect(lines).toMatchObject([
      { id: 'part-3', more: '0.005 at 91000', amount: '1' },
      {
        id: 'part-1',
        parts: ['part-1', 'part-2'],
        at: noon + 3_600_000,
        more: '0.04 at 91500',
        amount: '-4',
        fee: '0.42',
        effect: '-4.42',
      },
    ]);
    expect(sums).toEqual({ ...ask({}, apart).sums, lines: 2 });
    expect(ask({ text: '4.42' }, joined).lines).toHaveLength(1);
    // Asked from between the two parts on, only the later one counts.
    expect(ask({ from: noon + 60_000 }, joined).lines.map((one) => [one.id, one.amount])).toEqual([
      ['part-3', '1'],
      ['part-2', '-6'],
    ]);
    // A price nobody knows a dollar for stays unknown for the whole.
    expect(
      ask({}, rowsOf(movedOf({ ...none, fills: [part(1, 3, '1', '2', null), part(2, 3, '1', '2', '1')] }), price, [], orders)).lines,
    ).toMatchObject([{ amount: null }]);
  });

  it('tells a move between a person’s own places as what it cost, and nothing more', () => {
    const own = ask({ what: 'money' }).lines.filter((one) => one.what === 'transfer');
    expect(own.map((one) => [one.words, one.more, one.effect, one.fee])).toEqual([
      ['USDC moved to your wallet', 'From trading', '-1', '1'],
      ['USDC moved to trading', 'From your wallet', '0', '0'],
    ]);
  });

  // Catches: a month whose fees say more than its lines do, and a line about a fee that opens a move that isn't there.
  it('counts what the network took with the line it belongs to, or on one of its own', () => {
    const costs = [cost(hash('d'), '0.0001', 2), cost(hash('9'), '0.0002', 1)];
    const [before, now] = [ask({}), ask({}, rowsOf(movedOf({ ...month, costs }), price, [trade]))];
    expect(now.lines.slice(0, 2).map((one) => [one.words, one.what, one.effect, one.fee, one.move])).toEqual([
      ['Network fee', 'fee', '-0.6601', '0.6601', undefined],
      ['USDC sent', 'withdrawal', '-30.33005', '0.33005', `wallet:${hash('d')}:USDC`],
    ]);
    expect([before.sums.fees, now.sums.fees]).toEqual(['-2.04', '-3.03015']);
    expect([now.sums.in, now.sums.out]).toEqual([before.sums.in, before.sums.out]);
    expect(now.sums.net).toBe(sum(now.lines.map((one) => one.effect!)));
  });

  // Catches: confusing a recorded charge without a conversion price with a missing receipt.
  it('keeps the price warning for an unpriced network charge', () => {
    const costs = [cost(hash('9'), '0.0002', 1)];
    const all = rowsOf(movedOf({ ...none, costs }), () => null);
    expect(uncounted(all)).toContain('The price of ETH');
    expect(ask({}, all).sums.missingFees).toBeUndefined();
  });

  // Catches: a missing wallet fee reported as zero or a partial sum printed as the total.
  it('keeps the deposit amount when its network cost is missing and counts the confirmed fee once', () => {
    const deposit = (amount: string | null) => rowsOf(movedOf({ ...month, costs: [cost(hash('b'), '0', 18, { amount })] }), price);
    const unknown = deposit(null);
    expect(uncounted(unknown)).toContain('The network fee');
    const file = activityFile(ask({}, unknown));
    expect(file).toContain(',USDC,700,not known,not known,');
    expect(file).toContain(',Total,,,,,not known,not known,');
    const confirmed = ask({}, deposit('0.00012345'));
    expect(activityFile(confirmed)).toContain(',USDC,700,0.37035,-0.37035,');
    expect(confirmed.sums.fees).toBe('-2.41035');
    const alone = rowsOf(movedOf({ ...none, costs: [cost(hash('9'), '0', 1, { amount: null, failed: true })] }), price);
    expect(alone).toMatchObject([{ words: 'Network fee', fee: null, effect: null }]);
  });

  // Catches: a missing wallet charge swallowing an independent payment or counting the unknown as zero.
  it('keeps the signs and separates known columns from incomplete totals', () => {
    const costs = [cost(hash('d'), '0', 2, { amount: null }), cost(hash('b'), '0.0001', 18)];
    const all = rowsOf(movedOf({ ...month, costs }), price);
    const result = ask({}, all);
    expect(result.sums).toMatchObject({ missingFees: 1, out: '-30', funding: '-0.37', closed: '20', fees: '-2.34' });
    const file = activityFile(result);
    expect(file).toContain(',USDC,-30,not known,not known,');
    expect(file).toContain(',USDC,700,0.3,-0.3,');
    expect(file).toContain(',Known amounts only,,,,,2.34,');
    expect(file).toContain(',Total,,,,,not known,not known,');
    expect(activityFile(ask({ what: 'trades' }, all))).not.toContain('not known');
    const days = daysOf(all, [trade], ago(21), NOW);
    expect(days.filter((day) => day.missingFees)).toHaveLength(1);
    expect(days.find((day) => day.closed === '20')).toMatchObject({ closed: '20', won: 1 });
    expect(days.find((day) => day.fees === '-0.3')).toMatchObject({ booked: '-0.3' });
    expect(daysOf(all, [trade], ago(21), NOW, 'week').filter((day) => day.missingFees)).toHaveLength(1);
  });

  // Catches: matching the typed digits alone or skipping a true match written with a sign, zeros or different punctuation.
  it('checks the exact amount in each field after narrowing a search', () => {
    const entry = (id: string, amount: string | null, effect: string | null, coin?: string): Row => ({
      ...rows[0]!,
      id,
      order: id,
      amount,
      effect,
      coin,
    });
    const entries = [
      entry('debit', ' -00250.3700 ', null),
      entry('fraction', '0.25037', null),
      entry('larger', '1250.37', null),
      entry('coin', null, null, '250'),
      entry('result', null, '-250.370000000001'),
      entry('unknown', '250.3.7', null),
      entry('zero', null, '0'),
    ];
    const find = (text: string) => ask({ text }, entries).lines.map((row) => row.id);
    expect(find('250')).toEqual(['debit', 'coin', 'result']);
    expect(find('$250.37')).toEqual(['debit']);
    expect(find('250,37')).toEqual(['debit']);
    expect(find('0250.00')).toEqual(['coin']);
    expect(find('0')).toEqual(['fraction', 'zero']);
    expect(find('>250.37')).toEqual(['larger', 'result']);
    expect(find('<1')).toEqual(['fraction']);
    expect(find('250 >250.37')).toEqual(['result']);
  });

  // Catches: $93.930772 among lines of $5.00 and $100.00 (#22797), and the $93.93 that stands there then finding nothing.
  it('knows what went into savings or came back, and finds it by the cents its line says', () => {
    const pool = { with: '0xpool' };
    const all = rowsOf(
      movedOf({
        ...none,
        savings: ['0xpool'],
        passed: [
          passed('in', 'USDC', '93.936772', 1, hash('a'), pool),
          passed('out', 'USDC', '100', 2, hash('b'), pool),
          passed('out', 'USDC', '93.936772', 3, hash('c')),
        ],
      }),
      price,
    );
    expect(all.map((one) => [one.words, one.amount, one.savings])).toEqual([
      ['USDC moved to your wallet', '93.936772', true],
      ['USDC moved to savings', '100', true],
      ['USDC sent', '-93.936772', undefined],
    ]);
    expect(ask({ text: '93.93' }, all).lines.map((one) => one.words)).toEqual(['USDC moved to your wallet']);
  });

  it('finds what somebody types: a coin, an amount, a day, and all of them together', () => {
    const ids = (text: string) => ask({ text }).lines.map((one) => one.id);
    expect(ids('>500')).toEqual([`421614:${hash('b')}`, `wallet:${hash('a')}:USDC`]);
    expect(ids('30')).toEqual([`wallet:${hash('d')}:USDC`]);
    expect(ids('sent 30')).toEqual([`wallet:${hash('d')}:USDC`]);
    expect(ids('btc-perp 20')).toEqual(['BTC-PERP-10']);
    expect(ids('nothing of that')).toEqual([]);
    expect(ask({ text: '22 dec 2' }).sums.net).toBe('0');
  });

  it('keeps other sales out of the SOL list, its totals and the saved file', () => {
    const btc = fill('BTC-PERP', 'sell', '0.1', '48000', 2, '21', '0.20'),
      buy = fill('SOL-PERP', 'buy', '2', '60', 3, null, '0.01'),
      sell = fill('SOL-PERP', 'sell', '2', '62', 1, '4', '0.02'),
      all = rowsOf(movedOf({ ...none, fills: [sell, btc, buy] }), price),
      justSol = rowsOf(movedOf({ ...none, fills: [sell, buy] }), price),
      result = ask({ text: 'SOL' }, all);
    expect(result.lines).toEqual(ask({}, justSol).lines);
    expect(result.sums).toEqual(ask({}, justSol).sums);
    expect(activityFile(result)).toEqual(activityFile(ask({}, justSol)));
    expect(ask({ text: 'sol sold' }, all).lines.map((line) => line.id)).toEqual([sell.fillId]);
    expect(ask({ text: 'sold' }, all).lines.map((line) => line.id)).toEqual([sell.fillId, btc.fillId]);
    expect(ask({ text: 'sol' }, rowsOf(movedOf({ ...none, fills: [btc] }), price)).lines).toHaveLength(0);
  });

  it('distinguishes overlapping tickers and venue-specific markets in Activity', () => {
    const markets = [
      'ETHFI-PERP',
      'ETH-PERP',
      'HBAR-PERP',
      'NEAR-PERP',
      'AR-PERP',
      'xyz:NATGAS-PERP',
      'xyz:STX-PERP',
      'STX-PERP',
      'xyz:LITE-PERP',
    ];
    const all = rowsOf(movedOf({ ...none, fills: markets.map((market, i) => fill(market, 'sell', '1', '60', i + 1, '2', '0.1')) }), price);
    const found = (text: string) => ask({ text }, all).lines.map((line) => line.market);
    expect(found('eth')).toEqual(['ETH-PERP']);
    expect(found('LIT')).toEqual([]);
    expect(found('AR-PERP')).toEqual(['AR-PERP']);
    expect(found('GAS-PERP')).toEqual([]);
    expect(found('stx')).toEqual(['xyz:STX-PERP', 'STX-PERP']);
    expect(found('STX-PERP')).toEqual(['STX-PERP']);
    expect(found('xyz:STX-PERP sold')).toEqual(['xyz:STX-PERP']);
  });

  it('keeps lookalike wallet assets apart while a piece of a transfer address still works', () => {
    const all = rowsOf(
      movedOf({ ...none, passed: [passed('in', 'ETHFI', '3', 1, hash('f')), passed('in', 'ETH', '5', 2, hash('e'))] }),
      price,
    );
    expect(ask({ text: 'eth' }, all).lines.map((line) => line.asset)).toEqual(['ETH']);
    expect(ask({ text: '0xeeeeeeee' }, all).lines.map((line) => line.asset)).toEqual(['ETH']);
  });

  it('keeps descriptive prefixes and bare coin names without matching prefixes of other markets', () => {
    const descriptions = ['USDC deposited', 'USDC withdrawn', 'BTC-PERP funding', 'USDC received from Katerina', 'USDC borrowed'];
    const all = descriptions.map((words, i) => ({ ...rows[0]!, id: String(i), market: null, asset: 'USDC', words }));
    for (const [i, word] of ['deposit', 'withdraw', 'fund', 'receiv', 'borrow'].entries()) {
      expect(ask({ text: word }, all).lines.map((line) => line.words)).toEqual([descriptions[i]]);
    }
    expect(ask({ text: 'kater' }, all).lines.map((line) => line.id)).toEqual(['3']);
    const coins = ['kPEPE-PERP', 'kFLOKI-PERP', 'KAS-PERP'];
    const fills = coins.map((symbol, i) => fill(symbol, 'buy', '1', '10', i + 1, null, '0.1'));
    const sales = rowsOf(movedOf({ ...none, fills }), price);
    expect(ask({ text: 'pepe' }, sales).lines.map((line) => line.market)).toEqual(['kPEPE-PERP']);
    expect(ask({ text: 'floki bought' }, sales).lines.map((line) => line.market)).toEqual(['kFLOKI-PERP']);
    expect(ask({ text: 'as' }, sales).lines).toHaveLength(0);
  });

  // Catches: European decimal commas ("20,50", "0,5") stripped into "2050" / "05" in activity search filters;
  // search input is plain text so types miss comma stripping, and existing tests only search integers or dot decimals.
  it('parses decimal commas and US thousands in activity amount filters', () => {
    expect(understood('20,50', NOW).amounts).toEqual([{ way: '=', than: dec('20.5')!, cents: true }]);
    expect(understood('0,5', NOW).amounts).toEqual([{ way: '=', than: dec('0.5')!, cents: true }]);
    expect(understood('>1,200.50', NOW).amounts).toEqual([{ way: '>', than: dec('1200.5')!, cents: true }]);
    expect(understood('1.234,56', NOW).amounts).toEqual([{ way: '=', than: dec('1234.56')!, cents: true }]);
    expect(understood('1.2.3', NOW)).toMatchObject({ amounts: [], words: ['1.2.3'] });
  });

  // Catches: "mara" read as March, so that nothing she was sent is found.
  it('finds somebody whose name only begins like a month', () => {
    const named = rowsOf(
      namedIn(movedOf({ ...none, passed: [passed('out', 'USDC', '30', 2, hash('d'))] }), new Map([['0xsomebody', 'Mara']])),
      price,
    );
    const lines = (text: string) => activityOf(named, { text }, 100, [], NOW).lines.length;
    expect(['mara', 'mar', 'dec', 'december', 'sept', '22 dec'].map(lines)).toEqual([1, 0, 1, 1, 0, 1]);
  });

  // Catches: a coin that came in on a day without a known price, told as a line that changed nothing, and 10,000 of it as "+$10,000.00": a screen
  // writes `amount` in dollars.
  it('says of a line that its worth isn’t known, how much of the coin it was, and leaves it out of the sums by name', () => {
    const all = rowsOf(
      movedOf({ ...none, passed: [passed('in', 'SOL', '3', 1, hash('f')), passed('in', 'USDC', '5', 1, hash('e'))] }),
      price,
    );
    const { lines, sums, gaps } = ask({}, all);
    expect(lines.find((one) => one.asset === 'SOL')).toMatchObject({ effect: null, fee: null, amount: null, coin: '3' });
    expect(ask({ text: 'sol 3' }, all).lines).toHaveLength(1);
    expect(sums.in).toBe('5');
    expect(gaps).toEqual(['The effect of one line on your total is unknown. The sums leave it out']);
    expect(activityFile({ lines, sums, gaps, more: false })).toContain(',SOL,3,not known,not known,');
  });

  // Catches: the file naming USDC for funding and a result that were booked in the other dollar that market settles in.
  it('names the coin a future’s result and its funding came in', () => {
    const paid = {
      paymentId: 'one',
      symbol: 'km:US500-PERP',
      side: 'short',
      size: '19',
      markPrice: null,
      rate: '0.00001',
      amount: '-43.068455',
      asset: 'USDH',
      periodAt: new Date(ago(3)).toISOString(),
    } as const;
    const fills = [
      { ...fill('km:US500-PERP', 'buy', '1', '6000', 2, '12.5', '0.1'), feeAsset: 'USDH' },
      fill('BTC-PERP', 'sell', '0.01', '92000', 1, '20', '0.1'),
    ];
    const { lines } = ask(
      {},
      rowsOf(movedOf({ ...none, fills, funding: [paid, { ...paid, paymentId: 'two', symbol: 'BTC-PERP', asset: 'USDC-PERP' }] }), () =>
        dec('1')!,
      ),
    );
    expect(lines.map((one) => [one.market, one.asset, one.amount]).sort()).toEqual([
      ['BTC-PERP', 'USDC', '-43.068455'],
      ['BTC-PERP', 'USDC', '20'],
      ['km:US500-PERP', 'USDH', '-43.068455'],
      ['km:US500-PERP', 'USDH', '12.5'],
    ]);
  });

  // Catches: rows whose fees are above zero over a Total of the same size below it (#20607).
  it.each(['all', 'trades', 'money'] as const)('ends the file with the sum of the fees above it: %s', (what) => {
    const aside: Row = {
      ...rows.find((one) => one.group === 'money')!,
      id: 'beside',
      order: undefined,
      aside: true,
      fee: '0.25',
      cost: 0n,
    };
    const text = activityFile(ask({ what }, [...rows, aside] as Row[]));
    const table = text
      .trimEnd()
      .split('\r\n')
      .map((row) => (row.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map((one) => one.replace(/,$/, '')));
    const fee = table[0]!.indexOf('"Fee, USD"');
    const total = table.findIndex((row) => row[1] === 'Total');
    const fees = table.slice(1, total).map((row) => row[fee]!);
    expect(fees.some((one) => Number(one) > 0)).toBe(true);
    expect(table[total]![fee]).toBe(sum(fees));
  });

  it('writes no cell that a spreadsheet would run', () => {
    const line = { ...ask({}).lines[0]!, words: '=HYPERLINK("x")', more: '-cmd', amount: '-30' };
    const text = activityFile({ lines: [line], sums: sumsOf([]), gaps: [], more: false });
    expect(text).toContain(`"'=HYPERLINK(""x"")",'-cmd,`);
    expect(text).toContain(',-30,');
  });
});

describe('what a coin made when it was sold', () => {
  const day = rowsOf(movedOf({ ...none, fills: soldOut }), price);
  // Catches: a coin bought for $7,976.96 and sold for $7,967.54 told as a loss of its fees alone, $11.56, or as none.
  it('is what came back less what was paid, the same by line, by day, by market, by coin and by year', () => {
    const { lines, sums, gaps } = ask({}, day);
    expect(sums).toMatchObject({
      earned: '-9.885966',
      net: '-9.885966',
      fees: '-11.971696425',
      sold: '2.142550425',
      closed: '2.085730425',
    });
    expect(sum(lines.map((one) => one.effect!))).toBe('-9.885966');
    expect(gaps).toEqual([]);
    const days = daysOf(day, [], ago(1), NOW);
    expect(sum(days.map((one) => one.booked))).toBe('-9.885966');
    const xrp = days.flatMap((one) => one.markets!.filter(({ market }) => market === 'XRP-USDC').map((x) => x.booked));
    expect(sum(xrp)).toBe('-9.421458');
    expect(days.flatMap((one) => one.markets!.filter((x) => x.sold).map((x) => x.market))).toContain('XRP-USDC');
    const made = days.flatMap((one) => one.markets!.filter(({ market }) => market === 'XRP-USDC').map((x) => x.made ?? '0'));
    expect(sum(made)).toBe('-9.421458');
    expect(coinsSold(day)).toEqual({ 'XRP-USDC': '-9.421458' });
    expect(yearsOf(day, [], NOW)).toMatchObject([{ booked: '-9.885966', sold: '2.142550425' }]);
  });

  // Catches: what somebody made on the BTC they sold falling by the fee of every purchase after it, which the held coins' gain has inside already.
  it('counts the fee of buying a coin once: with the coin while it is held, with the sale once it is sold', () => {
    const ETH = 'ETH-USDC';
    const one = (side: 'buy' | 'sell', amount: string, at: string, days: number, fee: string, feeAsset: string) => ({
      ...fill(ETH, side, amount, at, days, null, fee),
      feeAsset,
      builderFee: '0',
    });
    // 2 for 4,000 with a fee of 0.002 in the coin, $4, and half of what came sold for 2,100 with a fee of 1
    const before = [one('buy', '2', '2000', 9, '0.002', 'ETH'), one('sell', '0.999', '2100', 5, '1', 'USDC')];
    const later = [...before, one('buy', '1', '2000', 2, '0.001', 'ETH')];
    const read = (fills: VenueFill[], amount: string) => {
      const moved = movedOf({ ...none, fills });
      const rows = rowsOf(moved, price);
      const days = daysOf(rows, [], ago(10), NOW).flatMap((x) => x.markets!);
      const held = boughtOf({ asset: 'ETH', where: 'trading', amount, price: '2000', value: '0', change24h: null }, moved)!;
      return { rows, days, held };
    };
    const [first, second] = [read(before, '0.999'), read(later, '1.998')];
    // 2,097.9 less the 2,000 that half of them cost with its fee, less the fee of selling
    expect(coinsSold(first.rows)).toEqual({ [ETH]: '96.9' });
    expect(coinsSold(second.rows)).toEqual(coinsSold(first.rows));
    expect([first.held.cost, second.held.cost]).toEqual(['2000', '4000']);
    // Activity tells the same by coin, over days that still have every fee on the day it was paid
    expect(sum(second.days.map((x) => x.made ?? '0'))).toBe('96.9');
    expect(second.days.map((x) => [x.booked, x.made])).toEqual([
      ['-4', undefined],
      ['98.9', '96.9'],
      ['-2', undefined],
    ]);
    // what was sold and what is held, had that become worthless, are together the dollars that moved: 2,096.9 came back of 6,000
    expect(sum([coinsSold(second.rows)[ETH]!, second.held.gain])).toBe('-3903.1');
  });

  it('takes the average of what was paid, and begins again once everything is sold', () => {
    const one = (side: 'buy' | 'sell', amount: string, at: string, days: number) => ({
      ...fill('ETH-USDC', side, amount, at, days, null, '0'),
      builderFee: '0',
    });
    const made = (...fills: VenueFill[]) =>
      rowsOf(movedOf({ ...none, fills }), price).flatMap((row) => (row.sold === null ? [] : [str(row.sold)]));
    // 1 at 2,000 and 1 at 3,000: half of it for 1,500 made 250, the rest for 3,900 made 150, and the next purchase has a price of its own
    expect(
      made(
        one('buy', '1', '2000', 9),
        one('buy', '1', '3000', 8),
        one('sell', '0.5', '3000', 7),
        one('sell', '1.5', '2600', 6),
        one('buy', '1', '100', 5),
        one('sell', '1', '90', 4),
      ),
    ).toEqual(['-10', '150', '250']);
  });

  // Catches: dollars from us that read as a deposit, as somebody's transfer or as earned.
  it('calls dollars that we added added, and never earned', () => {
    const arrivals = [
      { arrivalId: 'granted:3-0', kind: 'transfer_in', asset: 'USDC', amount: '5000', arrivedAt: new Date(ago(1)).toISOString() } as const,
    ];
    const { lines, sums } = ask(
      {},
      rowsOf(movedOf({ ...none, arrivals }), () => null),
    );
    expect(lines).toMatchObject([{ words: 'USDC added', more: 'From us. Not real money', amount: '5000' }]);
    expect(sums!.earned).toBe('0');
  });

  // Catches: a coin that somebody was sent, sold and told as if all of it were gain, or as if it had made nothing.
  it('says that it isn’t known of a coin that wasn’t bought here, and counts its fee', () => {
    const arrivals = [
      { arrivalId: 'x', kind: 'transfer_in', asset: 'ETH', amount: '1', arrivedAt: new Date(ago(9)).toISOString() } as const,
    ];
    const fills = [
      fill('ETH-USDC', 'sell', '1', '3000', 8, null, '0.99'),
      fill('ETH-USDC', 'buy', '1', '2000', 7, null, '0.99'),
      fill('ETH-USDC', 'sell', '1', '2100', 6, null, '0.99'),
    ];
    const all = rowsOf(movedOf({ ...none, arrivals, fills }), () => dec('2900')!);
    const first = ask({ what: 'trades', to: ago(7.5) }, all);
    expect(first.lines).toMatchObject([{ effect: null, fee: '1' }]);
    expect(first.sums).toMatchObject({ earned: '-1', blind: ['ETH'] });
    expect(first.gaps).toEqual(['Your PnL on the ETH you sold is unknown: some of it wasn’t bought here. Only the fees are counted']);
    // once all of it was gone, what is bought next has a price again
    expect(ask({ what: 'trades', from: ago(7.5) }, all)).toMatchObject({ gaps: [], sums: { earned: '98', sold: '100' } });
    expect(coinsSold(all)).toEqual({ 'ETH-USDC': null });
  });
});

describe('what was earned', () => {
  // Catches: a fee paid in the coin that was bought, counted as no fee in a day, in a year and on the paper for the tax.
  it('counts a fee paid in a coin at the price of its own trade, and says so where that has none', () => {
    const bought = (symbol: string) =>
      rowsOf(movedOf({ ...none, fills: [{ ...fill(symbol, 'buy', '2', '200', 3, null, '0.01'), feeAsset: 'SOL' }] }), () => null);
    expect(uncounted(bought('SOL-USDC'))).toBeNull();
    expect(yearsOf(bought('SOL-USDC'), [], NOW)).toMatchObject([{ fees: '-4', booked: '-4' }]);
    expect(uncounted(bought('SOL-ETH'))).toMatch(/^The price of SOL on .+ is unknown, so the fees have no total\.$/);
  });
  // Catches: a withdrawal told as free, and a year added up, before the exchange says what it cost.
  it('says that a withdrawal’s cost isn’t known until it is told', () => {
    const sent = (more: Partial<Left>) => rowsOf(movedOf({ ...none, left: [{ ...month.left[0]!, ...more }] }), price);
    const unknown = { networkFee: { known: false } } as const;
    const flying = sent({ status: 'pending', ...unknown });
    expect(flying).toMatchObject([{ effect: null, fee: null }]);
    expect(uncounted(flying)).toMatch(/^The cost of moving USDC on .+ is unknown/);
    expect(ask({}, flying).gaps).toEqual(['The effect of one line on your total is unknown. The sums leave it out']);
    // the exchange has booked nothing of one that it never answered, and one that failed cost nothing
    const lost = sent({ status: 'pending', unanswered: true, ...unknown });
    expect([lost[0]!.effect, uncounted(lost)]).toEqual([null, null]);
    // Catches: "USDC withdrawn −$20.00" about money that never left.
    const stayed = sent({ status: 'failed', ...unknown });
    expect(stayed).toMatchObject([
      { fee: '0', effect: '0', amount: null, words: expect.stringMatching(/^[\d.]+ USDC didn’t leave trading$/) },
    ]);
    expect(sent({ status: 'done' })).toMatchObject([{ fee: '1' }]);
    expect(uncounted(sent({ status: 'done' }))).toBeNull();
  });
  // Catches: a note that a spreadsheet runs as a formula, and a trade without a stop that reads as if it risked nothing.
  it('writes the chosen trades with their notes, and leaves what isn’t known empty', () => {
    const on = { ...trade, setup: 'Breakout', note: '=1+1, "late"', risk: '9.4', against: '0.012', favour: '0.034' },
      off = { ...trade, id: 'b', result: '-0.8', setup: null, note: '', risk: null, against: null, favour: null };
    const lines = tradesFile([on, off], ['1 more trade closed']).split('\r\n');
    expect(lines[1]!.split(',').slice(2, 10).join()).toBe('BTC-PERP,long,0.01,90000,92000,18.8,by hand,Breakout');
    expect(lines[1]).toContain(`,"'=1+1, ""late""",9.4,2,1.2,3.4`);
    expect(lines[2]!.endsWith(',-0.8,by hand,,,,,,')).toBe(true);
    expect(lines[3]).toBe(',Total,,,,,,18');
    expect(lines).toContain('1 more trade closed');
  });
  // Catches: a year that is missing because its only cost was that of a withdrawal.
  it('begins with the first year that cost something, also without a trade', () => {
    const one = { ...rows.find((row) => row.group === 'money' && row.fee !== '0')!, at: Date.parse('2024-06-01T00:00:00Z') };
    expect(yearsOf([...rows, one], [trade], NOW).map((year) => [year.id, year.fees])).toEqual([
      ['2026', expect.any(String)],
      ['2025', '0'],
      ['2024', `-${one.fee}`],
    ]);
    expect(yearsOf([], [], NOW)).toEqual([]);
  });

  // Catches: days that don't come to the figure above them, and a day without a trade that is missing from the row.
  it('is the same by day, by market and together', () => {
    const { moments } = past();
    const [start, end] = [moments[0]!, moments.at(-1)!];
    const results = resultsOf(start, end, rows, [trade], []);
    const days = daysOf(rows, [trade], start.t, NOW);
    const change = changeOf(start, end);
    expect(results.total).toBe(sum([change.trading, change.coins, change.funding, change.fees]));
    expect(results.total).toBe(
      sum([results.closed, results.openNow, `-${results.openBefore}`, results.coins, results.funding, results.fees]),
    );
    expect(sum(results.rows.map((one) => one.total!))).toBe(sum([results.closed, results.openNow, results.funding, results.fees]));
    expect(results.rows.map((one) => one.market)).toEqual(['BTC-PERP', null, 'ETH-USDC']);
    expect(sum(days.map((one) => one.booked))).toBe(sum([results.closed, results.funding, results.fees]));
    expect(days.at(-1)!.soFar).toBe(sum(days.map((one) => one.booked)));
    expect(days.length).toBeGreaterThanOrEqual(25);
    expect(days.reduce((many, one) => many + one.won, 0)).toBe(1);
  });

  // Catches: the phone's 30 days cutting their first day at the present hour while it reads as the whole day, so that two screens
  // had two sums for the same days.
  it('counts the first day whole, whatever the hour is', () => {
    const [first] = daysOf(rows, [trade], trade.closedAt + 60_000, NOW);
    expect(first).toMatchObject({ won: 1, closed: '20' });
  });

  it('counts what stood open before the range began', () => {
    const { moments } = past();
    // on that day the trade was open with 8 of profit: 7.22 with its fee and the funding taken off
    const from = moments.find((one) => one.t === ago(11))!;
    const results = resultsOf(from, moments.at(-1)!, rows, [trade], []);
    expect(results).toMatchObject({ closed: '20', openNow: '0', openBefore: '8' });
  });

  it('puts every year on paper so that it adds up', () => {
    const [year] = yearsOf(rows, [trade], NOW);
    expect(year).toMatchObject({ id: '2026', closed: '20', funding: '-0.37', fees: '-2.04', booked: '17.59', won: 1, lost: 0 });
  });

  it('splits resultsOf into a reusable settled base that matches resultsOf across live open updates', () => {
    const { moments } = past();
    const [start, end] = [moments[0]!, moments.at(-1)!];
    const lostTrade: Trade = { ...trade, id: 'ETH-PERP-1', market: 'ETH-PERP', result: '-5.5', closedAt: ago(8) };
    const trades = [trade, lostTrade];
    const base = resultsBaseOf(start.t, rows, trades);
    for (const open of [
      [],
      [{ market: 'BTC-PERP', profit: '12.5' }],
      [
        { market: 'BTC-PERP', profit: '-3.25' },
        { market: 'SOL-PERP', profit: '4.1' },
      ],
    ]) {
      expect(resultsFromBase(start, end, base, open)).toEqual(resultsOf(start, end, rows, trades, open));
    }
  });

  it('memoizes activityOf grouping and search text per rows array while updating on fresh rows', () => {
    expect(ask({ text: 'btc' }).lines.map((one) => one.id)).toEqual(['BTC-PERP-10', 'f1', 'BTC-PERP-15']);
    expect(ask({ text: 'btc 20' }).lines.map((one) => one.id)).toEqual(['BTC-PERP-10']);
    expect(ask({ what: 'money' }).lines.length).toBeGreaterThan(0);
    const extra: Row = { ...rows[0]!, id: 'extra-sol', words: 'SOL bought', asset: 'SOL', market: 'SOL-USDC' };
    const fresh = [extra, ...rows];
    expect(ask({ text: 'extra-sol' }, rows).lines).toEqual([]);
    expect(ask({ text: 'extra-sol' }, fresh).lines.map((one) => one.id)).toEqual(['extra-sol']);
  });
});

// Catches: typing the amount shown for a trade, fee or coin order finds nothing (#20105).
it('finds the displayed cents and whole dollars, including signs, carry and a trade’s result after costs', () => {
  const fills = [
    fill('BTC-PERP', 'sell', '0.01', '91000', 10, '-119.004', '0.20'),
    fill('ETH-PERP', 'buy', '1', '3000', 9, null, '0.366'),
    fill('SOL-USDC', 'buy', '10', '122.7078', 8, null, '0.1'),
    fill('SOL-USDC', 'sell', '4', '117.292', 7, null, '0.1'),
    fill('ETH-PERP', 'sell', '1', '3251', 6, '251.019', '1.01'),
  ];
  const history = [{ ...trade, result: '-123.676' }];
  const all = rowsOf(movedOf({ ...none, fills }), price, history);
  const find = (text: string) => activityOf(all, { text }, 100, [], NOW, history);
  for (const [i, texts] of [
    [0, ['123', '123.68', '−$123.68', '-123.68']],
    [1, ['0.38', '$0.38']],
    [2, ['1,227', '$1,227.08', '1227.08']],
    [3, ['469', '469.17']],
    [4, ['250', '+$250.00']],
  ] as const) {
    for (const text of texts)
      expect(
        find(text).lines.map((l) => l.id),
        text,
      ).toContain(fills[i]!.fillId);
  }
  expect(find('123.67').lines).toHaveLength(0);
  expect(find('SOL 123.68').lines).toHaveLength(0);
});

// Catches: a day's only row can't be found by the cents it carries in the calendar, or a search drops part of the funding (#20104, #20105).
it('keeps a grouped funding result searchable and the days equal to the week and headline', () => {
  const monday = new Date(2026, 11, 21, 12).getTime();
  const funding = ['0.004', '-0.858', '-0.858'].map((amount, i) => ({
    ...month.funding[0]!,
    paymentId: String(i),
    amount,
    periodAt: new Date(monday + (i ? DAY + i * 3600000 : 0)).toISOString(),
  }));
  const all = rowsOf(movedOf({ ...none, funding }), price);
  const days = daysOf(all, [], monday, monday + DAY);
  expect(days.map((d) => d.cents)).toEqual(['0', '-1.71']);
  expect(sum(days.map((d) => d.cents))).toBe(daysOf(all, [], monday, monday + DAY, 'week')[0]!.cents);
  expect(sum(days.map((d) => d.cents))).toBe('-1.71');
  const hits = ask({ text: '−$1.71' }, all);
  expect(hits.lines.map((l) => l.id)).toEqual(['2', '1']);
  expect(hits.sums.funding).toBe('-1.716');
  expect(activityFile(hits)).toContain('-1.716');
  expect(ask({ text: '1.71', what: 'funding' }, all).lines).toHaveLength(0);
});

// Catches: "What fits · one line −$7.08" above a line that says −$8.34.
it('comes to what the lines that fit say, and counts nothing of a trade twice', () => {
  const at = (days: number) => ago(days);
  const deal = (side: 'buy' | 'sell', amount: string, days: number, made: string, before: string, fee: string): VenueFill => ({
    ...fill('BTC-PERP', side, amount, '90000', days, made, fee),
    builderFee: '0',
    positionBefore: before,
  });
  const fills = [
    deal('buy', '0.02', 15, '0', '0', '1.26'),
    deal('sell', '0.02', 10, '-5.82', '0.02', '1.26'),
    // closed in two parts, so that no line says the whole of it
    deal('buy', '0.02', 8, '0', '0', '1'),
    deal('sell', '0.01', 7, '4', '0.02', '0.5'),
    deal('sell', '0.01', 6, '3', '0.01', '0.5'),
    fill('SOL-USDC', 'buy', '10', '122.7078', 5, null, '0.1'),
  ];
  const pays = (days: number, amount: string, samples?: number) => ({
    ...month.funding[0]!,
    paymentId: `paid ${days}`,
    amount,
    periodAt: new Date(at(days)).toISOString(),
    ...(samples === undefined ? {} : { samples }),
  });
  // an hour, the sum of a whole day, and one that was paid for the trade after it
  const funding = [pays(12.5, '-0.3'), pays(12, '-0.2', 24), pays(7.5, '-0.05')];
  const history = tradesOf(fills, funding);
  expect(history.map((one) => one.result)).toEqual(['4.95', '-8.84']);
  const all = rowsOf(movedOf({ ...month, fills, funding, left: [], departed: [] }), price, history);
  const find = (text: string, what?: 'trades') => activityOf(all, { text, ...(what ? { what } : {}) }, 100, [], NOW, history);
  const one = find('8.84');
  expect(one.lines).toHaveLength(1);
  expect(one.comesTo).toBe('-8.84');
  // the sums, the days and the file stay what was booked by exactly these lines
  expect(one.sums.earned).toBe('-7.08');
  expect(activityFile(one)).toContain('-7.08');
  // with its opening order and its funding beside it, and the other trade in its parts: all of it once
  const both = find('btc');
  expect(both.lines).toHaveLength(8);
  expect(both.comesTo).toBe(sum(['-8.84', '4.95']));
  expect(both.comesTo).toBe(both.sums.earned);
  expect(find('btc', 'trades').comesTo).toBe(sum(['-8.84', '5']));
  expect(find('1.26').comesTo).toBe('-1.26');
  expect(find('2.5').comesTo).toBe('2.5');
  expect(find('3').comesTo).toBe(sum(['3.5', '2.5']));
  // what a coin was worth is no result, and money that came in says how much
  expect(find('1227.08')).toMatchObject({ lines: { length: 1 }, comesTo: null });
  expect(find('1000')).toMatchObject({ lines: { length: 1 }, comesTo: '1000' });
  expect(activityOf(all, {}, 100, [], NOW, history).comesTo).toBeUndefined();
});

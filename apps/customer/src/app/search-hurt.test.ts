import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { followedStop, hurtFixture, stopOrder, waitingOrder } from '../features/trade/risk/__fixtures__/hurt-fixture';
import type { OwnRisk } from '../features/trade';
import { searchAnswerCopy } from './search-answer-copy';
import type { AnswerRow } from './search-answers';
import { readAsk } from './search-ask';
import { answerRisk, type RiskWorld } from './search-hurt';
import { searchHurtCopy } from './search-hurt-copy';

type Account = OwnRisk['account'];
type Own = Partial<Pick<Account, 'orders' | 'protections' | 'markets'>> & Partial<OwnRisk>;

function ask(name: Parameters<typeof hurtFixture>[0] | 'nothing', typed: string, over: Own & { hidden?: boolean; all?: boolean } = {}) {
  const base = hurtFixture(name === 'nothing' ? 'isolated' : name);
  const { hidden = false, all = false, orders = [], protections = [], markets: listing = base.markets, ...own } = over;
  const account = { ...base, orders, protections, markets: listing, positions: name === 'nothing' ? [] : base.positions };
  const markets = base.markets!.map(({ symbol }) => {
    const coin = symbol.replace(/^xyz:|-PERP$/g, '');
    return { symbol, name: symbol, coin, coinName: coin, perp: true, last: '1', lot: '0.001', desk: `/trade/futures/${symbol}` };
  });
  const read = readAsk(typed, new Map(markets.map(({ coin }) => [coin.toLowerCase(), coin])));
  if (read?.verb !== 'risk') throw new Error(`"${typed}" was not read as a question about risk`);
  const world: RiskWorld = {
    window: {
      markets,
      account: { connected: true, owner: null, hidden, positions: account.positions, orders, spotFree: null },
      onFutures: true,
      spotForm: false,
      typed,
      signedIn: true,
      top: [],
      here: null,
      near: () => null,
      t: searchAnswerCopy.forLocale('en').t,
    },
    own: { account, fills: [], spotOrders: [], cancelsAt: null, reading: false, ...own },
    failed: false,
    when: (at) => at.slice(0, 16),
    now: Date.parse('2026-12-23T04:00:00Z'),
    all,
    t: searchHurtCopy.forLocale('en').t,
  };
  return answerRisk(read, world);
}
const asked = (row: AnswerRow | undefined) => (row?.act.do === 'desk' ? row.act.ask : row?.act.do === 'type' ? row.act.text : undefined);

describe('what can hurt me', () => {
  it('a line for each thing that could cost the most, each with its fix, and nothing chosen for the person', () => {
    const { rows, choose } = ask('sharedStocks', 'what can hurt me');
    expect(choose).toBe(true);
    expect(rows.map(({ label, tag }) => [label, tag])).toEqual([
      ['TSLA short is closest to liquidation', 'Stop at 392.60'],
      ['NVDA short has no stop', 'Stop at 219.01'],
      ['MSFT short has no stop', 'Stop at 534.30'],
      ['4 more positions have no stop you can count on', 'See each one'],
      ['If every price rises 10%', 'See each one'],
      ['No outside price from 2026-12-24T18:00 to 2026-12-28T01:05', 'See each one'],
      ['If you go offline', 'See each one'],
      ['If every price rises 5%', 'See each one'],
    ]);
    expect(rows[0]!.hint).toContain('6 other positions share its margin and go with it.');
    expect(asked(rows[0])).toEqual({ kind: 'stop', symbol: 'xyz:TSLA-PERP', side: 'short', price: '392.6' });
    expect(rows[4]!.value?.text).toBe('about −$392.34');
    expect(asked(rows[4])).toBe('what if everything rises 10%');
  });

  it('at most eight lines, the rest behind More', () => {
    const order = waitingOrder({ symbol: 'xyz:NVDA-PERP', side: 'sell', price: '220', remaining: '2' });
    const { rows } = ask('sharedStocks', 'what can hurt me', { orders: [order] });
    expect(rows).toHaveLength(8);
    expect(rows.at(-1)).toMatchObject({ label: '2 more lines', act: { do: 'more' } });
    expect(rows.find((row) => row.key === 'waiting')).toMatchObject({
      label: 'A waiting order can still add to your positions',
      hint: 'About $440.00 more: NVDA. Your stops may not cover that part.',
      act: { do: 'desk', ask: { kind: 'cancel', ids: ['c1'] } },
    });
    expect(ask('sharedStocks', 'what can hurt me', { orders: [order], all: true }).rows).toHaveLength(9);
  });

  it('a stop that comes before the liquidation is said, and then the fix is a smaller position', () => {
    const orders = [stopOrder('xyz:HOOD-PERP', 'buy', '89', '0')];
    const { rows, note } = ask('isolated', 'what can hurt me', { orders });
    expect(rows[0]!.hint).toContain('Your stop at 89.000 comes first.');
    expect(asked(rows[0])).toEqual({ kind: 'close', symbol: 'xyz:HOOD-PERP', side: 'short', percent: 50 });
    expect(note).toContain('up to 10% past its price');
  });

  // Catches: "every position has a stop" beside a stop that sits behind the liquidation, or may never fill.
  it('a stop that can’t help is said to be one, with a price that works beside it', () => {
    const late = ask('isolated', 'no stop', { orders: [stopOrder('xyz:HOOD-PERP', 'buy', '92', '0.047')] });
    expect(late.note).not.toContain('Every position has a stop');
    expect(late.rows).toMatchObject([
      {
        label: 'HOOD short has a stop that comes too late',
        hint: expect.stringContaining('Liquidation comes before your stop at 92.000.'),
      },
    ]);
    expect(asked(late.rows[0])).toMatchObject({ kind: 'stop', symbol: 'xyz:HOOD-PERP', side: 'short' });
    const limit = ask('isolated', 'no stop', { orders: [stopOrder('xyz:HOOD-PERP', 'buy', '89', '0.047', 'limit')] });
    expect(limit.rows[0]!.label).toBe('HOOD short has a stop that may not fill');
  });

  it('no positions: one plain line and no rows', () => {
    const { rows, note } = ask('nothing', 'what can hurt me');
    expect([rows, note]).toEqual([[], 'You have no open positions, so there is nothing to liquidate and no stop missing.']);
  });

  it('stops that were not read are named as unknown, never as missing', () => {
    const { rows, note } = ask('isolated', 'what can hurt me', { orders: null, protections: null });
    expect(note).toContain('didn’t load, so what they would do is not known');
    expect(rows.some(({ label, hint }) => /no stop/.test(label + hint))).toBe(false);
  });

  it('a liquidation nobody can work out is said, not left out', () => {
    const { rows, note } = ask('contradicts', 'what can hurt me');
    expect(note).toContain('Whether a 10% move would liquidate these is not known: GOLD short, PLTR long, TSLA short.');
    expect(rows.find((row) => row.key === 'crash:10')!.hint).toBe('Whether it would liquidate anything is not known.');
    // Catches: "stays open" on a row whose own liquidation price the move goes past.
    const each = ask('contradicts', 'what if everything rises 90%').rows.map(({ label, hint }) => [label, hint]);
    expect(Object.fromEntries(each)).toEqual({
      'GOLD short': 'That is past its liquidation price, 8,171.52. Only the rest of your account could still hold it.',
      'PLTR long': 'Whether the exchange would liquidate it is not known.',
      'TSLA short': 'Whether the exchange would liquidate it is not known.',
    });
  });

  it('hidden balances stay hidden', () => {
    for (const typed of ['what can hurt me', 'no stop', 'what if everything rises 10%'])
      expect(
        JSON.stringify([
          ask('mixed', typed, { hidden: true }).rows.map((row) => [row.label, row.hint, row.value]),
          ask('mixed', typed, { hidden: true }).note,
        ]),
      ).not.toMatch(/\$/);
  });
});

it('a move names what it closes, and what it costs', () => {
  const orders = [stopOrder('xyz:NVDA-PERP', 'buy', '220', '100')];
  const { rows, note } = ask('sharedStocks', 'what if nvda rises 4%', { orders });
  expect(note).toMatch(/^If NVDA rises 4%: about −\$\d/);
  expect(rows.map(({ label, hint }) => [label, hint])).toEqual([['NVDA short', 'Your stop closes it at about 220.000.']]);
  expect(ask('sharedStocks', 'what if nvda goes to 100').note).toMatch(/^If NVDA goes to 100.00: about \+\$/);
  expect(ask('sharedStocks', 'what if doge falls 5%')).toMatchObject({ rows: [], note: 'You have no open position in DOGE.' });
  expect(ask('sharedStocks', 'what if pancakes falls 5%').rows.map((row) => row.tag)).toEqual(['Try', 'Try']);
});

it('the weekend lists the orders that can still fill in it, each with its cancel', () => {
  const order = waitingOrder({ symbol: 'xyz:NVDA-PERP', side: 'buy', price: '200', remaining: '2' });
  const { rows, note } = ask('sharedStocks', 'weekend', { orders: [order] });
  expect(note).toBe('No outside price from 2026-12-24T18:00 to 2026-12-28T01:05.');
  expect(rows.at(-1)).toMatchObject({ label: 'Order to buy 2 NVDA at 200.00', tag: 'Cancel it' });
  expect(asked(rows.at(-1))).toEqual({ kind: 'cancel', name: 'NVDA', ids: ['c1'] });
});

it('going offline: what waits at the exchange, what needs our server, and what auto-cancel would take away', () => {
  const orders = [stopOrder('xyz:CRCL-PERP', 'buy', '95', '100')];
  const protections = [followedStop({ symbol: 'ETH-PERP', side: 'buy', triggerPrice: '1900' })];
  const { rows } = ask('mixed', 'what if i go offline', { orders, protections, cancelsAt: '2026-12-23T09:00:00Z' });
  const said = Object.fromEntries(rows.map((row) => [row.label, row.hint]));
  expect(said['Auto-cancel is on']).toContain('your stops too');
  expect(said['CRCL short: stop at 95.000']).toContain('Waits at the exchange');
  expect(said['ETH short: stop at 1,900.00']).toContain('only works while our server follows the price');
  expect(said['GOLD short has no stop']).toContain('Nothing closes it while you are away');
});

// Catches: a read that failed said as good news: nothing follows an outside price, nothing is held, nothing would close.
describe('what didn’t load is never said to be nothing', () => {
  it('the weekend, without the orders or without the list of markets', () => {
    expect(ask('nothing', 'weekend').note).toContain('Nothing you hold or have waiting follows an outside price');
    expect(ask('nothing', 'weekend', { orders: null })).toMatchObject({
      rows: [],
      note: 'Your waiting orders didn’t load, so they are not in this answer.',
    });
    expect(ask('sharedStocks', 'weekend', { markets: null })).toMatchObject({
      rows: [],
      note: 'The list of markets didn’t load, so when an outside price stops is not known.',
    });
    expect(ask('sharedStocks', 'what can hurt me', { markets: null }).note).toContain('when an outside price stops is not known');
    expect(ask('nothing', 'weekend', { orders: null, markets: null, reading: true }).note).toBe('Still reading the rest.');
  });

  it('a move of stocks or coins, when the list of markets doesn’t say which is which', () => {
    const { rows, note } = ask('isolated', 'what if stocks fall 5%', { markets: null });
    expect([rows, note]).toEqual([[], 'Whether these are stocks is not known, so they are not counted: HOOD short.']);
    expect(ask('isolated', 'what if stocks fall 5%', { markets: null, reading: true }).note).toBe('Still reading the rest.');
    expect(ask('isolated', 'what if crypto falls 5%').note).toBe('You have no open position in coins.');
    const some = ask('sharedStocks', 'what if stocks rise 1%', {
      markets: hurtFixture('sharedStocks').markets!.filter(({ symbol }) => symbol !== 'xyz:TSLA-PERP'),
    });
    expect(some.note).toContain('Whether these are stocks is not known, so they are not counted: TSLA short.');
  });

  it('a move, when the stops didn’t load: nothing is said to stay open or to close nothing', () => {
    const unread = { orders: null, protections: null };
    const { rows, note } = ask('sharedStocks', 'what if nvda rises 1%', unread);
    expect(note).toContain('Your stops and waiting orders didn’t load');
    expect(rows[0]!.hint).not.toContain('Stays open');
    const all = ask('sharedStocks', 'what can hurt me', unread).rows;
    expect(all.find((row) => row.key === 'crash:5')!.hint).toMatch(/Your stops didn’t load\.$/);
    expect(JSON.stringify(all)).not.toContain('Closes nothing');
  });

  it('going offline, without the auto-cancel or the spot orders', () => {
    const orders = [stopOrder('xyz:HOOD-PERP', 'buy', '89', '0')];
    const row = ask('isolated', 'what can hurt me', { orders, cancelsAt: undefined }).rows.find((one) => one.key === 'offline');
    expect(row!.hint).toBe('1 stop at the exchange keeps working. Whether auto-cancel is on didn’t load.');
    expect(ask('nothing', 'what if i go offline', { spotOrders: null }).note).toContain('Your spot orders didn’t load.');
  });
});

it('no word here promises that somebody is safe', () => {
  expect(fs.readFileSync(new URL('./search-hurt-copy.ts', import.meta.url), 'utf8')).not.toMatch(/\bsafe/i);
});

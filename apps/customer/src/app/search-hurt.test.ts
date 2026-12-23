import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { followedStop, hurtFixture, stopOrder, waitingOrder } from '../features/trade/risk/__fixtures__/hurt-fixture';
import type { OwnRisk, VenueOrder } from '../features/trade';
import { searchAnswerCopy } from './search-answer-copy';
import type { AnswerRow } from './search-answers';
import { readAsk } from './search-ask';
import { answerRisk, type RiskWorld } from './search-hurt';
import { searchHurtCopy } from './search-hurt-copy';

type Own = { orders?: readonly VenueOrder[] | null; protections?: OwnRisk['account']['protections'] } & Partial<OwnRisk>;

function ask(
  name: Parameters<typeof hurtFixture>[0] | 'nothing',
  typed: string,
  over: Own & { hidden?: boolean; unlisted?: boolean } = {},
) {
  const { hidden = false, unlisted = false, orders = [], protections = [], ...own } = over;
  const base = hurtFixture(name === 'nothing' ? 'isolated' : name);
  const account = { ...base, orders, protections, positions: name === 'nothing' ? [] : base.positions, ...(unlisted && { markets: null }) };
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
      ['TSLA short is closest to liquidation', 'Put a stop at 392.60'],
      ['NVDA short has no stop', 'Put a stop at 219.01'],
      ['MSFT short has no stop', 'Put a stop at 534.30'],
      ['4 more positions have no stop', 'See each one'],
      ['No outside price from 2026-12-24T18:00 to 2026-12-28T01:05', 'See each one'],
      ['If every price rises 5%', 'See each one'],
      ['If every price rises 10%', 'See each one'],
      ['If you go offline', 'See each one'],
    ]);
    expect(rows[0]!.hint).toContain('It shares its margin with 6 other positions, and they all go together.');
    expect(asked(rows[0])).toEqual({ kind: 'stop', symbol: 'xyz:TSLA-PERP', side: 'short', price: '392.6' });
    expect(rows.slice(5, 7).map((row) => row.value?.text)).toEqual(['−$392.34', '−$392.34']);
    expect(asked(rows[6])).toBe('what if everything rises 10%');
  });

  it('a stop that comes before the liquidation is said, and then the fix is a smaller position', () => {
    const orders = [stopOrder('xyz:HOOD-PERP', 'buy', '89', '10')];
    const [first] = ask('isolated', 'what can hurt me', { orders }).rows;
    expect(first!.hint).toContain('Your stop at 89.00 comes first.');
    expect(asked(first)).toEqual({ kind: 'close', symbol: 'xyz:HOOD-PERP', side: 'short', percent: 50 });
  });

  it('no positions: one plain line and no rows', () => {
    const { rows, note } = ask('nothing', 'what can hurt me');
    expect([rows, note]).toEqual([[], 'You have no open positions, so there is nothing to liquidate and no stop missing.']);
  });

  it('stops that were not read are named as unknown, never as missing', () => {
    const { rows, note } = ask('isolated', 'what can hurt me', { orders: null, protections: null });
    expect(note).toContain('which positions have none is not known');
    expect(rows.some(({ label, hint }) => /no stop/.test(label + hint))).toBe(false);
  });

  it('a liquidation nobody can work out is said, not left out', () => {
    const { rows, note } = ask('contradicts', 'what can hurt me');
    expect(note).toContain('Whether it would liquidate these is not known: GOLD short, PLTR long, TSLA short.');
    expect(rows.find((row) => row.key === 'crash:10')!.hint).toBe('Whether it would liquidate anything is not known.');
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
  expect(note).toMatch(/^If NVDA rises 4%: −\$\d/);
  expect(rows.map(({ label, hint }) => [label, hint])).toEqual([['NVDA short', 'Your stop at 220.00 closes it.']]);
  expect(ask('sharedStocks', 'what if nvda goes to 100').note).toMatch(/^If NVDA goes to 100.00: \+\$/);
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

it('an index and a share that close at another minute each keep their own hours, and a market without published hours is named', () => {
  const { rows } = ask('noPrice', 'what can hurt me');
  expect(rows.filter((row) => row.key.startsWith('weekend:')).map(({ label, hint }) => [label, /price: (.*)\.$/.exec(hint)?.[1]])).toEqual([
    ['No outside price from 2026-12-24T18:00 to 2026-12-28T01:05', 'AMZN, GOOGL, META, MSFT and 1 more'],
    ['No outside price from 2026-12-24T18:15 to 2026-12-27T23:00', 'XYZ100'],
  ]);
  expect(ask('mixed', 'what can hurt me').note).toContain('is not known for: GOLD.');
});

// Catches: a read that failed told as "no stop on the way" or as nothing to worry about, so that a person puts a second stop or sleeps on a share.
it('what did not load is named as unknown, never as nothing there', () => {
  const move = ask('isolated', 'what if everything rises 1%', { orders: null });
  expect(move.note).toContain('Your stops didn’t load');
  expect(move.rows.map(({ hint }) => hint)).toEqual(['']);
  const crash = ask('isolated', 'what can hurt me', { protections: null }).rows.find((row) => row.key === 'crash:5');
  expect(crash!.hint).toBe('Whether a stop would close anything is not known.');
  expect(ask('nothing', 'weekend', { orders: null }).note).toBe('Your waiting orders didn’t load, so which of them can fill is not known.');
  expect(ask('isolated', 'weekend', { unlisted: true }).note).toContain('is not known for: HOOD.');
  expect(ask('isolated', 'what if stocks fall 5%', { unlisted: true })).toMatchObject({
    rows: [],
    note: expect.stringContaining('didn’t load'),
  });
});

it('going offline: what waits at the exchange, what needs our server, and what auto-cancel would take away', () => {
  const orders = [stopOrder('xyz:CRCL-PERP', 'buy', '95', '100')];
  const protections = [followedStop({ symbol: 'ETH-PERP', side: 'buy', triggerPrice: '1900' })];
  const { rows } = ask('mixed', 'what if i go offline', { orders, protections, cancelsAt: '2026-12-23T09:00:00Z' });
  const said = Object.fromEntries(rows.map((row) => [row.label, row.hint]));
  expect(said['Auto-cancel is on']).toContain('your stops too');
  expect(said['CRCL short: stop at 95.00']).toContain('Waits at the exchange');
  expect(said['ETH short: stop at 1,900.00']).toContain('only works while our server follows the price');
  expect(rows.find((row) => row.label.startsWith('ETH short'))).toMatchObject({ tag: 'Put one at the exchange' });
  expect(said['GOLD short has no stop']).toContain('Nothing closes it while you are away');
});

it('no word here promises that somebody is safe', () => {
  expect(fs.readFileSync(new URL('./search-hurt-copy.ts', import.meta.url), 'utf8')).not.toMatch(/\bsafe/i);
});

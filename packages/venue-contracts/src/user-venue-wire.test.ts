import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueWireError,
  decodeVenueWire,
  encodeVenueWire,
  isLastingWire,
  lastingWire,
  readVenueAnswer,
  venueWireText,
} from './user-venue-wire.js';
import { userVenueReads } from './user-venue-calls.js';
import { pastPricesOf } from './past-prices.js';
import type { AccountBefore, AccountCopyMade, AccountFound, BorrowedBook, UserVenueAccountCopy } from './account-copy.js';
import type { ReplayDecision, ReplayRunResult, ReplayScenarioPublic } from './replay.js';
import type { UserVenueBalanceGlance, UserVenueMarket } from './user-venue.js';
import type { PracticeRunAdd, PracticeRunStart, UserVenuePracticeRuns } from './practice-runs.js';

describe('user-venue wire', () => {
  it("carries a fill's position before it (#13794) as a decimal string both ways, and a fill without one stays without", () => {
    const fill = { fillId: 'f1', price: parseAmount('2000'), amount: parseAmount('0.02'), positionBefore: parseAmount('-0.05') };
    const json = JSON.parse(JSON.stringify(encodeVenueWire(fill)));
    expect(json.positionBefore).toBe('-0.05');
    expect(decodeVenueWire(json)).toEqual(fill);
    const { positionBefore: _p, ...without } = fill;
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(without))))).toEqual(without);
    expect(() => decodeVenueWire({ positionBefore: 0.05 })).toThrow(/decimal string/);
  });

  // Catches: what a play-money account began with left as text, which reads as a tiny fraction of it, or a missing price that breaks the whole answer.
  it('carries the play-money accounts of a person, and what a fresh one begins with', () => {
    const at = new Date('2026-12-30T00:00:00.000Z');
    const run = {
      run: '7',
      startedAt: at,
      start: parseAmount('10000'),
      added: parseAmount('500'),
      worth: parseAmount('0.41'),
      made: parseAmount('-9999.59'),
      open: 0,
      strategies: null,
    };
    const beside = { worth: parseAmount('4000.01'), made: parseAmount('-0.5'), open: 2 };
    const strategies = { ...beside, accounts: 1, whole: { worth: null, made: parseAmount('-10000.09'), open: 2 } };
    const view: UserVenuePracticeRuns = {
      stands: '8',
      turn: '8-1767052800000',
      now: { ...run, run: '8', coins: [{ coin: 'BTC', size: parseAmount('0.001') }] },
      kept: [{ ...run, start: null, worth: null, made: null, coins: [], keptAt: at, strategies }],
      least: parseAmount('10000'),
      most: parseAmount('1000000'),
      add: { nth: 1, least: parseAmount('100'), most: parseAmount('1000000') },
      holds: null,
      refused: null,
    };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(view))))).toEqual(view);
    const more: PracticeRunAdd = { turn: view.turn, nth: 1, amount: parseAmount('5000') };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(more))))).toEqual(more);
    const wanted: PracticeRunStart = { turn: view.turn, start: parseAmount('50000') };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(wanted))))).toEqual(wanted);
  });

  // Catches: the time an order ended arriving as text, so that whoever reads it as a date fails.
  it('carries when an order was placed and when it ended as times', () => {
    const record = { placedAt: new Date('2026-12-31T08:00:00.000Z'), endedAt: new Date('2026-12-31T08:20:00.000Z') };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(record))))).toEqual(record);
  });

  // Catches: daily-aggregated funding sample counts lost or coerced across the venue wire.
  it('carries optional funding payment samples as an integer and omits it when absent', () => {
    const base = {
      paymentId: '1794268800000:BTC',
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: parseAmount('1'),
      markPrice: null,
      rate: parseAmount('0.0001'),
      amount: parseAmount('-1.4'),
      asset: 'USDC-PERP',
      periodAt: new Date('2026-11-10T00:00:00.000Z'),
    };
    const aggregated = { ...base, samples: 7 };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(aggregated))))).toEqual(aggregated);
    const hourlyJson = JSON.parse(JSON.stringify(encodeVenueWire(base)));
    expect('samples' in hourlyJson).toBe(false);
    expect(decodeVenueWire(hourlyJson)).toEqual(base);
  });

  // Catches: a glance whose settled figure stays text, so every look for a fill or a deposit throws (#17287). `decodeVenueWire<T>` is a cast.
  // Catches: an account whose free money isn't known read as no account at all, and a figure of another list left as text.
  it('carries what a new order may use, one figure for each list, and null where the venue does not say', () => {
    const summary = {
      free: null,
      freeIsolated: parseAmount('190805.36'),
      freeOn: [
        { dex: 'xyz', free: parseAmount('12') },
        { dex: 'io', free: null },
      ],
      ordersHold: parseAmount('247949.24'),
      heldAt: [
        { symbol: 'BTC-PERP', heldMore: parseAmount('-73.06') },
        { symbol: 'xyz:TSLA-PERP', heldMore: null },
      ],
    };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(summary))))).toEqual(summary);
    expect(() => decodeVenueWire({ freeIsolated: 0.05 })).toThrow(/decimal string/);
  });

  it('carries the settled figure of a balance glance as an amount, and as null where the venue does not say', () => {
    for (const settled of [parseAmount('-900.5'), null]) {
      const glance: UserVenueBalanceGlance = {
        spot: [{ asset: 'USDC', total: parseAmount('50') }],
        perps: { asset: 'USDC-PERP', total: parseAmount('99.5'), settled },
      };
      expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(glance))))).toEqual(glance);
    }
  });

  // Catches: the past of several markets arriving with its time as text, so that every such answer was an error (#17872).
  it('carries what several markets cost in the past', () => {
    const bar = { openMs: Date.parse('2026-12-10T00:00:00Z'), open: '1.5', high: '2', low: '1', close: '1.25' };
    const told = [pastPricesOf('ETH-PERP', '1d', [bar])];
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(told))))).toEqual(told);
  });

  // Catches: a copied account whose times and amounts arrive as text, so nobody can copy one: "at.toISOString is not a function" (#17555).
  // The tests of the copy itself never see it, because there both sides run in one process.
  it('carries a public account that was read, and the copy made of it, with every time and amount', () => {
    const [n, at] = [parseAmount, new Date('2026-12-24T13:00:00.000Z')];
    const source = {
      address: '0xa',
      at,
      steady: true,
      ordersCut: true,
      there: n('1200.5'),
      here: n('1190'),
      left: [
        { what: 'coin', name: 'PURR', side: null, size: n('12'), worth: n('4.1'), why: 'not_here' },
        { what: 'coin', name: 'ODD', side: null, size: n('3'), worth: null, why: 'not_here' },
      ],
      leftInAll: 2,
      turned: [{ coin: 'USDH', amount: n('10'), dollars: n('9.99'), why: 'other_dollar' }],
    } as const;
    const place = { symbol: 'BTC-PERP', leverage: 5, isolated: false, size: n('0.1'), margin: n('900'), value: n('4500') } as const;
    const order = {
      symbol: 'BTC-PERP',
      side: 'sell',
      price: n('44000'),
      size: n('0.1'),
      closesOnly: true,
      placedAt: at,
      behind: null,
    } as const;
    const found: AccountFound = {
      ...source,
      elsewhere: n('50'),
      history: [
        { at, worth: n('0') },
        { at, worth: n('1250.5') },
      ],
      dollars: n('1000'),
      positions: [
        { ...place, side: 'long', entry: n('44800'), result: n('20'), liquidation: n('36000') },
        { ...place, side: 'short', entry: n('45200'), result: n('-20'), liquidation: null },
      ],
      orders: [
        { ...order, id: '1', kind: 'stop', trigger: n('44100'), limit: false },
        { ...order, id: '2', kind: 'limit', trigger: null, limit: true },
      ],
      coins: [{ coin: 'BTC', size: n('0.01'), worth: n('450') }],
    };
    const past = { state: 'here', trades: 1612, tradesFrom: at, fundingFrom: null, older: false, left: 3 } as const;
    const copy: AccountCopyMade = { ...source, elsewhere: null, reading: '1-1', copiedAt: at, positions: 2, orders: 2, coins: 1, past };
    const reading = { id: '1-1', book: null, state: 'done', ahead: 0, failure: null, byKey: false, others: [], found } as const;
    const answer: UserVenueAccountCopy = { reading, stands: '3', traded: false, copy, refused: null };
    const books: readonly BorrowedBook[] = [{ id: 'b', worth: n('281000'), trades: 5, markets: ['BTC-PERP'], noStop: 2 }];
    const fill = { id: '1:sell', symbol: 'BTC-PERP', side: 'sell', size: n('0.5'), price: n('45100'), filledAt: at } as const;
    const before: AccountBefore = {
      state: 'here',
      lent: false,
      tradesFrom: at,
      closed: [{ symbol: 'BTC-PERP', side: 'long', result: n('-11.75'), filledAt: at }],
      fills: [
        { ...fill, fee: n('0.02'), realisedPnl: n('17.5') },
        { ...fill, id: '2:buy', side: 'buy', fee: null, realisedPnl: null },
      ],
    };
    for (const value of [answer, books, before])
      expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire({ venueId: 'v', value }))))).toEqual({ venueId: 'v', value });
    // everywhere else these names keep their meaning
    const other = { at: '2026-12-24', trigger: { price: n('44100'), role: 'stop_loss' }, entry: { price: n('44800') } };
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(other))))).toEqual(other);
  });

  // Catches: replay amounts arriving as plain strings across the venue wire, breaking exact bigint receipt math.
  it('carries replay scenarios, decisions and twin-future receipts with every Amount intact', () => {
    const n = parseAmount;
    const scenario: ReplayScenarioPublic = {
      id: 'btc-selloff-dec24',
      title: 'BTC selloff',
      subtitle: '24 Dec 2026',
      source: 'recorded',
      address: null,
      startMs: 1798136100000,
      endMs: 1798136700000,
      primaryMarket: 'BTC-PERP',
      markets: [
        {
          symbol: 'BTC-PERP',
          coin: 'BTC',
          szDecimals: 5,
          maxLeverage: 40,
          onlyIsolated: false,
          tickSize: n('0.1'),
          lotSize: n('0.00001'),
          markPrice: n('49199'),
          bid: n('49199'),
          ask: n('49199.1'),
          platformFeeBps: n('0.5'),
        },
      ],
      leadCandles: [
        {
          symbol: 'BTC-PERP',
          candles: [
            {
              openMs: 1798136040000,
              openPrice: n('49200'),
              highPrice: n('49210'),
              lowPrice: n('49190'),
              closePrice: n('49199'),
              baseVolume: n('12.5'),
            },
          ],
        },
      ],
      startEquity: n('2600'),
      startCash: n('2673.8'),
      free: n('386.045'),
      marginUsed: n('2213.955'),
      openProfit: n('-73.8'),
      positions: [
        {
          symbol: 'BTC-PERP',
          side: 'long',
          size: n('1.8'),
          entryPrice: n('49240'),
          markPrice: n('49199'),
          value: n('88558.2'),
          margin: n('2213.955'),
          leverage: 40,
          marginMode: 'cross',
          unrealisedPnl: n('-73.8'),
          liquidationPrice: n('48370.4'),
        },
      ],
      orders: [],
      makerFeeBps: n('1.5'),
      takerFeeBps: n('4.5'),
      gaps: ['Historical order book depth is not published.'],
    };
    const decision: ReplayDecision = {
      kind: 'protect',
      symbol: 'BTC-PERP',
      stopAction: 'set',
      stopPrice: n('49050'),
      targetAction: 'keep',
      targetPrice: null,
    };
    const run: ReplayRunResult = {
      scenarioId: scenario.id,
      startMs: scenario.startMs,
      endMs: scenario.endMs,
      startEquity: n('2600'),
      revealedCandles: scenario.leadCandles,
      stepMarks: [{ atMs: scenario.startMs, marks: [{ symbol: 'BTC-PERP', markPrice: n('49199') }] }],
      baseline: {
        label: 'Do nothing',
        refused: null,
        startEquity: n('2600'),
        endEquity: n('1950.2'),
        change: n('-649.8'),
        breakdown: { pricePnl: n('-649.8'), liquidationPnl: n('0'), feesTotal: n('0'), fundingTotal: n('0') },
        endPositions: scenario.positions,
        events: [],
        frames: [
          {
            atMs: scenario.startMs,
            equity: n('2600'),
            openProfit: n('-73.8'),
            cash: n('2673.8'),
            positions: scenario.positions,
            events: [
              {
                atMs: scenario.startMs,
                symbol: 'BTC-PERP',
                what: 'decision',
                side: null,
                size: null,
                price: null,
                fee: null,
                realisedPnl: null,
                words: 'Did nothing',
              },
            ],
          },
        ],
      },
      changed: {
        label: 'Stop at 49,050',
        refused: null,
        startEquity: n('2600'),
        endEquity: n('2292.07'),
        change: n('-307.93'),
        breakdown: { pricePnl: n('-268.2'), liquidationPnl: n('0'), feesTotal: n('-39.73'), fundingTotal: n('0') },
        endPositions: [],
        events: [],
        frames: [],
      },
      difference: n('341.87'),
      differenceCents: n('341.87'),
      receipt: [{ key: 'price', label: 'Price & exit', detail: 'Stop exited early', amount: n('341.87'), cents: n('341.87') }],
      priceByMarket: [{ symbol: 'BTC-PERP', pricePnlA: n('-649.8'), pricePnlB: n('-268.2') }],
      traderChangeBeforeFunding: n('-712.45'),
      identical: false,
      actualEvents: [],
      gaps: scenario.gaps,
    };
    for (const value of [scenario, decision, run])
      expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire({ venueId: 'v', value }))))).toEqual({ venueId: 'v', value });
  });

  it('refuses a JSON number in a money field', () => {
    expect(() => decodeVenueWire({ amount: 0.1 })).toThrow(VenueWireError);
    expect(() => decodeVenueWire({ intent: { price: 60000 } })).toThrow(/decimal string/);
    expect(() => decodeVenueWire({ amount: '1e5' })).toThrow(VenueWireError);
  });

  it('refuses anything but a decimal string (or null where the type allows it) in an Amount field', () => {
    for (const bad of [{}, [], true, null, ['1']]) {
      expect(() => decodeVenueWire({ intent: { amount: bad } })).toThrow(/amount must be a decimal string/);
    }
    expect(() => decodeVenueWire({ price: { value: '1' } })).toThrow(VenueWireError);
    expect(() => decodeVenueWire({ balances: [{ free: false }] })).toThrow(/free must be a decimal string/);
    expect(decodeVenueWire({ averagePrice: null, realisedPnl: null })).toEqual({ averagePrice: null, realisedPnl: null });
    expect(decodeVenueWire({ amount: '0.05', sentAmount: '0.1' })).toEqual({ amount: parseAmount('0.05'), sentAmount: parseAmount('0.1') });
    expect(decodeVenueWire({ maxOrderQty: '5', maxOrderNotional: null })).toEqual({
      maxOrderQty: parseAmount('5'),
      maxOrderNotional: null,
    });
    expect(() => decodeVenueWire({ maxOrderQty: 5 })).toThrow(/decimal string/);

    expect(() => decodeVenueWire({ maxOrderNotional: { value: '1' } })).toThrow(VenueWireError);
    expect(decodeVenueWire({ builderFee: { builder: '0xb', feeBps: '1' }, fee: { known: true, value: '0.5' } })).toEqual({
      builderFee: { builder: '0xb', feeBps: parseAmount('1') },
      fee: { known: true, value: parseAmount('0.5') },
    });
  });

  it('refuses a non-decimal price in a known market mark (#9973)', () => {
    expect(() =>
      decodeVenueWire<Pick<UserVenueMarket, 'mark'>>({
        mark: { known: true, value: 'unavailable' },
      }),
    ).toThrow(VenueWireError);
    expect(() => decodeVenueWire({ fee: { known: true, value: 'n/a' } })).toThrow(VenueWireError);
    expect(decodeVenueWire({ selfTrade: { known: true, value: 'cancel_new' } })).toEqual({
      selfTrade: { known: true, value: 'cancel_new' },
    });
  });

  // Catches: a trade passed on to its owner with another amount, time or word than the exchange said, or a value that changes after its text was kept.
  it('passes on what an exchange said under a value in the very words it came in, and writes anything else itself', () => {
    const answer = {
      venueId: 'practice',
      value: [{ fillId: 'f "1"', price: parseAmount('63521.5'), realisedPnl: null, filledAt: new Date(5), typedData: { price: '01.0' } }],
      asOf: new Date(7),
      reportedAt: null,
    };
    const text = JSON.stringify(encodeVenueWire(answer));
    const read = readVenueAnswer<typeof answer>(text);
    expect(read).toEqual(answer);
    expect(isLastingWire(read.value)).toBe(true);
    expect(() => read.value.pop()).toThrow(TypeError);
    for (const said of [read, answer, { ...read, test: true, more: undefined, asOf: new Date(9) }, { ...read, value: null }, null, 'x'])
      expect(venueWireText(said)).toBe(JSON.stringify(encodeVenueWire(said)));
    // Which account was read stands before the value, and the value keeps its words all the same.
    const about = readVenueAnswer<typeof answer>(text.replace('"value"', '"account":"12","value"'));
    expect([about, isLastingWire(about.value)]).toEqual([{ ...answer, account: '12' }, true]);
    expect(venueWireText(about)).toBe(JSON.stringify(encodeVenueWire(about)));
    // An answer laid out another way is read all the same, and nothing of its text is kept.
    for (const other of [text.replace(',"asOf"', ',"more":true,"asOf"'), text.replace('"venueId"', '"figures":[],"venueId"')])
      expect(isLastingWire(readVenueAnswer<typeof answer>(other).value)).toBe(false);
    expect(() => readVenueAnswer(text.replace('"63521.5"', '63521.5'))).toThrow(VenueWireError);
  });

  // Catches: a list put together from its rows that reads otherwise than one written whole, or keeps the text of a row that left.
  it('writes a lasting value row by row to the same text as in one piece, also when only some rows are new', () => {
    const row = (symbol: string, price: string, more: object = {}) => ({ symbol, price: parseAmount(price), at: new Date(9), ...more });
    const [one, two] = [row('A', '1.5', { gone: undefined, tiers: [{ rate: parseAmount('0.1') }] }), row('B', '2')];
    const values: object[] = [
      [one, two],
      [two, row('A', '1.6'), one],
      [],
      [null, undefined, 'x', 3, new Date(5), [one]],
      { 'A"1': one, B: two },
      { venue: { id: 'v' }, markets: [one, two], limits: { cap: null }, test: true, more: undefined, at: new Date(7), typedData: { a: 1 } },
      JSON.parse('{"__proto__":{"a":1},"b":{"c":2}}'),
    ];
    for (const value of values) {
      const plain = JSON.stringify(encodeVenueWire({ value, asOf: new Date(1) }));
      const said = { value: lastingWire(value), asOf: new Date(1) };
      expect([venueWireText(said), venueWireText(said)]).toEqual([plain, plain]);
    }
  });

  // Catches: an answer whose reader changes it for whoever else holds it, or a figure kept from another answer (#19380).
  it('reads and writes the same figures again and again, and changes nothing it was given', () => {
    const said = {
      venueId: 'v',
      value: { price: '1.50', mark: { known: true, value: '2' }, rule: { price: 'any' }, filledAt: '2026-12-27' },
    };
    const before = JSON.stringify(said);
    const read = { price: parseAmount('1.5'), mark: { known: true, value: parseAmount('2') }, rule: { price: 'any' } };
    const answer = { venueId: 'v', value: { ...read, filledAt: new Date('2026-12-27') } };
    for (let i = 0; i < 3; i += 1) {
      const first = decodeVenueWire<typeof answer>(said);
      expect([first, readVenueAnswer(before), readVenueAnswer(before, said)]).toEqual([answer, answer, answer]);
      // A time is a value of its own for each reader.
      first.value.filledAt.setTime(0);
      first.value.mark.known = false;
      expect(() => decodeVenueWire({ price: '1.5x' })).toThrow('price: Malformed amount "1.5x"');
    }
    expect(JSON.stringify(said)).toBe(before);
    expect(JSON.stringify(encodeVenueWire(answer))).toBe(before.replace('1.50', '1.5').replace('2026-12-27', '2026-12-27T00:00:00.000Z'));
    expect(answer.value.price).toBe(parseAmount('1.5'));
  });

  // Catches: a field without a value written all the same, or something passed on as it is that was turned into text on the way.
  it('leaves out what is undefined and passes on what is not its own to read', () => {
    const packed = encodeVenueWire({
      a: undefined,
      b: 1n,
      typedData: { chainId: 5n },
      rule: 7n,
      c: [undefined, 2n],
      d: undefined,
      e: null,
    });
    expect(packed).toStrictEqual({
      b: '0.000000000000000001',
      typedData: { chainId: 5n },
      rule: 7n,
      c: [undefined, '0.000000000000000002'],
      e: null,
    });
    // Text can name a field `__proto__`. It becomes no field of an answer.
    const odd = decodeVenueWire<object>(JSON.parse('{"price":"1","__proto__":{"size":"2"},"free":null}'));
    expect(Object.keys(odd)).toEqual(['price', 'free']);
  });

  // Catches: a market list put together from kept rows that says something else than the rows do, or a kept row told to another list's reader.
  it('writes a list of rows that last once for all its readers, and the same as without them', () => {
    const row = (symbol: string, price: string) => ({
      symbol,
      mark: { known: true, value: parseAmount(price) },
      upcomingMaintenance: undefined,
      rule: { price: 'any' },
      nextFundingAt: new Date(5),
    });
    const [btc, eth, moved] = [lastingWire(row('BTC "x"', '49188')), lastingWire(row('ETH', '1576.6')), lastingWire(row('ETH', '1577'))];
    let written = 0;
    const counted = lastingWire({
      get price() {
        written += 1;
        return parseAmount('1.5');
      },
    });
    const lists: unknown[] = [
      [btc, eth],
      [btc, moved],
      [eth, btc],
      [btc, undefined, null, 5n, 'x', new Date(7), row('SOL', '1'), counted],
    ];
    // oxlint-disable-next-line no-sparse-arrays -- a hole reads as null in JSON, and has to here
    lists.push([btc, , eth], [row('SOL', '1'), btc], []);
    const answers = lists.map((value) => ({ venueId: 'v', value, asOf: new Date(9), more: undefined }));
    const expected = answers.map((answer) => JSON.stringify(encodeVenueWire(answer)));
    written = 0;
    for (let i = 0; i < 3; i += 1) expect(answers.map(venueWireText)).toEqual(expected);
    expect(written).toBe(1);
    expect(() => Object.assign(btc, { symbol: 'other' })).toThrow(TypeError);
  });

  // Catches: a repeated or odd time read as another moment, or one bad time that is taken the second time it comes.
  it('reads the same time again as the same moment, and refuses what is none each time', () => {
    for (const text of ['2026-12-27T04:38:16.082Z', '2026-12-27T04:38:16Z', '2026-12-27', '2026-12-27T04:38:16.082+01:00'])
      for (let i = 0; i < 2; i += 1) expect(decodeVenueWire({ asOf: text })).toEqual({ asOf: new Date(text) });
    for (const text of ['2026-13-27T04:38:16.082Z', 'soon', ''])
      for (let i = 0; i < 2; i += 1)
        expect(() => decodeVenueWire({ asOf: text })).toThrow(new VenueWireError(`asOf "${text}" is not a time`));
  });

  // Catches: a field under a name the wire leaves alone turned into an amount, however deep it stands, or a `__proto__` that comes through.
  it('leaves opaque fields alone at any depth and sets no field from `__proto__`, both ways', () => {
    const said = JSON.parse('{"value":[{"typedData":{"price":1,"asOf":"x"},"book":{"rule":{"amount":[1]},"price":"2"}}]}');
    const read = decodeVenueWire<{ value: object[] }>(said);
    expect(read).toEqual({ value: [{ ...said.value[0], book: { rule: { amount: [1] }, price: parseAmount('2') } }] });
    expect(encodeVenueWire(read)).toEqual(said);
    const odd: object = JSON.parse('{"a":1,"__proto__":{"price":"2"}}');
    expect(JSON.stringify(encodeVenueWire(odd))).toBe('{"a":1}');
    expect(venueWireText({ value: [lastingWire({ b: 1n }), odd] })).toBe('{"value":[{"b":"0.000000000000000001"},{"a":1}]}');
    expect(Reflect.get(Object.prototype, 'price')).toBeUndefined();
  });

  // Catches: USER_VENUE_READS.orderHistory dropping `{ fresh: true }` over HTTP so svc-trade receives cached history when requesting a fresh read.
  // Catches: a question under a name that the wire takes for an amount. Our service would refuse each of them.
  it('carries the question for the trades of a public address, and for more of them', async () => {
    const heard: unknown[] = [];
    const reads = userVenueReads(async (_path, body) => {
      heard.push(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(body)))));
      return null as never;
    });
    const asks = [
      { address: `0x${'ab'.repeat(20)}`, seen: null },
      { address: null, seen: 3 },
    ];
    for (const ask of asks) await reads.visitorTrades('somebody', ask);
    expect(heard).toEqual(asks.map((wanted) => ({ visitor: 'somebody', wanted })));
  });

  it('forwards the optional fresh flag on orderHistory through userVenueReads (project-state#5683)', async () => {
    const calls: { path: string; body: Record<string, unknown> }[] = [];
    const reads = userVenueReads(async (path, body) => {
      calls.push({ path, body });
      return { venueId: 'practice', value: [], asOf: new Date(0) };
    });
    const account = { venueId: 'practice', owner: '0x1111111111111111111111111111111111111111', subAccount: null };
    await reads.orderHistory(account, { fresh: true });
    expect(calls).toEqual([{ path: '/order-history', body: { account, opts: { fresh: true } } }]);
  });
});

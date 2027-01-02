/** What a sentence with a part left out opens. */
import { expect, it, vi } from 'vitest';
import type { Account, Holding, Live, Market, Plug, Position, Preview, Quote, Who } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import type { Money, MoneyPreview, Somebody, Way } from '../../plug/money.ts';
import { createSay, type SayDeps } from '../../live/say/index.ts';
import type { Row } from '../../base/command/index.ts';
import { bringManual, manual } from '../../base/manual.ts';
import { understood } from './asked.tsx';
import { asksMuch, fills } from '../phone/opens.ts';
import { dealNamed, formsOf, lastNamed } from './stage-ask.ts';

const partial = <T>(one: Partial<T>): T => one as T;
const live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const market = (id: string): Market =>
  partial<Market>({ id, base: 'BTC', quote: 'USDC', name: 'Bitcoin', kind: 'perp', group: 'crypto', open: true });
const asset = (id: string, main: string): Asset =>
  partial<Asset>({ id, symbol: 'BTC', name: 'Bitcoin', group: 'crypto', main, markets: [main], own: null });
const nothing = {
  people: live<readonly Somebody[]>([]),
  ways: live([]),
  places: live([]),
  preview: () => partial<MoneyPreview>({ problems: [] }),
} satisfies Partial<Money>;
const TWO = [asset('BTC', 'BTC-PERP'), asset('BTC@other', 'other:BTC-PERP')];
const plug = (positions: readonly Position[]): Plug =>
  partial<Plug>({
    mode: 'test',
    who: live(partial<Who>({ as: 'person' })),
    markets: live(TWO.map((one) => market(one.main))),
    quotes: live({}),
    positions: live(positions),
    holdings: live([]),
    daily: partial<MarketsPart>({
      assets: live(TWO),
      asset: (id) => live(TWO.find((one) => one.id === id || one.main === id) ?? TWO[0]!),
    }),
  });

// Catches: "close half of btc" without any trade asking which of two Bitcoins is meant, where both answers are "you have none" (#17317).
it('asks which one is meant only where there is something to choose between', () => {
  const none = formsOf(plug([]), 'close half of btc');
  expect(none.map((one) => [one.title, one.which])).toEqual([['You have no open trade in Bitcoin', undefined]]);

  const trade = (id: string) =>
    partial<Position>({ market: id, side: 'long', leverage: '2', value: '100', profit: '1', size: '1', guardsRead: 'known' });
  const other = formsOf(plug([trade('other:BTC-PERP')]), 'close half of btc');
  expect(other.map((one) => one.page)).toEqual([
    { k: 'sure', draft: { do: 'close', market: 'other:BTC-PERP', share: '0.5', kind: 'market' } },
    { k: 'sure', draft: { do: 'close', market: 'other:BTC-PERP', share: '1', kind: 'market' } },
  ]);
  expect(formsOf(plug([trade('BTC-PERP'), trade('other:BTC-PERP')]), 'close half of btc').every((one) => one.which)).toBe(true);
});

// Catches: "You have no open trade" from a look at the account that is older than a trade opened in another tab.
it('never denies a trade or a coin while the account is being asked again', () => {
  const old = <T>(value: T): Live<T> => ({ read: () => ({ is: 'old', value, at: 0 }), watch: () => () => undefined });
  const back: Plug = { ...plug([]), positions: old<readonly Position[]>([]), holdings: old<readonly Holding[]>([]) };
  expect(['close btc', 'close half of btc', 'stop btc 40000', 'sell btc'].map((line) => formsOf(back, line)[0]?.title)).toEqual([
    'Checking what is open in Bitcoin',
    'Checking what is open in Bitcoin',
    'Checking what is open in Bitcoin',
    'Checking how much Bitcoin you have',
  ]);
});

// Catches: "send 50 to anna k" offered to Anna, whose name stands in it too, and one of two people picked for whoever types.
it('sends to whom the whole name says, and to nobody when two are called that', () => {
  const people = ['Anna', 'Anna K.', 'Ben', 'ben', '❤️'].map((name, i) =>
    partial<Somebody>({ id: `${i}`, address: `0x${i}`, name, times: 1 }),
  );
  const mine: Plug = { ...plug([]), money: partial<Money>({ ...nothing, people: live(people) }) };
  const to = (line: string) => formsOf(mine, line).map(({ page }) => (page.k === 'send' ? page.to : page.k))[0];
  expect(['send 50 to anna k', 'send 50 to anna', 'send 50 to ben', 'send 50 to carl'].map(to)).toEqual(['0x1', '0x0', 'people', 'people']);
});

// Catches: "send $5 to 0x…" from an empty wallet opening a form without the amount, the address or a reason (seen on the Mac, 25 Dec 2026);
// small letters all through, where the capitals would have told a typing mistake; and the 5 read out of the address itself.
it('keeps the amount and the address of a send that can’t go out yet, and says why', () => {
  const address = '0x52908400098527886E0F7030069857D2E4169EE7',
    why = 'Your wallet holds no USDC that can be sent.',
    stops = partial<MoneyPreview>({ problems: [{ field: 'asset', words: why, weight: 'stops' }] }),
    mine: Plug = {
      ...plug([]),
      money: partial<Money>({ ...nothing, preview: () => stops, people: live([partial<Somebody>({ address: '0xb0b', name: 'Bob' })]) }),
    };
  const first = (line: string) => formsOf(mine, line)[0];
  const full = { title: 'Send $5 to 0x5290…9EE7', note: why, page: { k: 'send', to: address, name: null, amount: '5' } };
  expect(first(`send $5 to ${address}`)).toMatchObject(full);
  expect(first(`Please send 5 dollars to ${address}.`)).toMatchObject(full);
  expect(first(`withdraw $5 to ${address}`)).toMatchObject(full);
  expect(first(`withdraw $5 ${address}`)).toBeUndefined();
  expect(first('withdraw $5 to 0x5290840009')).toBeUndefined();
  expect(first(`withdraw $5 ${address} to ${address}`)).toBeUndefined();
  expect(first(`send ${address} $5`)).toMatchObject(full);
  expect(first(`send to ${address}`)).toMatchObject({ note: 'Say how much.', page: { k: 'send', to: address, name: null } });
  // half an address is nobody's, and the amount stays also where the person still has to be chosen
  const half = first('send $5 to 0x5290840009');
  expect(half).toMatchObject({ page: { k: 'people', amount: '5' } });
  expect(half?.note).toContain('40 more characters');
  expect(first('send $5 to carl')).toMatchObject({ page: { k: 'people', amount: '5' } });
  expect(first('withdraw $5')).toMatchObject({ page: { k: 'shift', from: 'trading', to: 'wallet', amount: '5' } });
});

// Catches: "withdraw 100 to" answered with "Say how much" over a form that holds the 100 (#20378), and "deposit 100" or "send 100" opening one without it.
it('asks how much money moves only while no amount was typed', () => {
  const mine: Plug = { ...plug([]), money: partial<Money>(nothing) };
  const moves = (line: string) =>
    formsOf(mine, line).flatMap((f) =>
      f.page.k === 'shift' ? [[f.page.from, f.page.to, f.page.amount, /how much/i.test(`${f.note} ${f.verb}`)]] : [],
    );
  for (const line of ['withdraw 100 to', 'withdraw 100', 'withdraw $100', 'cash out 100 usdc'])
    expect(moves(line), line).toEqual([['trading', 'wallet', '100', false]]);
  for (const line of ['withdraw', 'withdraw to', 'withdraw 0.5 btc', 'withdraw all'])
    expect(moves(line), line).toEqual([['trading', 'wallet', undefined, true]]);
  // What was understood stands in the answer, before anything is opened.
  expect(formsOf(mine, 'withdraw 1000 to')[0]?.title).toBe('Withdraw $1,000 to your wallet');
  expect(formsOf(mine, 'withdraw to')[0]?.title).toBe('Withdraw to your wallet');
  expect(moves('deposit 100')).toEqual([['wallet', 'trading', '100', false]]);
  expect(moves('deposit')).toEqual([['wallet', 'trading', undefined, true]]);
  expect(moves('send 100')).toEqual([['trading', 'wallet', '100', false]]);
  expect(moves('send')).toEqual([['trading', 'wallet', undefined, true]]);
});

// Catches: "pay @trader_783165a38938 0.5" offering to move $783,165, and "send max99" opening a form with $99 for them: digits that say who (#21209).
it('never takes the digits in a name for an amount', () => {
  const people = ['max99', 'Agent 47', 'Ben'].map((name, i) => partial<Somebody>({ id: `${i}`, address: `0x${i}`, name, times: 1 })),
    waits: Plug = { ...plug([]), money: partial<Money>({ ...nothing, people: live(people) }) },
    pays: Plug = { ...waits, pay: partial<NonNullable<Plug['pay']>>({ here: live(true) }) };
  const read = (on: Plug, line: string) => formsOf(on, line).map(({ page }) => [page.k, 'amount' in page ? page.amount : undefined]);
  // Before it is known whether somebody can be paid by name. An @ is a person, so no place of their own is offered beside it.
  for (const [line, amount] of [
    ['pay @trader_783165a38938 0.5 every day', undefined],
    ['pay @trader_783165a38938 $0.50 every day', '0.5'],
    ['pay @trader_783165a38938 0.5', '0.5'],
    ['send 20 to @trader_783165a38938', '20'],
    ['send to @trader_783165a38938', undefined],
    ['pay @47 5', '5'],
    ['pay @783_ana, 5', '5'],
    ['transfer @j-20 1,000', '1000'],
    ['pay @a1.000 5', '5'],
    // Other money than dollars is no sum of dollars.
    ['send €20 to @ana9', undefined],
  ] as const)
    expect(read(waits, line), line).toEqual([['people', amount]]);
  for (const [line, amount] of [
    ['send trader_783165a38938 20', '20'],
    ['send money to trader783', undefined],
    ['send 783_ana 5', '5'],
    // Sums that are written against their unit stay sums.
    ['send usd100 to ana', '100'],
    ['send 100usdc to ana', '100'],
    ['send 5k to ana', '5000'],
  ] as const)
    expect(read(waits, line), line).toEqual([
      ['people', amount],
      ['shift', amount],
    ]);
  // Somebody saved under a name with a number in it, also once people can be paid by name.
  for (const on of [waits, pays])
    for (const [line, to, amount] of [
      ['send max99', '0x0', undefined],
      ['send max99 5', '0x0', '5'],
      ['Send Agent 47', '0x1', undefined],
      ['send agent 47 20', '0x1', '20'],
      ['send 20 to agent 47', '0x1', '20'],
      ['send ben 47', '0x2', '47'],
    ] as const)
      expect(
        formsOf(on, line).map(({ page }) => page.k === 'send' && [page.to, page.amount]),
        line,
      ).toEqual([[to, amount]]);
  // A whole sentence is read as before, and a name alone is no sum there either.
  expect(formsOf(pays, 'pay @trader_783165a38938 0.5 every day')[0]?.page).toMatchObject({
    k: 'pay',
    names: ['trader_783165a38938'],
    amount: '0.5',
    every: 'day',
  });
  expect(read(pays, 'pay @trader_783165a38938')).toEqual([['people', undefined]]);
});

// Catches: "Send money to somebody" over a form that holds an amount already, so that a wrong one is seen only after Enter (#21209).
it('says the amount on the line that opens a form for sending', () => {
  const eth = partial<Asset>({
      id: 'ETH',
      symbol: 'ETH',
      name: 'Ethereum',
      group: 'crypto',
      main: 'ETH-PERP',
      markets: ['ETH-PERP'],
      own: null,
    }),
    mine: Plug = {
      ...plug([]),
      markets: live([{ ...market('ETH-PERP'), base: 'ETH', name: 'Ethereum' }]),
      holdings: live([partial<Holding>({ asset: 'ETH', where: 'wallet', amount: '2', value: '3000' })]),
      daily: partial<MarketsPart>({ assets: live([eth]), asset: () => live(eth) }),
      money: partial<Money>({
        ...nothing,
        people: live([partial<Somebody>({ id: '0', address: '0xb0b', name: 'Bob', times: 1 })]),
        ways: live([partial<Way>({ to: 'somebody', asset: 'USDC' }), partial<Way>({ to: 'somebody', asset: 'ETH' })]),
      }),
    };
  const title = (line: string) => formsOf(mine, line)[0]?.title;
  expect(title('pay @trader_783165a38938 0.5')).toBe('Send $0.50 to somebody');
  expect(title('send 1000 to carl')).toBe('Send $1,000 to somebody');
  expect(title('send to carl')).toBe('Send money to somebody');
  expect(title('send 0.5 to bob')).toBe('Send $0.50 to Bob');
  expect(title('send 0.5 eth to bob')).toBe('Send 0.5 ETH to Bob');
  expect(title('send eth to bob')).toBe('Send ETH to Bob');
});

// Catches: an unfinished instruction losing the place the person named when picking a recipient.
it('leaves a named source to the command and still offers a plain recipient picker', () => {
  const mine: Plug = { ...plug([]), money: partial<Money>(nothing) };
  for (const words of [
    'send 5 from trading',
    'please send from my wallet to Jo',
    'withdraw 5 from trading or wallet',
    'pay 5 from spending to Jo',
  ])
    expect(formsOf(mine, words), words).toEqual([]);
  expect(formsOf(mine, 'send 5')[0]?.page).toEqual({ k: 'people', amount: '5' });
});

// Catches: "sell half of my btc" selling half of what lay there at the last visit, while what lies there now isn't read yet (#17397);
// both lists have the same type, so nothing else tells them apart.
it('works out no sale from what was there at the last visit', () => {
  const last = partial<Holding>({ asset: 'BTC', where: 'wallet', amount: '2', value: '100' });
  const back: Plug = {
    ...plug([]),
    holdings: { read: () => ({ is: 'loading' }), watch: () => () => undefined },
    seen: { account: live(partial<Account>({})), holdings: live([last]) },
  };
  for (const line of ['sell half of my btc', 'sell all my btc'])
    expect(formsOf(back, line).map((one) => one.title)).toEqual(['Your coins can’t be read right now']);
  // Signed out there is nothing to wait for: the line's own row offers signing in.
  expect(formsOf({ ...back, who: live(partial<Who>({ as: 'visitor' })) }, 'sell all my btc')).toEqual([]);
});

/** One coin, Solana, with the engine's own reader behind it. */
const sol = partial<Market>({
    id: 'SOL-PERP',
    base: 'SOL',
    quote: 'USDC',
    name: 'Solana',
    kind: 'perp',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: 20,
    sizeStep: '0.01',
    priceStep: () => '0.001',
    minValue: '10',
  }),
  solana = partial<Asset>({
    id: 'SOL',
    symbol: 'SOL',
    name: 'Solana',
    group: 'crypto',
    main: 'SOL-PERP',
    markets: ['SOL-PERP'],
    own: null,
    future: 'SOL-PERP',
  }),
  here = (positions: readonly Position[]): Plug => ({
    ...plug(positions),
    markets: live([sol]),
    daily: partial<MarketsPart>({ assets: live([solana]), asset: () => live(solana) }),
    say: createSay({
      markets: live([sol]),
      quotes: live({ 'SOL-PERP': { mark: '60', bid: '60', ask: '60' } }),
      account: live({ equity: '10000', free: '10000' }),
      positions: live(positions),
      orders: live([]),
      holdings: live([]),
      watchlist: live([]),
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    } as SayDeps),
  });

// Catches: three buys from 140 to 137 opening on the phone as one purchase at the price there is now, because no stop was said (#22200).
it('never makes one purchase of several orders over a range of prices', () => {
  const coin = { ...solana, own: 'SOL' },
    mine: Plug = { ...here([]), quotes: live({}), daily: partial<MarketsPart>({ assets: live([coin]), asset: () => live(coin) }) };
  expect(formsOf(mine, 'buy sol $600')[0]?.page).toEqual({ k: 'swap', id: 'SOL', way: 'buy', amount: '600' });
  for (const line of [
    'buy sol $600 in 3 steps from 59 to 57',
    'Buy $600 of SOL in three orders between 57 and 59',
    'buy sol 600 in 3 steps from 59 to 57',
    'buy sol in 3 steps from 59 to 57',
    'long sol $600 in 3 steps from 59 to 57',
    'buy sol $600 in 3 steps 59 to 57',
    'buy sol $600 3 orders 59-57',
    'buy sol $600 between 57 and 59',
    'buy sol $600 from 59 to 57',
    'buy sol $600 in 3 tranches from 59 to 57',
    'buy sol $600 in 3 tranches',
    'long sol $600 and sell half at 70',
    'buy sol $200 at 59, 58 and 57',
    'buy sol $600 spread over 3 orders',
    'buy sol 3 times $200 at 59',
    'buy sol $200 three times',
  ])
    expect(formsOf(mine, line), line).toEqual([]);
  // One price is kept, and a form that leaves one out says so: the phone opens none of those.
  expect(formsOf(mine, 'buy sol $600 when it falls to 57')[0]).toMatchObject({ page: { amount: '600', at: '57' } });
  expect(formsOf(mine, 'buy sol $600 at 57')[0]?.leaves).toBeUndefined();
  for (const line of ['buy sol $300 at 59 and $300 at 57', 'buy sol $600 half at 59 half at 57'])
    expect(formsOf(mine, line)[0]?.leaves, line).toBe('told');
});

// Catches: a fallback form still filling a dollar amount after the command asked for clarification. Forms can open independently of the reader.
it('leaves ambiguous dollar amounts in Search instead of prefilling a form', () => {
  const mine = { ...here([]), money: partial<Money>(nothing) };
  for (const line of [
    'long sol 1.000 $',
    'send $1.000 to Ana',
    'withdraw 1.000',
    'pay 1.234 dollars to Ana',
    'pay Ana 1.234',
    'send 1.000 to Ana',
    'move 1.000 USDC to my wallet',
    // No word beside the number says dollars. The form counted it in them all the same.
    'long sol risk 1.000',
    'long sol 1.000',
    'short sol with 1.000 3x at 61.5',
    'buy sol for 1.000',
    'pay Ana 1.000 for dinner',
    'cash out 1.000',
  ])
    expect(formsOf(mine, line), line).toEqual([]);
  // A price and a number of coins are what they say.
  expect(formsOf(mine, 'long sol 500 at 59.234')[0]?.page).toMatchObject({ amount: '500', at: '59.234' });
  // Above the price the line asks whether to wait or go in now, and no form stands there without that price.
  expect(formsOf(mine, 'long sol 500 at 61.234')).toEqual([]);
  const worth = { ...mine, preview: () => partial<Preview>({ value: '60' }) };
  expect(formsOf(worth, 'long 1.00 sol')[0]?.page).toMatchObject({ k: 'trade', amount: '60' });
  // A thousand of them they could pay for as well, so it is asked.
  expect(formsOf(worth, 'long 1.000 sol')).toEqual([]);
  expect(formsOf({ ...plug([]), money: mine.money }, 'send $1.000 to Ana')).toEqual([]);
  for (const [size, amount] of [
    ['1', '1'],
    ['1000', '1000'],
    ['1.000,50', '1000.5'],
    ['1,000', '1000'],
    ['1.234.567', '1234567'],
    ['1.2340', '1.234'],
  ])
    expect(formsOf(mine, `send $${size} to Ana`)[0]?.page, size).toMatchObject({ amount });
});

// Catches: "short btc" opening the form on the market of the coin, where nobody can sell what he doesn't own.
it('opens a typed long or short on the futures market, and says so where there is none', () => {
  const coin = (more: Partial<Asset>): Plug => {
    const one = partial<Asset>({ ...asset('BTC', 'BTC-USDC'), markets: ['BTC-USDC', 'BTC-PERP'], own: 'BTC-USDC', ...more });
    return { ...plug([]), daily: partial<MarketsPart>({ assets: live([one]), asset: () => live(one) }) };
  };
  for (const side of ['long', 'short'] as const) {
    expect(formsOf(coin({ future: 'BTC-PERP' }), `${side} btc`)[0]?.page).toEqual({ k: 'trade', id: 'BTC', market: 'BTC-PERP', side });
    const none = formsOf(coin({ future: null }), `${side} btc`)[0];
    expect([none?.title, none?.page]).toEqual([`Nobody can go ${side} on Bitcoin here`, { k: 'coin', id: 'BTC' }]);
  }
});

// Catches: "long sol 1500 3x at 55" opening a trade of 5× that goes out at once (#17475). The engine's own reader stands behind it.
it('keeps the leverage, the price and the stop that were typed, or says that it can’t read them', () => {
  const opens = (line: string) => {
    const { page, title, note } = formsOf(here([]), line)[0]!;
    const { k, id, market: where, side, ...typed } = page as Record<string, unknown>;
    expect([k, id, where, side]).toEqual(['trade', 'SOL', 'SOL-PERP', 'long']);
    return { typed, title, note };
  };
  const all = { amount: '1500', lever: 3, at: '55' };
  for (const line of ['long sol 1500 3x at 55', 'long sol $1500 3x at 55', 'long sol 3x 1500 at 55', 'long sol at 55 3x 1500'])
    expect([line, opens(line).typed]).toEqual([line, all]);
  expect(opens('long sol 1500 3x at 55').title).toBe('Long Solana, $1,500, 3×, at 55');
  expect(opens('long sol 1500 3x at 55 stop 50 target 70').typed).toEqual({ ...all, stop: '50', target: '70' });
  // A multiple or a price is never what the trade is worth.
  expect(opens('long sol 3x').typed).toEqual({ lever: 3 });
  expect(opens('long sol at 55').typed).toEqual({ at: '55' });
  expect(opens('long sol 1500').typed).toEqual({ amount: '1500' });
  expect(opens('long sol').typed).toEqual({});
  expect(opens('long sol 1500 3x at 55 at 52').note).toBe('I can’t read all of that. Check every field before you go on.');
});

// Catches: "close half sol at 65 reduce only" opening a review of all of it at market, one press from going out.
it('ends a trade at market only for a sentence that says no more than that', () => {
  const trade = (side: 'long' | 'short') =>
      partial<Position>({
        market: 'SOL-PERP',
        side,
        leverage: '5',
        value: '120',
        profit: '1',
        size: '2',
        mark: '60',
        guards: [],
        guardsRead: 'known',
      }),
    does = (line: string, side: 'long' | 'short' = 'long') =>
      formsOf(here([trade(side)]), line).map(({ page }) =>
        page.k === 'sure' ? { ...page.draft, do: undefined, market: undefined } : page.k,
      );
  const half = { share: '0.5', kind: 'limit', price: '65' };
  for (const line of ['close half sol at 65 reduce only', 'close half of my sol at 65 reduce-only', 'sell half sol at 65 reduce only'])
    expect([line, does(line)]).toEqual([line, [half]]);
  expect(formsOf(here([trade('long')]), 'close half sol at 65 reduce only')[0]!.title).toBe('Close half of SOL, at 65.000');
  // What nobody reads opens the coin, and never an order that leaves the rest of the sentence out.
  for (const line of [
    'close sol tomorrow',
    'close sol if btc falls',
    'close half sol at 65 gtc',
    'close ½ sol',
    'close my sol short',
    'sell sol when it hits 65',
  ])
    expect([line, does(line)]).toEqual([line, ['coin']]);
  expect(does('close my trades at 65')).toEqual(['trades']);
  // Said plainly it is still one Enter away, and half stands before all.
  const [all, part] = [
    { share: '1', kind: 'market' },
    { share: '0.5', kind: 'market' },
  ];
  expect(does('close my sol')).toEqual([all, part]);
  expect(does('close sol reduce only')).toEqual([all, part]);
  expect(does('close my sol short', 'short')).toEqual([all, part]);
  expect(does('exit half of my solana position')).toEqual([part, all]);
  expect(does('sell half my sol long')).toEqual([part]);
});

// Catches: "buy 500 of sol at 55" opening a purchase at the price of now, and "buy sol at 55" one of 55 dollars.
it('takes the price a coin has to come to out of the sentence, and never for how much', () => {
  const owned = partial<Asset>({ ...solana, markets: ['SOL-PERP', 'SOL-USDC'], own: 'SOL-USDC' }),
    lies = partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3.5', value: '210' }),
    mine: Plug = {
      ...here([]),
      quotes: live({ 'SOL-USDC': partial<Quote>({ mark: '60' }) }),
      holdings: live([lies]),
      daily: partial<MarketsPart>({ assets: live([owned]), asset: () => live(owned) }),
    },
    opens = (line: string) => {
      const { page, title, note } = formsOf(mine, line)[0]!;
      const { k, id, ...typed } = page as Record<string, unknown>;
      expect([k, id]).toEqual(['swap', 'SOL']);
      return { typed, title, note };
    };
  for (const line of [
    'buy 500 of sol at 55',
    'buy $500 sol @ 55',
    'buy sol at 55 500',
    'buy 500 of sol when it falls to 55',
    'buy 500 of sol under $55',
  ])
    expect([line, opens(line).typed]).toEqual([line, { way: 'buy', amount: '500', at: '55' }]);
  expect(opens('buy 500 of sol at 55').title).toBe('Buy Solana, $500, at 55');
  // Catches: "$0.001" standing there as "$0".
  expect(opens('buy $0.001 sol').title).toBe('Buy Solana, $0.001');
  expect(opens('buy $99.75 sol').title).toBe('Buy Solana, $99.75');
  // Catches: 1.001k and tiny prices changed by float parsing before a valid decimal draft reaches the form.
  const exact = opens('buy $1.001k sol at 0.000000001');
  expect(exact.typed).toEqual({ way: 'buy', amount: '1001', at: '0.000000001' });
  expect(exact.title).toBe('Buy Solana, $1,001, at 0.000000001');
  // Catches: a price above the mark mistaken for an equal price, pre-filling an order that could buy immediately.
  expect(opens('buy 500 of sol when it hits 60.000000000000000001').typed).toEqual({ way: 'buy', amount: '500' });
  // A bad limit must not become a purchase at the price of now. An omitted limit still can.
  expect(formsOf(mine, 'buy $500 sol at 0.0000000000000000001')).toEqual([]);
  expect(opens('buy $500 sol').typed).toEqual({ way: 'buy', amount: '500' });
  expect(opens('buy 2 sol at 55').typed).toEqual({ way: 'buy', amount: '2 sol', at: '55' });
  expect(opens('buy sol at 55').typed).toEqual({ way: 'buy', at: '55' });
  expect(opens('buy sol 500').typed).toEqual({ way: 'buy', amount: '500' });
  expect(opens('sell 2 sol at 70').typed).toEqual({ way: 'sell', amount: '2', at: '70' });
  // Never at once for less than the target that was said.
  expect(opens('sell 2 sol take profit at 80').typed).toEqual({ way: 'sell', amount: '2', at: '80' });
  expect(opens('sell $100 of my sol above 70').typed).toEqual({ way: 'sell', amount: '$100', at: '70' });
  expect(opens('sell half of my sol at 70').typed).toEqual({ way: 'sell', amount: '1.75', at: '70' });
  expect(opens('sell all my sol at 70').typed).toEqual({ way: 'sell', amount: '3.5', at: '70' });
  // At once, or never, isn't what these ask for: the form opens without a price and says why.
  for (const line of ['buy 500 of sol when it hits 65', 'sell 2 sol if it drops to 50']) {
    expect([line, opens(line).typed['at']]).toEqual([line, undefined]);
    expect(opens(line).note).toMatch(/^A coin can only wait for a (lower|higher) price than now\.$/);
  }
  expect(opens('buy 500 of sol at 55 stop 50').note).toBe(
    'Stop loss and take profit can be set once you own the coin. They’re left out here.',
  );
});

// Catches: "sell 1000 XRP over 30 minutes TWAP" offered as a sale at a price of 30, and "TWAP 30m" opening a form that sends all of it at once.
it('says plainly that no order is spread over time or sent later', () => {
  const owned = partial<Asset>({ ...solana, markets: ['SOL-PERP', 'SOL-USDC'], own: 'SOL-USDC' }),
    mine: Plug = {
      ...here([]),
      quotes: live({ 'SOL-USDC': partial<Quote>({ mark: '60' }) }),
      holdings: live([partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3.5', value: '210' })]),
      daily: partial<MarketsPart>({ assets: live([owned]), asset: () => live(owned) }),
    };
  for (const [line, left] of [
    ['sell 2 SOL over 30 minutes TWAP', 'over 30 minutes twap'],
    ['sell 2 sol twap 30m', 'twap 30m'],
    ['buy $500 sol over the next 2 hours', 'over the next 2 hours'],
    ['long sol 1500 in 5 minutes', 'in 5 minutes'],
    ['stop sol in 30 minutes', 'in 30 minutes'],
    ['buy $20 sol every week', 'every week'],
  ])
    expect([line, formsOf(mine, line!).map(({ title, note, page }) => [title, note, page])]).toEqual([
      line,
      [['An order goes in at once here', `It can’t be spread over time or wait for one. Leave out “${left}”.`, { k: 'coin', id: 'SOL' }]],
    ]);
  // With trades open and no coin named, no close at the price of now is offered either.
  const open = partial<Position>({
    market: 'SOL-PERP',
    side: 'long',
    leverage: '5',
    value: '120',
    profit: '1',
    size: '2',
    guardsRead: 'known',
  });
  for (const line of ['get me out of everything in 5 minutes', 'get out of all longs tomorrow', 'close everything over the next hour'])
    expect([line, formsOf(here([open]), line).map(({ title, page }) => [title, page])]).toEqual([
      line,
      [['An order goes in at once here', { k: 'trades' }]],
    ]);
  // Without a time the same words are still a price.
  expect(formsOf(mine, 'sell 2 sol over 70')[0]!.page).toEqual({ k: 'swap', id: 'SOL', way: 'sell', amount: '2', at: '70' });
});

// Catches: "long doge risk 200 stop 0.047 target 2r" turned into a form that asked "Say how much" while its market was still being read (#17636).
it('keeps a whole line standing while only the market is being read', () => {
  const line = (...problems: object[]): Row => partial<Row>({ id: 'line', off: 'No.', thing: { is: 'line', said: { problems } } as never });
  const reading = { field: 'target', words: 'Reading the market.', weight: 'stops', reading: true };
  expect(understood([line(reading)])).toBe(true);
  expect(understood([line(reading, { field: 'size', words: 'Say how much.', weight: 'stops' })])).toBe(false);
  expect(understood([line({ field: 'size', words: 'Say how much.', weight: 'stops' })])).toBe(false);
});

// Catches: "auto top up sol" read as money for the account or as a trade, or "stop topping sol up" read as a stop at the exchange.
it('opens the margin of a trade by hand, also when somebody asks for it to top itself up', () => {
  const mine = here([
      partial<Position>({ market: 'SOL-PERP', side: 'long', marginMode: 'isolated', size: '10', value: '600', profit: '5' }),
    ]),
    to = (line: string, plug = mine) => formsOf(plug, line).map((one) => one.page);
  const margin = { k: 'margin', id: 'SOL', market: 'SOL-PERP' };
  for (const line of [
    'sol margin',
    'auto top up sol',
    'automatically top up my sol',
    'top up sol by itself',
    'let sol top itself up',
    'auto margin on sol',
    'stop topping sol up',
    'turn off auto top up sol',
  ])
    expect([line, to(line)]).toEqual([line, [margin]]);
  // Without a trade there is no margin, and money for the account is something else.
  expect(to('auto top up sol', here([]))).not.toContainEqual(margin);
  expect(to('top up')[0]).toEqual({ k: 'add' });
});

// Catches: the command offering a new stop by saying a half-filled one never existed (#17906).
it('says what a stop covers when the price alone was left out', () => {
  const note = (more: Partial<Position>) =>
    formsOf(
      here([partial<Position>({ market: 'SOL-PERP', size: '10', side: 'long', stop: null, guardsRead: 'known', ...more })]),
      'stop',
    )[0]?.note;
  const stop = { orderId: 's', trigger: '55', open: null, result: null };
  expect(note({ fired: { trigger: '55', done: '4', left: '6' } })).toContain('still filling');
  expect(note({ stop: { ...stop, covers: '0.4' } })).toContain('55 for 40%');
  expect(note({ stop: { ...stop, covers: '0' } })).toContain('would be liquidated before');
  expect(note({ stop, guardsRead: 'old' })).toContain('can’t be read');
});

// Catches: "Move the target of BTC" beside a take profit, and "target on sol" answered with "Enter a take profit price." instead of what stands there (#23145).
it('calls an exit stop loss or take profit, and finds it by every word for it', () => {
  const exit = { orderId: 'e', open: null, result: null, covers: '1' },
    sol = partial<Position>({
      market: 'SOL-PERP',
      side: 'long',
      size: '10',
      entry: '60',
      mark: '60',
      guardsRead: 'known',
      stop: null,
      target: null,
    }),
    both = { ...sol, stop: { ...exit, trigger: '55' }, target: { ...exit, trigger: '70' } },
    first = (p: Position, line: string) => formsOf(here([p]), line)[0];
  for (const line of ['take profit', 'target', 'tp', 'target sol'])
    expect(first(both, line)?.title, line).toBe('Move the take profit of SOL');
  for (const line of ['stop loss', 'stop', 'sl']) expect(first(both, line)?.title, line).toBe('Move the stop loss of SOL');
  expect(first(sol, 'target')?.title).toBe('Set the take profit of SOL');
  expect(first({ ...both, guardsRead: 'old' }, 'stop')?.title).toBe('Check the stop loss of SOL');
  expect(first(sol, 'target on sol')?.note).toBe('It has none yet.');
  expect(formsOf(here([]), 'target on sol')[0]?.note).toBe('So there is nothing a take profit could end.');
});

// Catches: "stop on 20 sol at 55" opening a stop at 20, a sentence about a stop that opens the form to sell, and "short 5 sol stop 20" that only
// hears "I can’t read all of that". The engine's own reader stands behind it, so a word it asks with never reads as a sale here.
it('takes the price of a stop, a target or an alert, and never the size', () => {
  const sol2 = partial<Position>({
      market: 'SOL-PERP',
      side: 'long',
      leverage: '2',
      value: '1200',
      profit: '1',
      size: '20',
      guardsRead: 'known',
    }),
    mine = here([{ ...sol2, entry: '60', mark: '60', margin: '600', marginMode: 'cross', stop: null, target: null }]);
  const all = 'A stop here covers all of your SOL long, not a part of it.',
    asks = 'Close now, or set the stop of your SOL long? Say one of them.';
  for (const [line, what, at, note] of [
    ['stop on 5 sol at 55', 'stop', '55', all],
    ['stop on half of sol at 55', 'stop', '55', all],
    ['stop on 50% of sol at 55', 'stop', '55', all],
    ['take profit on 5 sol at 70', 'target', '70', all.replace('stop', 'target')],
    ['stop on half of sol', 'stop', undefined, all],
    ['stop on sol', 'stop', undefined, 'It has none: all of it can go.'],
    // Here there is no stop that follows the price, and a plain one never takes its place without a word.
    ['trailing stop on half of sol at 55', 'stop', '55', 'I don’t know “trailing”.'],
    ['set a trailing stop on sol at 2%', 'stop', undefined, 'I don’t know “trailing”.'],
    ['sell half sol stop 55', 'stop', '55', asks],
    ['sell sol at 55 stop', 'stop', '55', asks],
    ['stop on sol at 70', 'stop', '70', 'A long’s stop goes below the price, 60.'],
  ] as const)
    expect([line, formsOf(mine, line).map((one) => [one.page, one.note])]).toEqual([
      line,
      [[{ k: 'exit', id: 'SOL', market: 'SOL-PERP', what, ...(at ? { at } : {}) }, note]],
    ]);
  // Catches: a trigger rounded to a different integer by the separate alert and exit reader.
  expect(formsOf(mine, 'alert sol at 9007199254740993')[0]?.page).toMatchObject({ k: 'alert', at: '9007199254740993' });
  for (const line of ['alert on 5 sol at 70', 'alert half of sol at 70', 'alert me at 70 on 50% of sol'])
    expect([line, formsOf(mine, line)[0]?.page]).toMatchObject([line, { k: 'alert', at: '70' }]);
  const [short] = formsOf({ ...here([]), preview: () => partial<Preview>({ value: '300' }) }, 'short 5 sol stop 20');
  expect([short?.title, short?.note]).toEqual(['Short Solana, $300', 'A short’s stop goes above the price, 60.']);
});

// Catches: negated commands ("don't auto top up sol", "do not close sol", "never buy sol 500") opening a form to perform
// the negated action, and "cancel buy"/"cancel stop" getting inverted by TURNED into a bogus trade deed.
it('refuses negated commands, and never flips cancel words into trade deeds', () => {
  const owned = partial<Asset>({ ...solana, markets: ['SOL-PERP', 'SOL-USDC'], own: 'SOL-USDC' }),
    pos = partial<Position>({ market: 'SOL-PERP', side: 'long', marginMode: 'isolated', size: '10', value: '600', profit: '5' }),
    mine: Plug = {
      ...here([pos]),
      quotes: live({ 'SOL-USDC': partial<Quote>({ mark: '60' }) }),
      holdings: live([partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3.5', value: '210' })]),
      daily: partial<MarketsPart>({ assets: live([owned]), asset: () => live(owned) }),
    };

  for (const line of [
    "don't auto top up sol",
    'do not auto top up sol',
    'never auto top up sol',
    "please don't auto top up sol",
    "i don't want to auto top up sol",
    "don't let sol top itself up",
    "don't auto margin on sol",
    "don't buy sol 500",
    'do not close sol',
    'never sell sol',
    'not long sol',
  ])
    expect([line, formsOf(mine, line)]).toEqual([line, []]);

  // Catches: a malformed number mistaken for an omitted field that the form fills with its own suggestion.
  for (const bad of ['0.0000000000000000001', '1.2.3', '1e-9'])
    for (const line of [
      `buy $${bad} sol`,
      `sell 1 sol at ${bad}`,
      `long sol 500 stop ${bad}`,
      `stop sol at ${bad}`,
      `alert sol at ${bad}`,
      `auto top up sol at 40 add 25 max ${bad}`,
      `withdraw $${bad}`,
    ])
      expect([line, formsOf(mine, line)]).toEqual([line, []]);

  // A coin literally named NOT still parses normally.
  const notMarket = partial<Market>({
      id: 'NOT-USDC',
      base: 'NOT',
      quote: 'USDC',
      name: 'Notcoin',
      kind: 'spot',
      group: 'crypto',
      open: true,
    }),
    notAsset = partial<Asset>({
      id: 'NOT',
      symbol: 'NOT',
      name: 'Notcoin',
      group: 'crypto',
      main: 'NOT-USDC',
      markets: ['NOT-USDC'],
      own: 'NOT-USDC',
      future: null,
    }),
    notPlug: Plug = {
      ...plug([]),
      markets: live([notMarket]),
      quotes: live({ 'NOT-USDC': partial<Quote>({ mark: '0.01' }) }),
      daily: partial<MarketsPart>({ assets: live([notAsset]), asset: () => live(notAsset) }),
    };
  expect(formsOf(notPlug, 'buy not 500')[0]?.page).toEqual({ k: 'swap', id: 'NOT', way: 'buy', amount: '500' });

  // Cancellation/negation words before a deed are never flipped by TURNED into "buy cancel" / "stop cancel".
  for (const line of ['cancel buy', 'cancel sell', 'cancel close', 'cancel stop', 'cancel target', 'cancel alert', 'remove stop', 'no buy'])
    expect([line, formsOf(mine, line)]).toEqual([line, []]);
});

// Catches: swap() taking a stop/target level ("buy sol stop 50") or duplicate price ("buy sol at 55 at 50") as a $50 purchase amount.
it('never misreads stop, target or duplicate prices as a spot coin purchase amount', () => {
  const owned = partial<Asset>({ ...solana, markets: ['SOL-PERP', 'SOL-USDC'], own: 'SOL-USDC' }),
    mine: Plug = {
      ...here([]),
      quotes: live({ 'SOL-USDC': partial<Quote>({ mark: '60' }) }),
      holdings: live([partial<Holding>({ asset: 'SOL', where: 'trading', amount: '3.5', value: '210' })]),
      daily: partial<MarketsPart>({ assets: live([owned]), asset: () => live(owned) }),
    };
  const stopBuy = formsOf(mine, 'buy sol stop 50')[0];
  expect([stopBuy?.page, stopBuy?.note]).toEqual([
    { k: 'swap', id: 'SOL', way: 'buy' },
    'Stop loss and take profit can be set once you own the coin. They’re left out here.',
  ]);
  expect(formsOf(mine, 'buy sol target 80')[0]?.page).toEqual({ k: 'swap', id: 'SOL', way: 'buy' });
  const twoPrices = formsOf(mine, 'buy sol at 55 at 50')[0];
  expect([twoPrices?.page, twoPrices?.note]).toEqual([
    { k: 'swap', id: 'SOL', way: 'buy' },
    'I can’t read all of that. Check every field before you go on.',
  ]);
  const pricedTwo = formsOf(mine, 'buy $500 sol at 55 at 50')[0];
  expect([pricedTwo?.page, pricedTwo?.note]).toEqual([
    { k: 'swap', id: 'SOL', way: 'buy', amount: '500' },
    'I can’t read all of that. Check every field before you go on.',
  ]);
  const coinTwo = formsOf(mine, 'buy 2 sol at 55 at 50')[0];
  expect([coinTwo?.page, coinTwo?.note]).toEqual([
    { k: 'swap', id: 'SOL', way: 'buy', amount: '2 sol' },
    'I can’t read all of that. Check every field before you go on.',
  ]);
});

// Catches: the form reading the raw words while the line read what was meant: "buy eth 500 no wait 300 stop 2%" opened at $500 with its stop gone, and
// "alert me when bitcoin …" for a coin called ME (seen on the beta, 26 Dec 2026).
it('opens what was meant, never what was taken back, and says it when a stop stays out', () => {
  const coin = (symbol: string, name: string, own: boolean) =>
      partial<Asset>({
        id: symbol,
        symbol,
        name,
        group: 'crypto',
        main: `${symbol}-PERP`,
        markets: [`${symbol}-PERP`, ...(own ? [`${symbol}-USDC`] : [])],
        own: own ? `${symbol}-USDC` : null,
        future: `${symbol}-PERP`,
      }),
    all = [
      coin('ETH', 'Ethereum', true),
      coin('BTC', 'Bitcoin', true),
      coin('ME', 'Magic Eden', false),
      coin('NEAR', 'NEAR Protocol', false),
    ],
    markets = live(
      all.flatMap((one) =>
        one.markets.map((id) =>
          partial<Market>({
            id,
            base: one.symbol,
            name: one.name,
            quote: 'USDC',
            kind: id.endsWith('PERP') ? 'perp' : 'spot',
            group: 'crypto',
            open: true,
            closed: null,
            maxLeverage: id.endsWith('PERP') ? 20 : null,
            sizeStep: '0.00001',
            priceStep: () => '0.01',
            minValue: '10',
          }),
        ),
      ),
    ),
    quotes = live(
      Object.fromEntries(all.flatMap((one) => one.markets.map((id) => [id, partial<Quote>({ mark: '1500', bid: '1500', ask: '1500' })]))),
    ),
    mine = partial<Plug>({
      ...plug([]),
      markets,
      quotes,
      preview: () => partial<Preview>({ value: '300', problems: [] }),
      say: createSay({
        markets,
        quotes,
        account: live({ equity: '10000', free: '10000' }),
        positions: live([]),
        orders: live([]),
        holdings: live([]),
        watchlist: live([]),
        setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
        lastRisk: () => null,
      } as SayDeps),
      daily: partial<MarketsPart>({
        assets: live(all),
        asset: (id) => live(all.find((one) => one.id === id || one.markets.includes(id)) ?? all[0]!),
      }),
    }),
    titles = (line: string) => formsOf(mine, line).map((one) => one.title);
  expect(formsOf(mine, 'buy eth 500 no wait 300 stop 2%').map(({ title, page }) => [title, page])).toMatchObject([
    ['Buy Ethereum, $300, without the stop', { k: 'swap', id: 'ETH', amount: '300' }],
    ['Long Ethereum, $300, stop 1,470', { k: 'trade', id: 'ETH', side: 'long', amount: '300', stop: '1470' }],
  ]);
  expect(titles('Buy 500, no wait, 300 of eth')).toEqual(['Buy Ethereum, $300']);
  expect(titles('buy me some bitcoin')).toEqual(['Buy Bitcoin']);
  expect(titles('i want some bitcoin')).toEqual(['Buy Bitcoin']);
  // The phone opens that form and asks how much. A number the form can't hold is never left out in silence.
  const phone = (line: string) => formsOf(mine, line).some((one) => asksMuch(one, line));
  expect(['buy me some bitcoin', 'buy bitcoin', 'buy 2 eth', 'buy eth stop 1400', 'buy ME'].map(phone)).toEqual([
    true,
    true,
    false,
    false,
    false,
  ]);
  // A stop's price is no price to buy at.
  expect(titles('buy 500 of eth with a stop at 1400')[0]).toBe('Buy Ethereum, $500, without the stop');
  expect(titles('buy ME')).toEqual(['Long Magic Eden']);
  expect(titles('buy me 50')).toEqual(['Buy a coin']);
  expect(titles('alert me when bitcoin is near 90000')).toEqual(['Tell me when Bitcoin reaches 90,000']);
  // The phone used to reject “near” even after Home found the exact price for the editable form.
  const priceAlert = formsOf(mine, 'alert me when bitcoin is near 90000')[0]!.page;
  expect(priceAlert).toMatchObject({ k: 'alert', id: 'BTC', at: '90000' });
  expect(fills(priceAlert)).toBe(true);
  expect(fills({ k: 'alert', id: 'BTC', market: 'BTC-PERP' })).toBe(false);
  // A price is no amount, and a few hundred is none either.
  expect(titles('buy eth near 1400')).toEqual(['Buy Ethereum, at 1,400']);
  expect(titles('buy a couple hundred of eth')).toEqual(['Buy Ethereum']);
  // Two readings, or none: no form picks one.
  for (const line of [
    'buy 500 or 300 of eth',
    'buy 500, 300 of eth',
    'buy 500 btc and 300 eth',
    'buy bitcoin and ethereum 500',
    'buy 500 of eth but not now',
    'buy 500 eth no wait forget it',
  ])
    expect([line, titles(line)]).toEqual([line, []]);
  // Catches: "buy 100 euros of bitcoin" offered as $100, on every screen (seen on the beta, 26 Dec 2026). Other money is asked for in dollars.
  for (const line of [
    'buy bitcoin with 100 euros',
    'buy 100 euros of bitcoin',
    'buy €100 of bitcoin',
    'buy bitcoin for 1,000 pounds',
    'buy a hundred euros worth of bitcoin',
    'buy 50 canadian dollars of bitcoin',
    'buy 100€ of bitcoin',
  ])
    expect([line, formsOf(mine, line).map(({ title, note, verb, page }) => [title, note, verb, 'amount' in page])]).toEqual([
      line,
      [['Buy Bitcoin', 'Amounts and prices here are in dollars. Fill them in again.', 'Say how much', false]],
    ]);
  const long = formsOf(mine, 'long btc 500 euros stop 2%');
  expect(long.map(({ note, page }) => [note, 'amount' in page])).toEqual([
    ['Amounts and prices here are in dollars. Fill them in again.', false],
  ]);
  expect(['buy 100 euros of bitcoin', 'long btc 500 euros stop 2%'].map(phone)).toEqual([true, true]);
  // Never the whole trade, or a hundred coins, for whoever wants to sell some euros' worth of it.
  for (const side of ['long', 'short'] as const) {
    const held: Plug = {
      ...mine,
      positions: live([
        partial<Position>({ market: 'BTC-PERP', side, leverage: '2', value: '900', profit: '1', size: '0.6', guardsRead: 'known' }),
      ]),
    };
    for (const line of ['sell 100 euros of bitcoin', 'sell €100 of bitcoin', 'close 100 euros of bitcoin'])
      expect([line, formsOf(held, line).some(({ page }) => page.k === 'sure' || 'amount' in page)]).toEqual([line, false]);
  }
  expect(titles('buy 100 dollars of bitcoin')).toEqual(['Buy Bitcoin, $100']);
  // A price in other money beside a size that could be read: no order at the price there is now.
  const owns: Plug = { ...mine, holdings: live([partial<Holding>({ asset: 'BTC', where: 'trading', amount: '0.6', value: '900' })]) };
  for (const line of [
    'sell 0.5 btc at 70000 euros',
    'buy $500 of bitcoin at 50000 euros',
    'buy $500 of bitcoin when it falls to €1400',
    'long btc $500 at 1400 euros',
    'long btc $500 stop 1400 euros',
  ]) {
    const forms = formsOf(owns, line);
    expect([
      line,
      forms.length,
      forms.every(({ note, page }) => note.startsWith('Amounts and prices here') && !('amount' in page || 'at' in page)),
    ]).toEqual([line, 1, true]);
  }
  // No coin was named, so each of them is a question.
  expect(formsOf(mine, 'long 100 stop 5%').every((one) => one.which)).toBe(true);
});

// Catches: "close my account" answered with "I don’t know “account”", which took the place of the line that closes it (#19921).
it('leaves the end of the account to its own line, and still says which name it doesn’t know', () => {
  const trade = partial<Position>({
    market: 'BTC-PERP',
    side: 'long',
    leverage: '2',
    value: '100',
    profit: '1',
    size: '1',
    guardsRead: 'known',
  });
  for (const mine of [plug([]), plug([trade])]) {
    for (const line of [
      'close my account',
      'close account',
      'Close my account.',
      'please close my account',
      'I want to close my account now',
    ])
      expect([line, formsOf(mine, line)]).toEqual([line, []]);
    expect(formsOf(mine, 'close my acorn')[0]?.title).toBe('I don’t know “acorn”');
  }
  expect(formsOf(plug([trade]), 'close my btc')[0]?.page).toMatchObject({ k: 'sure', draft: { do: 'close', market: 'BTC-PERP' } });
});

// Catches: Search with nothing typed worked out every way to write every market in the middle of the press that leads Home.
it('reads no market for an empty line', () => {
  const read = vi.fn(plug([]).markets.read),
    here: Plug = { ...plug([]), markets: { read, watch: () => () => undefined } };
  expect([dealNamed(here, ' '), lastNamed(here, '')]).toEqual([null, null]);
  expect(read).not.toHaveBeenCalled();
  expect(lastNamed(here, 'my last BTC trade')?.symbol).toBe('BTC');
  expect(read).toHaveBeenCalled();
});

// Catches: "sell at a counter" answered with "I don’t know “counter”" above the page that has that very name.
it('takes the words of a page of the manual for no coin nobody knows', async () => {
  await bringManual();
  const wrong = manual
    .heads()
    .flatMap(({ title, asked }) => [title, ...asked])
    .filter((words) => formsOf(plug([]), words).some(({ title }) => title.startsWith('I don’t know')));
  expect(wrong).toEqual([]);
  expect(formsOf(plug([]), 'sell acorn')[0]?.title).toBe('I don’t know “acorn”');
});

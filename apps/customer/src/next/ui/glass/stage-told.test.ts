/** A figure that nobody knows right now is never told as zero. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isDec, neg } from '../../base/dec.ts';
import { haveOf, type Seen } from '../../live/money/have.ts';
import { createSay } from '../../live/say/index.ts';
import { month, none as emptyLists, NOW, passed, hash } from '../../live/money/month.testkit.ts';
import { movedOf, type Left } from '../../live/money/moved.ts';
import { movesOf, peopleOf } from '../../live/money/moves.ts';
import type { Row } from '../../base/command/index.ts';
import type { AloneRun } from '../../plug/alone.ts';
import type { Also, AlsoRun } from '../../plug/also.ts';
import type { WalletOrder } from '../../plug/from-wallet.ts';
import type { PayItem } from '../../plug/pay.ts';
import type { Asset, Board, Figures, Found, MarketsPart } from '../../plug/markets.ts';
import type { Activity, Day, Gap, Line, Money, Results, Sums, Way } from '../../plug/money.ts';
import type {
  Account,
  Change,
  CoinChange,
  Danger,
  Exit,
  Holding,
  Known,
  Live,
  Market,
  Order,
  Owned,
  Plug,
  Position,
  Quote,
  Said,
  Trade,
  Who,
} from '../../plug.ts';
import { Moves } from '../columns/coin.tsx';
import { HouseIs, type House } from '../columns/kit.tsx';
import { ANY_COINS } from '../../base/total.ts';
import { countedOf, uncountedWords } from '../sheet/rows.ts';
import { asked, footOf } from './asked.tsx';
import { bringManual } from '../../base/manual.ts';
import { formsOf } from './stage-ask.ts';

const partial = <T>(one: Partial<T>): T => one as T,
  live = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const staleRows = <T>(value: T): Live<T> => ({ ...live(value), read: () => ({ is: 'old', value, at: 0 }) });
const BTC = partial<Market>({
    id: 'BTC-PERP',
    base: 'BTC',
    quote: 'USDC',
    name: 'Bitcoin',
    kind: 'perp',
    group: 'crypto',
    open: true,
    priceStep: () => '1',
  }),
  asset = partial<Asset>({
    id: 'BTC',
    symbol: 'BTC',
    name: 'Bitcoin',
    group: 'crypto',
    main: 'BTC-PERP',
    markets: ['BTC-PERP'],
    about: null,
  });
const plugWith = (value: string | null, quote: Partial<Quote>): Plug =>
  partial<Plug>({
    markets: live([BTC]),
    positions: live([]),
    orders: live([]),
    trades: live([]),
    account: live(partial<Account>({ equity: '100', free: '100' })),
    change: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
    holdings: live([
      partial<Holding>({ asset: 'BTC', name: 'Bitcoin', where: 'wallet', amount: '0.00000012', price: null, value, day: null }),
    ]),
    quotes: live({}),
    quote: () => live(partial<Quote>({ mark: '50000', change24h: null, ...quote })),
    whatIf: () => ({ equity: null, openProfit: '0', free: null, positions: [] }),
    daily: partial<MarketsPart>({
      find: (w: string) => (/^(btc|bitcoin)$/i.test(w) ? [partial<Found>({ asset })] : []),
      asset: () => live(asset),
      assets: live([asset]),
    }),
  });
const title = (plug: Plug, text: string): string => asked(plug, text, false)?.title ?? 'no answer';

// Catches: "You own 0.1 BTC, worth $0.00" and "Bitcoin is up – today" while a price or a day's change is missing: somebody would take it for a loss or a
// gain, and types can't tell a missing figure from none once it went through a sum.
it('says that a figure is missing instead of counting it as nothing', () => {
  const dark = plugWith(null, {});
  expect(title(dark, 'how much btc do i have')).toBe('You own 0.00000012 BTC. What it is worth isn’t known now');
  expect(title(dark, 'what if btc drops 20%')).toBe('What that does to your BTC can’t be counted right now');
  expect(title(dark, 'is btc up today')).toBe('How Bitcoin moved in 24 hours isn’t known now');
  expect(title(dark, 'how much money do i have')).toBe('You have $100.00 in trading. The rest isn’t known now');
  // Catches: a partial account carrying a fallback equity that looks like an ordinary read of the trading balance.
  const missing = live(partial<Account>({ equity: null }));
  expect(title({ ...dark, account: missing }, 'how much money do i have')).toBe('What lies in trading isn’t known now');
});
// Catches: a withdrawal that costs a fraction of a cent or another coin called $0.00 by the command answer.
it('prices withdrawals in the asset charged and keeps an unread quote distinct from free', () => {
  const payment = (asset: string, fee: string | null, old = false) => {
    const rows = [partial<Way>({ from: 'trading', to: 'wallet', asset, fee, legs: 1 })];
    const one = plugWith('1', {});
    const p = {
      ...one,
      daily: { ...one.daily!, swap: () => partial<ReturnType<MarketsPart['swap']>>({ fee: '0.001' }) },
      preview: () => partial<ReturnType<Plug['preview']>>({ fee: '0.001' }),
      money: partial<Money>({ people: live([]), ways: old ? staleRows(rows) : live(rows) }),
    };
    const lines = asked(p, 'what are the fees', false)?.lines;
    expect(lines?.find((x) => x.words === 'Buying a coin for $1,000')?.text).toBe('$0.01');
    expect(lines?.find((x) => x.words === 'A trade of $1,000, each way')?.text).toBe('$0.01');
    return lines?.find((x) => x.words === 'Withdrawing to your wallet')?.text;
  };
  expect(payment('USDC', '0.001')).toBe('$0.001');
  expect(payment('ETH', '0.00005183')).toBe('0.00005183 ETH');
  expect(payment('USDC', '0')).toBe('None');
  expect(payment('USDC', null)).toBe('Not known');
  expect(payment('USDC', '5', true)).toBeUndefined();
  // Catches: "what are the fees" on Money answered with the withdrawal alone, in front of the page with every fee.
  const one = plugWith('1', {});
  const early = {
    ...one,
    daily: { ...one.daily!, swap: () => partial<ReturnType<MarketsPart['swap']>>({ fee: null }) },
    preview: () => partial<ReturnType<Plug['preview']>>({ fee: null, problems: [] }),
    money: partial<Money>({
      people: live([]),
      ways: live([partial<Way>({ from: 'trading', to: 'wallet', asset: 'USDC', fee: '1', legs: 1 })]),
    }),
  };
  expect(title(early, 'what are the fees')).not.toBe('What things cost here');
});

// Catches: three equal coins all claiming 33.3%, or a remembered balance offered for trading today.
it('answers with the same last tenth as Home and never offers a remembered balance', () => {
  const one = plugWith('1', {});
  const holdings = ['BTC', 'ETH', 'SOL'].map((asset) => partial<Holding>({ where: 'wallet', asset, amount: '1', value: '1' }));
  const account = partial<Account>({ everything: '3', free: '100' });
  // A visitor: somebody signed in hears what they can spend, and never what lies in trading.
  const who = live(partial<Who>({ as: 'visitor' }));
  const plug = { ...one, who, holdings: live(holdings), account: live(account) };
  const part = (p: Plug) => asked(p, 'how much btc do i have', false)?.lines.find((l) => l.words === 'Of everything you have')?.text;
  expect(part(plug)).toBe('33.4%');
  expect(part({ ...plug, account: staleRows(account) })).toBeUndefined();
  expect(title({ ...plug, holdings: staleRows([]) }, 'how much btc do i have')).toContain('being checked');
  expect(title({ ...plug, holdings: staleRows([]) }, 'how much cash do i have')).toContain('being checked');
  expect(title({ ...plug, account: staleRows(account) }, 'how much can i spend')).toContain('being checked');
  expect(title(plug, 'how much can i spend')).toBe('You can use $100.00 in trading');
  // rounded down, as in the form: a cent too many would be refused there
  expect(title({ ...plug, account: live({ ...account, free: '1308.849325' }) }, 'how much can i spend')).toBe(
    'You can use $1,308.84 in trading',
  );
  // the last total stays, with its time, and never as what there is now
  expect(title({ ...plug, account: staleRows(account) }, 'how much money do i have')).toMatch(/^What you had (at|on) .+: \$3\.00$/);
  expect(title(plug, 'how much money do i have')).toBe('You have $3.00');
  expect(title(plug, 'how much money do i have in my wallet')).toContain('can’t be read');
});

// Catches: "You have $X" as the whole while a wallet of theirs that isn't open couldn't be read, and lines that fall short of the total (review of #23057).
it('tells what lies in their other wallets, and never calls it all while one of them is unread', () => {
  const one = plugWith('1', {});
  const gap: Gap = { id: 'wallet-at-0x9', where: 'wallet', words: 'Your wallet 0x9 couldn’t be read', asset: null, amount: null, since: 0 };
  const at = (missing: readonly Gap[], wallet: string | null) => ({
    ...one,
    account: live(partial<Account>({ everything: '20', here: '8', equity: '8', free: '8' })),
    money: partial<Money>({
      people: live([]),
      ways: live([]),
      moves: live([]),
      places: live([]),
      gaps: live([]),
      missing: live(missing),
      elsewhere: live([{ address: '0x9', ours: true, wallet, trading: '12' }]),
    }),
  });
  // Catches: "You own no Bitcoin" while the wallet that isn't open holds some, which the total counts.
  const held = { asset: 'BTC', name: 'Bitcoin', where: 'wallet', amount: '0.25', value: '12500', cents: '12500' } as const;
  const coins = (holdings: readonly Holding[]) => ({
    ...at([], '12500'),
    holdings: live(holdings),
    money: partial<Money>({
      ...at([], '0').money,
      elsewhere: live([{ address: '0x9', ours: true, wallet: '12500', trading: '0', coins: [held] }]),
    }),
  });
  const asks = (holdings: readonly Holding[]) => asked(coins(holdings), 'how much btc do i have', false)!;
  expect(asks([]).title).toBe('You own 0.25 BTC, worth $12,500.00');
  expect(asks([]).lines).toContainEqual(expect.objectContaining({ words: 'In your INTAFACED wallet', text: '0.25 BTC' }));
  expect(asks([partial<Holding>({ asset: 'BTC', where: 'wallet', amount: '0.5', value: '25000', day: null })]).title).toBe(
    'You own 0.75 BTC, worth $37,500.00',
  );
  // the same of every other answer about what they hold
  expect(title(coins([]), 'when did i buy my btc')).toBe('Your Bitcoin lies in your INTAFACED wallet');
  const dollars = { asset: 'USDC', where: 'trading', amount: '10000', value: '10000', cents: '10000' } as const;
  const rich = {
    ...at([], '0'),
    holdings: live([partial<Holding>({ asset: 'USDC', where: 'wallet', amount: '100', value: '100' })]),
    money: partial<Money>({
      ...at([], '0').money,
      elsewhere: live([{ address: '0x9', ours: true, wallet: '0', trading: '10000', coins: [dollars] }]),
    }),
  };
  expect(title(rich, 'how many dollars do i have')).toBe('You have $10,100.00 in dollars');
  const answer = (plug: Plug) => asked(plug, 'how much money do i have', false)!;
  expect(answer(at([], '0')).title).toBe('You have $20.00');
  expect(answer(at([], '0')).lines).toContainEqual(expect.objectContaining({ words: 'Trading of your INTAFACED wallet', text: '$12.00' }));
  expect(answer(at([gap], null)).title).not.toContain('You have');
  expect(answer(at([gap], null)).lines).toContainEqual(expect.objectContaining({ words: 'INTAFACED wallet', text: 'not read' }));
});

// Catches: "You own no Bitcoin. From your own account, as it is now." to somebody with 0.049 BTC in trading, and the wallet's 0.00091 ETH told as all of theirs,
// while the trading account couldn't be read. The list of coins is there all the same, only without that place, so its type says nothing.
describe('a place that couldn’t be read', () => {
  const coin = (asset: string, amount: string) => ({ asset, amount, sure: true }),
    unread = { missing: 'unread', why: 'offline' } as const,
    network = (name: string, coins: Seen['wallet'][number]['coins']) => ({ chainId: 1, name, coins, unread: [], gas: null }),
    trading = (...coins: ReturnType<typeof coin>[]): Seen['trading'] => ({
      value: { coins, leaves: '0', stays: false, apart: [], positions: [], orders: [] },
      at: 0,
    }),
    wallet = [network('Arbitrum', { value: [coin('ETH', '0.00091'), coin('USDC', '3')], at: 0 })],
    eth = partial<Asset>({ ...asset, id: 'ETH', symbol: 'ETH', name: 'Ethereum', main: 'ETH-PERP', markets: ['ETH-PERP'] }),
    plug = (more: Partial<Seen>): Plug => {
      const have = haveOf(
          {
            address: '0x1',
            exchange: 'The exchange',
            trading: trading(coin('BTC', '0.049'), coin('ETH', '0.928'), coin('USDC', '40')),
            wallet,
            spending: null,
            between: { value: [], at: 0 },
            price: (x) => ({ BTC: '50000', ETH: '2000', USDC: '1' })[x] ?? null,
            change: () => null,
            name: () => null,
            ...more,
          },
          0,
        ),
        one = plugWith('1', {});
      return {
        ...one,
        account: live(partial<Account>({ equity: '100', free: '100', ...(have.everything ? { everything: have.everything } : {}) })),
        holdings: live(have.holdings),
        daily: partial<MarketsPart>({
          find: (w: string) =>
            [asset, eth]
              .filter((x) => [x.symbol, x.name].some((n) => n?.toLowerCase() === w.toLowerCase()))
              .map((x) => partial<Found>({ asset: x })),
          asset: (id) => live(/ETH/.test(id) ? eth : asset),
          assets: live([asset, eth]),
        }),
        markets: live([BTC, { ...BTC, id: 'ETH-PERP', base: 'ETH', name: 'Ethereum' }]),
        money: partial<Money>({ people: live([]), places: live(have.places), gaps: live(have.gaps), ways: live([]), days: () => live([]) }),
      };
    },
    blind = plug({ trading: unread });

  it.each([
    ['how much bitcoin do I have', 'Your Bitcoin balance is unknown right now', 'You own 0.049 BTC, worth $2,450.00'],
    ['how much ethereum do I have', 'What could be read: 0.00091 ETH, worth $1.82', 'You own 0.92891 ETH, worth $1,857.82'],
    ['how much cash do i have', 'What could be read: $3.00 in dollars', 'You have $43.00 in dollars'],
    ['how much money do i have', 'What could be read: $4.82', 'You have $4,350.82'],
    ['when did i buy btc', 'Your Bitcoin balance is unknown right now', 'When your BTC was bought isn’t known here'],
    [
      'how much did i make on btc',
      'No BTC trade of yours is booked. Your balance of it is unknown right now',
      'You own 0.049 BTC, and no trade of it is booked',
    ],
    ['what if eth drops 20%', 'What that does to your ETH can’t be counted right now', 'If Ethereum falls 20%, you lose $371.56'],
    ['what if btc drops 20%', 'What that does to your BTC can’t be counted right now', 'If Bitcoin falls 20%, you lose $490.00'],
  ])('%s', (question, partly, whole) => {
    expect(title(blind, question)).toBe(partly);
    expect(asked(blind, question, false)?.foot).toMatch(/^Your trading account couldn’t be read\. /);
    expect(title(plug({}), question)).toBe(whole);
    expect(asked(plug({}), question, false)?.foot ?? '').not.toContain('couldn’t be read');
  });
  // Catches: "Trading $29.75" with the loan taken off in silence, while Money and Home say $40.00 and "Borrowed" (#22229).
  it('lists borrowed dollars as a line of their own, and the sum is what is theirs', () => {
    const own = trading(coin('BTC', '0.049'), coin('USDC', '40')) as { value: object; at: number };
    const lent = asked(
      plug({ trading: { ...own, value: { ...own.value, owed: '10.25' } } as Seen['trading'] }),
      'how much cash do i have',
      false,
    );
    expect(lent?.title).toBe('You have $32.75 in dollars');
    expect(JSON.stringify(lent)).toMatch(/\$3\.00.*\$40\.00.*Borrowed.*−\$10\.25|\$40\.00.*Borrowed.*−\$10\.25.*\$3\.00/);
  });
  it('says so of a silent network of the wallet too, and only of what could lie there', () => {
    const half = plug({ wallet: [...wallet, network('Base', unread)] });
    expect(title(half, 'how much btc do i have')).toBe('What could be read: 0.049 BTC, worth $2,450.00');
    expect(title(half, 'how much money do i have in my wallet')).toBe('Your wallet, what could be read: $4.82');
    expect(title(half, 'what if btc drops 20%')).toBe('If Bitcoin falls 20%, you lose $490.00 on what could be read');
    expect(title(half, 'what if everything drops 10%')).toMatch(/ on what could be read$/);
    const one = plug({ wallet: [{ ...wallet[0]!, unread: ['ETH'] }] });
    expect(title(one, 'how much btc do i have')).toBe('You own 0.049 BTC, worth $2,450.00');
    expect(title(one, 'how much eth do i have')).toMatch(/^What could be read: /);
    // the list of its coins didn't come: any coin could lie there
    expect(title(plug({ trading: trading(), wallet: [{ ...wallet[0]!, unread: [ANY_COINS] }] }), 'how much btc do i have')).toBe(
      'Your Bitcoin balance is unknown right now',
    );
  });
  it('says so where something is sold or ends by itself', () => {
    const forms = (p: Plug, line: string) => formsOf(p, line).map((x) => x.title);
    expect(forms(blind, 'sell btc')).toEqual(['Your Bitcoin balance is unknown right now']);
    expect(forms(blind, 'sell eth')).toEqual(['Your Ethereum balance is unknown right now']);
    expect(forms(blind, 'stop btc 40000')).toEqual(['Your Bitcoin balance is unknown right now']);
    expect(forms(plug({ trading: trading() }), 'sell btc')).toEqual(['You have no Bitcoin to sell']);
    const spot = { ...BTC, id: 'BTC-USDC', kind: 'spot' as const, sizeStep: '0.001', minValue: '10' },
      line = ({ holdings, money, positions, account }: Plug) =>
        createSay({
          holdings,
          positions,
          account,
          gaps: money!.gaps,
          markets: live([spot]),
          quotes: live({ 'BTC-USDC': { mark: '50000', bid: '49999', ask: '50001' } }),
          orders: live([]),
          watchlist: live([]),
          setting: () => null,
          lastRisk: () => null,
        })('close btc', null).problems.map((x) => x.words);
    expect(line(blind)).toEqual(['How much BTC you have in trading can’t be read right now. Try again in a moment.']);
    expect(line(plug({ trading: trading() }))).toEqual(['You have no BTC here.']);
  });
});

it('tells the same figures when they are known', () => {
  const lit = plugWith('5000', { change24h: '0.0123' });
  expect(title(lit, 'how much btc do i have')).toBe('You own 0.00000012 BTC, worth $5,000.00');
  expect(title(lit, 'what if btc drops 20%')).toBe('If Bitcoin falls 20%, you lose $1,000.00');
  // Catches: "you lose $11,000.00", or that its stop still ends it, counted from trades and orders of before, while both may have changed since. A coin
  // that is read and has no trade keeps its answer.
  const trade = partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      size: '1',
      mark: '50000',
      value: '50000',
      profit: '0',
      leverage: '5',
    }),
    held = partial<Plug>({
      ...lit,
      positions: live([trade]),
      whatIf: () => ({
        equity: null,
        openProfit: '0',
        free: null,
        change: '-10000',
        positions: [{ market: 'BTC-PERP', profit: '-10000', ends: 'stop' }],
      }),
    }),
    falls = 'what if btc drops 20%';
  expect(title(held, falls)).toBe('If Bitcoin falls 20%, you lose $11,000.00');
  for (const part of [{ positions: staleRows([trade]) }, { orders: staleRows<never[]>([]) }]) {
    const said = asked({ ...held, ...part }, falls, false);
    expect(said?.title).toBe('What that does to your BTC can’t be counted right now');
    expect(JSON.stringify(said)).not.toMatch(/\$|ends at its stop/);
    expect(said?.lines.at(-1)).toMatchObject({ words: 'Liquidation', text: 'can’t be ruled out' });
  }
  expect(title({ ...lit, orders: staleRows([]) }, falls)).toBe('If Bitcoin falls 20%, you lose $1,000.00');
  expect(title(lit, 'is btc up today')).toBe('Bitcoin is up 1.23% in 24 hours');
  // Catches: that same price in place of the line that says it was given two sides.
  const words = 'Two sides: long and short. Keep one.',
    said: Said = { draft: null, parts: [], problems: [{ field: 'market', words, weight: 'stops' }], next: [] },
    told = (off: string) =>
      asked(
        { ...lit, say: () => said },
        'long btc 1000 and sell half at 70000',
        false,
        partial<Row>({ id: 'line', off, thing: { is: 'line', said } as never }),
      );
  expect(told('Say how much.')?.title).toBe('Bitcoin is up 1.23% in 24 hours');
  expect(told(words)).toBeNull();
});

// Catches: three days of $0.01 each under "made $0.01", where each line was rounded by itself.
it('writes the days of a coin in cents that come to the sum above them', () => {
  const now = new Date(),
    days = [11, 12, 13].map((n) =>
      partial<Day>({
        at: new Date(now.getFullYear(), now.getMonth() - 1, n).getTime(),
        booked: '0.005',
        markets: [{ market: 'BTC-PERP', booked: '0.005', made: '0.005' }],
      }),
    ),
    plug: Plug = { ...plugWith('5000', {}), money: partial<Money>({ people: live([]), places: live([]), days: () => live(days) }) },
    said = asked(plug, 'how much did i make on btc last month', false)!,
    cents = said.lines.slice(0, 3).map((x) => Number(/\d+\.\d\d/.exec(x.text ?? '')![0]) * 100);
  expect(said.title).toBe('Your BTC trades made $0.02 last month, costs inside');
  expect(cents.reduce((a, b) => a + b)).toBe(2);
});
// Catches: "You never traded Bitcoin" and "you made $0 in all" to somebody whose trades ended more than seven days ago: the list of single trades holds only
// the last seven, and the first version of these answers took it for all there is.
it('answers for a longer time from everything that was booked, never from the seven days of single trades', () => {
  const old = Date.now() - 40 * 86_400_000,
    booked = partial<Day>({
      at: old,
      closed: '-20',
      funding: '-0.5',
      fees: '-0.25',
      booked: '-20.75',
      cents: '-20.75',
      won: 0,
      lost: 1,
      markets: [{ market: 'BTC-PERP', booked: '-20.75', made: '-20.75' }],
    }),
    plug: Plug = { ...plugWith('5000', {}), money: partial<Money>({ people: live([]), places: live([]), days: () => live([booked]) }) };
  expect(title(plug, 'how much did i make on btc')).toBe('Your BTC trades lost $20.75 in all');
  // What is booked is of all their wallets and what is open only of the open one, so no sum has both.
  const beside: Plug = {
    ...plug,
    account: live(partial<Account>({ everything: '20', here: '8', equity: '8', free: '8' })),
    positions: live([partial<Position>({ market: 'BTC-PERP', side: 'long', leverage: '2', profit: '5', value: '100' })]),
  };
  expect(title(beside, 'how much did i make on btc')).toBe('The BTC you closed lost $20.75 in all');
  const fresh: Plug = { ...beside, money: partial<Money>({ people: live([]), places: live([]), days: () => live([]) }) };
  expect(title(fresh, 'how much did i make on btc')).toBe('The BTC trades of the open wallet made $5.00 so far');
  expect(title(plug, 'win rate')).toBe('You won 0 of 1 trade');
  expect(title(plug, 'which coin lost me most')).toBe('BTC cost you most: −$20.75');
  expect(title(plug, 'what did i lose on btc today')).toBe('Nothing was booked on BTC today');
  // an account that is only watched has no `money.trades`: one by one, a week of it is known
  expect(title(plug, 'worst trade in 60 days')).toBe('One by one, trades are known here for 7 days only');
  expect(title(plug, 'worst trade')).toBe('No trade from the last 7 days ended');
  const trades = live([partial<Trade>({ market: 'BTC-PERP', side: 'long', closedAt: old, result: '-20.75' })]),
    own: Plug = { ...plug, money: { ...plug.money!, trades } };
  expect(title(own, 'worst trade in 60 days')).toBe('Your worst trade in the last 60 days: BTC long, −$20.75');
  expect(title(own, 'worst trade')).toBe('Your worst trade: BTC long, −$20.75');
  expect(title(own, 'worst trade today')).toBe('No trade of yours ended today');
  expect(title(plugWith('5000', {}), 'how much did i make on btc')).toBe('Your past trades can’t be read right now');
});

// Catches: one old network fee that isn't known taking away every figure, or a subtotal told as the whole result (#23192).
it('keeps a missing network fee to its own time and never calls a subtotal the result', () => {
  const now = new Date(),
    on = (ago: number, booked: string, more: Partial<Day> = {}) =>
      partial<Day>({
        at: new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago).getTime(),
        closed: booked,
        funding: '0',
        fees: '0',
        booked,
        cents: booked,
        won: 0,
        lost: 0,
        markets: [{ market: 'BTC-PERP', booked, made: booked }],
        ...more,
      }),
    gap = { missingFees: 1 },
    plug = (...days: Day[]): Plug => ({
      ...plugWith('5000', {}),
      money: partial<Money>({ people: live([]), places: live([]), days: () => live(days) }),
    }),
    MONTH = 'how did i do in the last 30 days';
  // outside the time that is asked for it changes nothing
  expect(title(plug(on(50, '9', gap), on(3, '-5')), MONTH)).toBe('Your trades lost $5.00 in the last 30 days, costs inside');
  // inside it the figure is the subtotal that Activity shows, and the fee is named
  const part = asked(plug(on(5, '9', gap), on(3, '-5')), MONTH, false)!;
  expect(part.title).toBe('Known subtotal in the last 30 days: +$4.00');
  expect(part.lines).toContainEqual({ words: 'Network fees not known', text: '1' });
  expect(title(plug(on(5, '0', { ...gap, markets: [] })), MONTH)).toBe('Your result in the last 30 days isn’t known');
  // the fee belongs to a transfer, so what one coin made is whole
  expect(title(plug(on(5, '9', gap), on(3, '-5')), 'how much did i make on btc in the last 30 days')).toBe(
    'Your BTC trades made $4.00 in the last 30 days, costs inside',
  );
  // and a day without all of its fees is never the best or the worst
  const worst = asked(plug(on(5, '-9', gap), on(3, '-5')), 'what was my worst day', false)!;
  expect(worst.title).toMatch(/was your worst day, −\$5\.00$/);
  expect(worst.lines).toContainEqual({ words: 'Not compared, a network fee isn’t known', text: '1 day' });
  expect(title(plug(on(5, '-9', gap)), 'what was my worst day')).toBe('Your worst day isn’t known');
});
// Catches: +$1,672.83, +$1.23, −$26.79 and −$610.35 under "+$1,036.91", a cent less than they come to (#23793).
it('writes the rows of a past period so that they come to the figure above them', () => {
  const now = new Date(),
    day = (fees: string, cents: string, more: Partial<Day> = {}) =>
      partial<Day>({
        at: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 3).getTime(),
        closed: '1674.052',
        sold: '1.226',
        funding: '-26.792',
        fees,
        booked: cents,
        cents,
        won: 1,
        lost: 0,
        markets: [],
        ...more,
      }),
    results = partial<Results>({
      since: Date.UTC(2026, 0, 1),
      total: '1036.914',
      closed: '1672.826',
      openNow: '2.226',
      openBefore: '1',
      coins: '0',
      funding: '-26.792',
      fees: '-610.346',
      won: 1,
      lost: 0,
    }),
    inCents = (text: string): number => Math.round(Number(text.replace('−', '-').replace(/[$,+]/g, '')) * 100),
    told = (one: Day, ask: string): { figure: string; rows: string[] } => {
      const plug: Plug = {
          ...plugWith('5000', {}),
          money: partial<Money>({ people: live([]), places: live([]), days: () => live([one]), results: () => live(results) }),
        },
        said = asked(plug, ask, false)!,
        rows = said.lines.map((x) => x.text ?? '').filter((x) => x.includes('$'));
      expect(
        rows.reduce((n, x) => n + inCents(x), 0),
        ask,
      ).toBe(inCents(/[+−]?\$[\d,.]+\d/.exec(said.title)![0]));
      return { figure: said.title, rows };
    },
    MONTH = 'how did i do in the last 30 days';
  const part = told(day('-610.346', '1036.91', { missingFees: 5 }), MONTH);
  expect(part.figure).toBe('Known subtotal in the last 30 days: +$1,036.91');
  expect(part.rows).toHaveLength(4);
  for (const ask of [MONTH, 'best day', 'worst day', 'best week', 'worst month'].map((x) => (x === MONTH ? x : `what was my ${x}`))) {
    told(day('-610.346', '1036.91'), ask);
    // the rounding of the days before can move a day's own figure by a cent
    told(day('-610.346', '1036.92'), ask);
  }
  told(day('-610.346', '1036.91'), 'how much did i make all-time');
});
// Catches: "can't be read" for good, and nobody ever learns what is missing (#23192).
it('names what is missing where past trades can’t be added up', () => {
  const why = 'Your funding at the exchange couldn’t be read.',
    days = () => ({ ...live<readonly Day[]>([]), read: () => ({ is: 'unknown' as const, why }) }),
    plug: Plug = { ...plugWith('5000', {}), money: partial<Money>({ people: live([]), places: live([]), days }) };
  for (const ask of ['how did i do in the last 30 days', 'how much did i make on btc last month', 'what was my best day']) {
    const said = asked(plug, ask, false)!;
    expect(said.title, ask).toBe('Your past trades can’t be read right now');
    expect(said.foot, ask).toBe(`${why} No result is shown without it.`);
  }
});
// Catches: "No trade of yours ended yet" and "Nothing was booked" from a list of before, while the trade that ended just now isn't on it yet.
it('says none of their past trades only of what was read just now', () => {
  const day = {
      at: Date.now() - 30 * 86_400_000,
      booked: '0',
      cents: '0',
      closed: '0',
      fees: '0',
      funding: '0',
      won: 0,
      lost: 0,
      markets: [],
    },
    plug = (is: <T>(value: T) => Live<T>): Plug => {
      const base = plugWith('5000', {});
      return { ...base, money: partial({ ...base.money, people: is([]), trades: is([]), days: () => is([day]) }) as never };
    };
  for (const [ask, none] of [
    ['my last trade', 'No trade of yours ended yet'],
    ['worst trade', 'No trade of yours ended'],
    ['win rate', 'No trade of yours ended'],
    ['win rate today', 'No trade of yours ended today'],
    ['which coin made me most', 'No coin made you money'],
    ['how much did i make last week', 'Nothing was booked last week'],
    ['how much did i make on btc today', 'Nothing was booked on BTC today'],
  ] as const) {
    expect(title(plug(live), ask)).toBe(none);
    expect(title(plug(staleRows), ask)).toMatch(/^Your (past|ended) trades are being checked$/);
  }
});
// Catches: "No trade ended −$132,357.47" for a half that was closed, and a coin that was sold told as nothing or as its fees alone.
it('keeps what a closed part and a sold coin brought apart from the count of trades', () => {
  const day = partial<Day>({
      at: new Date().setHours(0, 0, 0, 0),
      closed: '-132355.33',
      sold: '2.14',
      funding: '0',
      fees: '-117.35',
      booked: '-132472.68',
      cents: '-132472.68',
      won: 0,
      lost: 0,
      markets: [{ market: 'BTC-PERP', booked: '-132472.68', made: '-132472.68' }],
    }),
    plug = (one: Day): Plug => ({
      ...plugWith('5000', {}),
      money: partial<Money>({ people: live([]), places: live([]), days: () => live([one]) }),
    }),
    told = asked(plug(day), 'how many trades did i win this week', false);
  expect(told?.title).toBe('No trade of yours ended this week');
  expect(told?.lines.map((l) => [l.words, l.text])).toEqual([
    ['Trades that ended', 'none'],
    ['Closed, whole or in part', '−$132,357.47'],
    ['Coins you sold', '+$2.14'],
    ['Funding', '$0.00'],
    ['Fees', '−$117.35'],
  ]);
  // some of what was sold came as a gift
  const blind = plug({ ...day, blind: ['BTC'] });
  expect(title(blind, 'how much did i lose on btc today')).toBe('What you made on the BTC you sold isn’t known');
});

// Catches: "Your AVAX trades lost $0.03 today" over "Your 6.61 AVAX, in 24 hours −$0.05", where the three cents of buying it are in both.
it('leaves the fee of buying a coin still held to what that coin did', () => {
  const midnight = new Date().setHours(0, 0, 0, 0),
    avax = partial<Asset>({
      ...asset,
      id: 'AVAX',
      symbol: 'AVAX',
      name: 'Avalanche',
      main: 'AVAX-PERP',
      markets: ['AVAX-PERP', 'AVAX-USDC'],
    }),
    dayOf = (...markets: NonNullable<Day['markets']>): Day => partial<Day>({ at: midnight, markets }),
    told = (text: string, day: Day) =>
      asked(
        {
          ...plugWith('5000', {}),
          markets: live([{ ...BTC, id: 'AVAX-PERP', base: 'AVAX', name: 'Avalanche' }]),
          holdings: live([
            partial<Holding>({
              asset: 'AVAX',
              where: 'trading',
              amount: '6.61',
              value: '37.11',
              day: '-0.05',
              bought: { at: Date.now(), price: '5.61', cost: '37.16', gain: '-0.05' },
            }),
          ]),
          daily: partial<MarketsPart>({
            find: (w: string) => (/^avax$/i.test(w) ? [partial<Found>({ asset: avax })] : []),
            asset: () => live(avax),
            assets: live([avax]),
          }),
          money: partial<Money>({ people: live([]), places: live([]), days: () => live([day]) }),
        },
        text,
        false,
      )!;
  const said = (text: string, day: Day) => [told(text, day).title, ...told(text, day).lines.map((l) => l.text)];
  const bought = dayOf({ market: 'AVAX-USDC', booked: '-0.03' });
  expect(said('what did I make on AVAX today', bought)).toEqual(['You bought AVAX today and sold none', '−$0.05']);
  expect(said('how much did i make on avax', bought)).toEqual(['You bought AVAX and have sold none', '−$0.05']);
  expect(told('which coin cost me most today', bought).title).toBe('No coin cost you money today');
  // and where some were sold the same day: what those came to, without the fee of the ones that stayed
  const both = dayOf({ market: 'AVAX-USDC', booked: '-1.03', made: '-1', sold: true });
  expect(said('what did I make on AVAX today', both)).toEqual(['Your AVAX trades lost $1.00 today, costs inside', '−$0.05']);
  expect(said('how much did i make on avax', both)).toEqual(['Your AVAX trades lost $1.00 in all', '−$1.00', '−$0.05']);
  expect(told('which coin cost me most today', both).title).toBe('AVAX cost you most today: −$1.00');
});

// Catches: "move everything to wallet" and "sell my best coin" answered with the coin that moved most, first in the list and on Enter, so that the transfer or
// the form that was asked for never opens.
it('never answers something to do with a figure', () => {
  const plug: Plug = {
    ...plugWith('5000', {}),
    daily: partial<MarketsPart>({
      find: () => [],
      asset: () => live(asset),
      assets: live([asset]),
      board: live(partial<Board>({ groups: [], rows: { BTC: partial<Figures>({ day: '0.05', counts: true }) } })),
    }),
  };
  expect(title(plug, 'which coin moved most')).toBe('Bitcoin moved most in 24 hours');
  for (const does of [
    'move everything to wallet',
    'can you move everything to my wallet',
    'sell my best coin',
    'short the worst coin',
    'buy the top coin',
  ])
    for (const known of [true, false]) expect(asked(plug, does, known)?.title ?? null, does).toBeNull();
});

// Catches: a trade of $3,599.89 called $3,599 in the search and $3,600 on Home beside it, and its profit one cent away from the row on the page.
it('tells a trade in the same dollars and cents as Home and the desk', () => {
  const held = {
    ...plugWith('5000', {}),
    holdings: live([]),
    positions: live([
      partial<Position>({ market: 'BTC-PERP', side: 'long', size: '1', leverage: '5', value: '3599.89', profit: '10.015', cents: '10.01' }),
    ]),
  };
  expect(asked(held, 'my btc', false)?.lines.map((l) => [l.words, l.text])).toContainEqual(['Your long 5×, worth $3,600', '+$10.01']);
  expect(title(held, 'my trades')).toBe('1 open trade, +$10.01 together');
  const notes = (text: string) =>
    formsOf(held, text)
      .map((o) => o.note)
      .join(' ');
  expect(notes('close my btc')).toContain('Long 5×, $3,600, +$10.01 now.');
  expect(notes('sell btc')).toContain('It is worth $3,600, and it makes +$10.01 now.');
});

// Catches: "use my trades" answered with "You have no open trade", so that nothing ever asks for the account it should bring.
it('leaves bringing an account to the line that does it', () => {
  const here = { ...plugWith('5000', {}), positions: live<readonly Position[]>([]), copy: partial<NonNullable<Plug['copy']>>({}) };
  for (const brings of ['use my trades', 'copy my trades', 'use the trades of ', 'import my account'])
    expect(asked(here, brings, false)?.title ?? null, brings).toBeNull();
  expect(title(here, 'my trades')).not.toBe('no answer');
});

// Catches: a risk told too small. A stop that closes a part of a trade was counted as if it closed all of it, and of two trades in one coin only the first counted.
it('counts every trade in a coin, and no stop as safe that closes only a part', () => {
  const trade = (market: string, side: 'long' | 'short', stop: Partial<Exit> | null) =>
      partial<Position>({
        market,
        side,
        size: '1',
        mark: '50000',
        value: '50000',
        leverage: '5',
        profit: '0',
        guardsRead: 'known',
        stop: stop && partial<Exit>(stop),
      }),
    both = partial<Asset>({ ...asset, markets: ['BTC-PERP', 'other:BTC-PERP'] }),
    plug = (...positions: readonly Position[]): Plug => ({
      ...plugWith('5000', {}),
      holdings: live([]),
      positions: live(positions),
      whatIf: (prices) =>
        partial<ReturnType<Plug['whatIf']>>({
          change: String(positions.reduce((n, p) => n + (Number(prices[p.market] ?? 50000) - 50000) * (p.side === 'long' ? 1 : -1), 0)),
          positions: [],
        }),
      daily: partial<MarketsPart>({
        find: (w: string) => (/^(btc|bitcoin)$/i.test(w) ? [partial<Found>({ asset: both })] : []),
        asset: () => live(both),
        assets: live([both]),
      }),
    });
  const risk = 'how much can i lose';
  expect(title(plug(trade('BTC-PERP', 'long', { trigger: '49000' })), risk)).toBe(
    'From now, your trades can lose about $1,000.00 at the stop loss',
  );
  // Catches: "your trades can lose about $1,000" while an idea beside them can lose $10 more today, and "what do I have open" answered with a balance
  // (main, 30 Dec 2026). The same idea, order and payment stand in both answers, and what can't be read is named.
  {
    const long = plug(trade('BTC-PERP', 'long', { trigger: '49000' }));
    const run = partial<AloneRun>({
      id: 'r1',
      name: 'TEST idea',
      coin: 'ETH',
      state: 'running',
      holds: [{ side: 'long', size: '0.03', coin: 'ETH', stop: null }],
    });
    const order = partial<WalletOrder>({
      id: 'o',
      do: 'at price',
      side: 'buy',
      coin: 'ETH',
      gives: { asset: 'USDC', amount: '100' },
      price: '1500',
      state: 'waits',
      ends: Date.now() + 9e8,
    });
    const pay = partial<PayItem>({
      id: 'p',
      kind: 'repeat',
      who: { handle: 'test_ann' } as PayItem['who'],
      amount: '5',
      every: 'week',
      each: [],
    });
    const nothing: Also = { ideas: [], ended: [], ideasUnread: false, ideasRead: 'all', orders: [], pays: [], unread: [], coming: false };
    const also = (some: Partial<Also>): Plug => ({ ...long, orders: live([]), also: live({ ...nothing, ...some }) });
    const ideas = [{ run, most: '10' }];
    const lose = asked(also({ ideas }), risk, false);
    expect(lose?.title).toBe('From now, your trade and your idea can lose about $1,010.00 today');
    expect(lose?.lines.map(({ words, text }) => `${words} ${text}`)).toContain('Your idea on ETH, until it stops itself −$10.00');
    expect(title({ ...also({ ideas }), positions: live([]) }, risk)).toBe('From now, your idea can lose about $10.00 today');
    // Catches: "until it stops itself" and "trade by themselves" about an idea that is stopped.
    const held = [{ side: 'long', size: '0.03', coin: 'ETH', stop: { at: '1400', loss: '10' } }] as const;
    const stopped = [{ run: { ...run, state: 'over', needsThem: true, holds: held } as AloneRun, most: '10' }];
    const said = (words: string) => asked(also({ ideas: stopped }), words, false)!.lines.map((l) => `${l.words} | ${l.text}`);
    expect(said(risk)).toContain('Your idea on ETH, to its stop loss | −$10.00');
    expect(said('what do i have open')).toContain('Your idea on ETH | stopped, holds 0.03 ETH long');
    // Catches: "$24.91" over lines of $14.93 and $9.97 (main, 31 Dec 2026).
    const thirds = ['r1', 'r2'].map((id) => ({ run: { ...run, id }, most: '3.334' }));
    expect(title(also({ ideas: thirds }), risk)).toBe('From now, your trade and your 2 ideas can lose about $1,006.66 today');
    const unknown = asked(also({ ideas: [{ run, most: null }] }), risk, false);
    // Catches: an amount for the trades alone that reads as all there is to lose.
    expect(unknown?.title).toBe('From now, your trades can lose about $1,000.00 at the stop loss, without your idea');
    expect(unknown?.lines[0]).toMatchObject({ words: 'Your idea on ETH', text: 'what it can lose isn’t known' });
    const open = asked(also({ ideas, orders: [order], pays: [pay] }), 'what do i have open', false);
    expect(open?.title).toBe('You have 1 trade, 1 idea, 1 order and 1 repeated payment open');
    const rows = open!.lines.map(({ words, text }) => `${words} | ${text}`);
    expect(rows[1]).toBe('Your idea on ETH | holds 0.03 ETH long');
    expect(rows[2]).toContain('Buy ETH for $100');
    expect(rows[3]).toContain('$5.00 to @test_ann every week');
    expect(title({ ...also({}), positions: live([]) }, 'what is open')).toBe('Nothing of yours is open');
    // Catches: "Nothing of yours is open" while a trader is copied (31 Dec 2026).
    const copy = { run: { ...run, id: 'c', name: 'Follows 0x12…ab', coin: null, what: 'copy' as const }, most: '20' };
    const two = asked({ ...also({ ideas: [...ideas, copy] }), positions: live([]) }, 'what do i have open', false);
    expect(two?.title).toBe('You have 1 idea and 1 copied trader open');
    expect(two!.lines.map(({ words, text }) => `${words} | ${text}`)[1]).toBe('Your copied trader | holds 0.03 ETH long');
    expect(title({ ...also({ ideas: [...ideas, copy] }), positions: live([]) }, risk)).toBe(
      'From now, your idea and your copied trader can lose about $30.00 today',
    );
    const dark = asked({ ...also({ unread: ['What your ideas trade'] }), positions: live([]) }, 'whats open', false);
    expect(dark).toMatchObject({ title: 'What you have open isn’t all known now', foot: 'What your ideas trade can’t be read right now.' });
    // Catches: "What your ideas trade with couldn’t be read What your ideas trade can’t be read right now.": one thing twice, without a full stop (main, 31 Dec 2026).
    const gap = (id: string, words: string) => ({ id, where: id, words }) as never;
    const gaps = live([gap('bank', 'Your bank account couldn’t be read'), gap('ideas', 'What your ideas trade with couldn’t be read')]);
    const lost = also({ unread: ['What your ideas trade'], ideasUnread: true, ideasRead: 'unread' });
    expect(asked({ ...lost, money: partial<NonNullable<Plug['money']>>({ gaps, people: live([]) }) }, risk, false)?.foot).toContain(
      'Not counted. Your bank account couldn’t be read. What your ideas trade can’t be read right now.',
    );
  }
  // Catches: "down to the stop" about a short, whose stop stands above the price.
  expect(title(plug(trade('BTC-PERP', 'short', { trigger: '51000' })), risk)).toBe(
    'From now, your trades can lose about $1,000.00 at the stop loss',
  );
  // Catches: an old snapshot carrying a once-known stop, or its one-click repair, into today's loss.
  const fullStop = trade('BTC-PERP', 'long', { trigger: '49000', ahead: '-1001.005' });
  for (const positions of [
    staleRows([fullStop]),
    live([{ ...fullStop, guardsRead: 'unknown' as const }]),
    staleRows([trade('BTC-PERP', 'long', null)]),
  ]) {
    const answer = asked({ ...plug(), positions }, risk, false);
    expect(answer?.title).toContain('can’t be read');
    expect(answer?.page?.[1]).toEqual({ k: 'next' });
    expect(answer?.lines[0]?.text).toBe('its stop loss can’t be read');
  }
  const stalePart = staleRows([trade('BTC-PERP', 'long', { trigger: '49000', covers: '0.4' })]);
  expect(asked({ ...plug(), positions: stalePart }, risk, false)?.page?.[1]).toEqual({ k: 'next' });
  // Catches: replacing an exact fee-inclusive loss with a stale risk row or the first stop's price.
  const previous = staleRows([partial<Danger>({ kind: 'stop', market: 'BTC-PERP', cost: '4' })]);
  const fresh = asked({ ...plug(fullStop), dangers: previous }, risk, false);
  expect(fresh?.lines[0]?.text).toBe('−$1,001.01');
  expect(fresh?.foot).toContain('including the exit fee');
  const noFee = asked({ ...plug(trade('BTC-PERP', 'long', { trigger: '49000', open: '-1200' })), dangers: previous }, risk, false);
  expect(noFee?.lines[0]?.text).toBe('−$1,200.00');
  expect(noFee?.foot).toContain('before fees');
  const measured = live([partial<Danger>({ kind: 'stop', market: 'BTC-PERP', cost: '1100.1' })]);
  const withFee = asked({ ...plug(trade('BTC-PERP', 'long', { trigger: '49000' })), dangers: measured }, risk, false);
  expect(withFee?.lines[0]?.text).toBe('−$1,100.10');
  expect(withFee?.foot).toContain('including the exit fee');
  // A nearer stop-limit in the order list can be skipped. Only the farther market stop counts in the live risk calculation.
  expect(asked({ ...plug(fullStop), dangers: measured }, risk, false)?.lines[0]?.text).toBe('−$1,100.10');
  const warning = live([partial<Danger>({ kind: 'no stop', market: 'BTC-PERP', title: 'A fast move can jump over the stop' })]);
  const skipped = asked({ ...plug(fullStop), dangers: warning }, risk, false);
  expect(skipped?.lines[0]?.words).toContain('jump over');
  expect(skipped?.title).not.toContain('$');
  expect(asked(plug({ ...fullStop, unread: ['liquidation'] }), risk, false)?.lines[0]?.words).toContain('liquidation');
  const short = trade('BTC-PERP', 'short', null);
  expect(asked({ ...plug(short), dangers: warning }, risk, false)?.lines[0]?.text).toBe('no limit');
  const gaps = live([{ id: 'wallet-base', where: 'wallet' as const, words: 'Wallet on Base unread', asset: null, amount: null, since: 0 }]);
  const withGaps = { ...plug(fullStop), money: partial<Money>({ people: live([]), places: live([]), gaps }) };
  expect(asked(withGaps, risk, false)?.lines[0]?.text).toBe('−$1,001.01');
  expect(asked(withGaps, risk, false)?.foot).toContain('Wallet on Base unread');
  const noRows = asked({ ...withGaps, positions: live([]) }, risk, false);
  expect(noRows?.title).toContain('isn’t known');
  expect(noRows?.foot).toContain('Wallet on Base unread');
  expect(asked(plug(trade('BTC-PERP', 'long', { trigger: '49000', covers: '0' })), risk, false)?.lines[0]?.text).toBe(
    'would be liquidated before its stop loss',
  );
  const partly = plug(trade('BTC-PERP', 'long', { trigger: '49000', covers: '0.4' }));
  expect(title(partly, risk)).toBe('Your BTC long has a stop loss that doesn’t close all of it');
  expect(asked(partly, risk, false)?.lines[0]?.text).toBe('0.6 of 1 BTC has no stop loss');
  // Catches: an answer that names the hole and leads somewhere else than to what fills it.
  expect(asked(partly, risk, false)?.page).toEqual([
    'Cover all of BTC',
    { k: 'sure', draft: { do: 'protect', market: 'BTC-PERP', stop: '49000', target: 'keep' } },
  ]);
  // The live reader reports the uncovered part with the same danger kind as a missing stop.
  const partialRisk = live([
    partial<Danger>({ kind: 'no stop', market: 'BTC-PERP', title: 'BTC: 0.6 of 1 has no stop loss', cost: '24000' }),
  ]);
  const withRest = asked({ ...partly, dangers: partialRisk }, risk, false);
  expect(withRest?.title).toEqual(title(partly, risk));
  expect(withRest?.lines[0]?.text).toBe('0.6 of 1 BTC has no stop loss');
  expect(withRest?.page).toEqual(asked(partly, risk, false)?.page);
  const limited = trade('BTC-PERP', 'long', { trigger: '49000', covers: '0.4' });
  const guard = partial<NonNullable<Position['guards']>[number]>({ kind: 'stop', state: 'armed', trigger: '49000', limit: '48950' });
  const jumped = asked({ ...plug({ ...limited, guards: [guard] }), dangers: warning }, risk, false);
  expect(jumped?.lines[0]?.words).toContain('jump over');
  expect(jumped?.page?.[1]).toEqual({ k: 'next' });
  // Catches: "Your BTC long has no stop loss" while the exchange still sells the rest of the stop that fired.
  const fired: Position = {
    ...trade('BTC-PERP', 'long', null),
    size: '0.0094',
    fired: { trigger: '98000', done: '0.0094', left: '0.0094' },
  };
  expect(title(plug(fired), risk)).toBe('Your BTC stop loss fired, 0.0094 BTC still being sold');
  expect(title(plug({ ...fired, guardsRead: 'unknown' }), risk)).toContain('stop loss fired');
  expect(title({ ...plug(), positions: staleRows([fired]) }, risk)).toContain('stop loss fired');
  expect(asked(plug(fired, trade('ETH-PERP', 'long', null)), risk, false)).toMatchObject({
    title: 'None of your trades has a stop loss to count on',
    lines: expect.arrayContaining([
      expect.objectContaining({ words: 'BTC long, its stop loss fired', text: '0.0094 BTC still being sold' }),
    ]),
  });
  // Catches: "6 of your 7 trades can lose about $2,318.93" over four of them, which come to $1,901.11 (seen on the beta).
  const eight = plug(...Array.from({ length: 8 }, (_, i) => trade(`T${i}-PERP`, 'long', { trigger: String(49000 + i * 100) })));
  expect(title(eight, risk)).toBe('From now, your trades can lose about $5,200.00 at their stop losses');
  expect(asked(eight, risk, false)?.lines.map((l) => l.text)).toEqual([
    '−$1,000.00',
    '−$900.00',
    '−$800.00',
    '−$700.00',
    '−$600.00',
    '−$1,200.00',
  ]);
  expect(asked(eight, risk, false)?.lines.at(-1)?.words).toBe('3 more trades, to their stop losses');
  // Catches: a seventh line, which no screen draws: the coins without a stop were the first to go.
  const many = Array.from({ length: 6 }, (_, i) => trade(`T${i}-PERP`, 'long', { trigger: '49000' })),
    full = {
      ...plug(...many, trade('A-PERP', 'long', null), trade('B-PERP', 'short', null)),
      holdings: live([partial<Holding>({ asset: 'ETH', name: 'Ethereum', where: 'wallet', amount: '1', value: '3000' })]),
    };
  expect(asked(full, risk, false)?.lines.map((l) => `${l.words}: ${l.text}`)).toEqual([
    'A long has no stop loss: up to $50,000.00',
    'B short has no stop loss: no limit',
    'T0 long, to its stop loss: −$1,000.00',
    'T1 long, to its stop loss: −$1,000.00',
    '4 more trades, to their stop losses: −$4,000.00',
    'Your coins have no stop loss, worth: $3,000.00',
  ]);
  const two = plug(trade('BTC-PERP', 'long', null), trade('other:BTC-PERP', 'short', null));
  expect(title(two, 'what if btc drops 20%')).toBe('If Bitcoin falls 20%, you make $0.00');
  expect(asked(two, risk, false)?.lines.map((l) => l.text)).toEqual(['up to $50,000.00', 'no limit']);
});

// Catches: somebody with coins and no trade of their own looks at a borrowed account, asks what a fall does, and reads "you lose $0.12" of their own.
it('never answers a move with their own coins while another account is on screen', () => {
  const own = plugWith('5000', {});
  const theirs = partial<Plug>({ mode: 'watching' });
  const found = { address: null, at: 1, here: '0', dollars: '100', trades: [] } as never;
  const looking: Plug = {
    ...own,
    copy: partial<NonNullable<Plug['copy']>>({ now: live({ at: 'read', found, visiting: true } as never), desk: () => theirs }),
  };
  for (const says of ['what if everything falls 10%', 'what if everything falls 50%', 'what if btc falls 50%']) {
    expect(asked(own, says, false)?.title, says).toMatch(/you (lose|make)/);
    expect(asked(looking, says, false), says).toBeNull();
  }
});

// Catches: a short told as ending at its target for all of the sum, while a buy that waits closes a part of it first, and a forced close that nobody can
// rule out left unsaid.
it('names what really fills, says that fees are not in it, and what can’t be ruled out', () => {
  const at = (then: Partial<ReturnType<Plug['whatIf']>>): Plug => ({
    ...plugWith('5000', {}),
    holdings: live([]),
    positions: live([partial<Position>({ market: 'BTC-PERP', side: 'short', size: '0.4968', mark: '47543', leverage: '2' })]),
    whatIf: () => partial<ReturnType<Plug['whatIf']>>({ change: '1129.85', ...then }),
    daily: partial<MarketsPart>({
      find: (w: string) => (/^(btc|bitcoin)$/i.test(w) ? [partial<Found>({ asset })] : []),
      asset: () => live(asset),
      assets: live([asset]),
    }),
  });
  // Catches: converting the projection to chart pixels swallows the coin's cent and can turn an unread trade into zero.
  const question = 'what if everything falls 50%';
  const together = { ...at({ positions: [], change: '10000000000000000.005' }), holdings: plugWith('0.02', {}).holdings };
  const answer = asked(together, question, false);
  expect(answer?.title).toBe('If everything falls 50%, you make $10,000,000,000,000,000.00');
  expect(answer?.lines.slice(0, 2).map((l) => l.text)).toEqual(['−$0.01', '+$10,000,000,000,000,000.01']);
  expect(title({ ...together, whatIf: plugWith('0.02', {}).whatIf }, question)).toBe(
    'What that does to your trades can’t be counted right now',
  );
  const met = [
    { what: 'buy', price: '46860' },
    { what: 'target', price: '45410' },
  ] as const;
  const told = asked(
    at({ positions: [{ market: 'BTC-PERP', profit: '1471.15', ends: 'target', fills: 1, met }] }),
    'what if btc falls 10%',
    false,
  );
  expect(told?.lines.map((l) => l.words)).toContain('Your short 2×, after your buy at 46,860 and your take profit at 45,410');
  expect(told?.foot).toContain('before fees');
  const unsure = asked(at({ unsure: true, positions: [{ market: 'BTC-PERP', profit: '0', ends: null }] }), 'what if btc rises 30%', false);
  expect(unsure?.lines).toContainEqual(expect.objectContaining({ words: 'Liquidation', text: 'can’t be ruled out' }));
});

// Catches: "You are up $0.00" and "The same for everybody" under a person's own sum, and "I don't understand that yet" where the reason was known.
it('says that nothing changed, what was paid, or why nobody can say it', () => {
  const none = { from: '100', to: '100', deposits: '0', withdrawals: '0', trading: '0', coins: '0', funding: '0', fees: '0' };
  const plug = (change: ReturnType<Plug['change']>): Plug => ({
    ...plugWith('5000', {}),
    holdings: live([]),
    change: () => change,
    rest: partial<NonNullable<Plug['rest']>>({ told: () => null }),
  });
  const quiet = plug(live(partial<Change>(none)));
  expect(asked(quiet, 'why am i down today', false)).toMatchObject({
    title: 'You made and lost nothing in 24 hours',
    foot: 'From your own account, as it is now.',
  });
  expect(title(quiet, 'how much did i pay in fees')).toBe('You paid no fees in 30 days');
  expect(title(plug(live(partial<Change>({ ...none, fees: '-12.5' }))), 'what did i pay in fees this week')).toBe(
    'You paid $12.50 in fees in 7 days',
  );

  const why = 'Your trades at the exchange couldn’t be read.';
  const dark = plug({ read: () => ({ is: 'unknown', why }), watch: () => () => undefined });
  for (const [line, span] of [
    ['why am i down today', 'in 24 hours'],
    ['how much did i pay in fees', 'in 30 days'],
  ] as const)
    expect(asked(dark, line, false)).toMatchObject({ title: `What changed ${span} isn’t known`, topic: { text: [why] } });
});

// Catches: a coin that was bought and partly sold today beside lines that don't come to the sum over them: its fee in two lines, the sold part in none,
// one sold out completely left out, or each line rounded for itself. On Home and here.
it('says lines that come to the sum of the day to the cent', () => {
  const change = { deposits: '0', withdrawals: '0', trading: '20', coins: '23.20865', funding: '0', fees: '-4.0871' },
    did = (asset: string, made: string): CoinChange => ({ asset, where: 'trading', made, exact: made, had: '1000' }),
    by = [did('SOL', '12.34'), did('BTC', '14.16'), did('ETH', '-7.1')],
    btc = partial<Holding>({ asset: 'BTC', name: 'Bitcoin', where: 'trading', amount: '0.013', value: '1177.22', day: '14.16' }),
    plug = (more: Partial<Change>): Plug => ({
      ...plugWith('100', {}),
      holdings: live([btc]),
      change: () => live(partial<Change>({ ...change, ...more })),
    }),
    lines = (more: Partial<Change>): unknown => asked(plug(more), 'why am i up today', false)?.lines.map((l) => [l.words, l.text]);
  expect(title(plug({ by }), 'why am i up today')).toBe('You are up $39.12 in 24 hours');
  expect(lines({ by })).toEqual([
    ['Bitcoin', '+$14.16'],
    ['SOL', '+$12.34'],
    ['ETH', '−$7.10'],
    ['Your trades and other fees', '+$19.72'],
  ]);
  // more coins than there is room for: the others are one line
  expect(lines({ by: [...by, did('UNI', '1'), did('DOT', '2'), did('ADA', '-0.01')], coins: '26.19865' })).toEqual([
    ['Bitcoin', '+$14.16'],
    ['SOL', '+$12.34'],
    ['ETH', '−$7.10'],
    ['DOT', '+$2.00'],
    ['2 more coins', '+$0.99'],
    ['Your trades and other fees', '+$19.72'],
  ]);
  // nobody can tell it coin by coin: they stay one line, and none of them is given a figure
  expect(lines({})).toEqual([
    ['Your coin', '+$23.21'],
    ['Your trades and other fees', '+$15.91'],
  ]);
});

// Catches: "I can’t answer that yet" to "can i walk away", while Home and the desk both knew the answer, and "You can go" while it is still being read.
it('says whether the account can be left alone, and what needs the person', () => {
  const leaving = { words: 'Your 1 stop stays at the exchange.', stays: { stops: 1, targets: 0, orders: 0 }, ends: 0, bare: [], fix: null },
    fix = { do: 'protect', market: 'BTC-PERP', stop: '45000', target: 'keep' } as const,
    walk = { is: 'not yet', words: 'Not yet', line: 'BTC has no stop.', fix } as const,
    bare = {
      kind: 'no stop',
      market: 'BTC-PERP',
      words: 'BTC has no stop.',
      title: 'BTC has no stop',
      cost: '2090.92',
      when: 'if it falls 50%',
      fix,
    } as const,
    plug = (one: Partial<Plug>): Plug => ({ ...plugWith('5000', {}), dangers: live([]), holds: live([]), ...one });
  const asks = (one: Partial<Plug>, text = 'can i walk away'): unknown => {
    const x = asked(plug(one), text, false);
    return [x?.title, x?.topic?.text, x?.page?.[0]];
  };
  expect(asks({ leaving: live(leaving), walkAway: live({ ...leaving, walk }) })).toEqual([
    'Not yet',
    ['BTC has no stop.'],
    'Set a stop loss for BTC',
  ]);
  // Catches: one wording of the same question sent to a help page, or read as a market.
  for (const text of ['can i leave?', 'going to bed', 'Going out', '¿puedo irme?'])
    expect(asks({ leaving: live(leaving), walkAway: live({ ...leaving, walk }) }, text), text).toEqual(
      asks({ leaving: live(leaving), walkAway: live({ ...leaving, walk }) }),
    );
  expect(asks({ leaving: live(leaving) })).toEqual(['Your account is still being read', [leaving.words], 'Upcoming']);
  expect(title(plug({ leaving: { read: () => ({ is: 'loading' }), watch: () => () => undefined } }), 'can i walk away')).toBe(
    'Your trades are still being read',
  );
  const hurts = asked(plug({ dangers: live([bare]) }), 'what can hurt me', false);
  expect([hurts?.title, hurts?.lines.map((l) => [l.words, l.text])]).toEqual([
    '1 item to review',
    [['BTC has no stop', '$2,090.92 if it falls 50%']],
  ]);

  // A market that is closed now leaves nothing to press, and that is no reason to say that nothing is wrong.
  const shut = {
      kind: 'closed market',
      market: 'BTC-PERP',
      words: 'BTC takes no orders now. You can’t get out until it opens.',
      cost: null,
      fix: null,
    } as const,
    crash = { kind: 'crash', market: null, words: 'Everything 20% lower: ≈−$900. That liquidates you.', cost: '900', fix } as const,
    stop = { kind: 'stop', market: 'BTC-PERP', words: 'BTC 6% lower: ≈−$40 if it fills at the stop.', cost: '40', fix: null } as const,
    said = (...all: Danger[]): unknown => {
      const x = asked(plug({ dangers: live(all) }), 'am i in danger', false);
      return [x?.title, x?.topic?.text];
    };
  expect(said({ ...bare, fix: null }, shut)).toEqual(['2 things to know', [bare.words, shut.words]]);
  expect(said(bare, crash)).toEqual([
    '2 things to know',
    ['BTC has no stop: $2,090.92 if it falls 50%.', expect.stringContaining('That liquidates you.')],
  ]);
  expect(said(stop)).toEqual(['Only what your stop losses would cost', [expect.stringContaining('if it fills at the stop.')]]);
  expect(said()).toEqual(['Nothing of yours needs you now', undefined]);
  // Catches: "Nothing of yours needs you now" while Home says that the money of an ended idea waits (#21003).
  const idea = {
      id: 'r1',
      name: 'Buy the dip',
      coin: 'BTC',
      why: null,
      ended: 1,
      holds: [],
      closing: false,
      leaving: false,
      needsThem: false,
    },
    nowOf = (settled: readonly string[], ...all: Danger[]): unknown => {
      const also = live(partial<Also>({ ended: [{ ...idea, worth: '999.138', unread: false }], ideas: [], unread: [] })),
        x = asked(
          plug({
            also,
            dangers: live(all),
            alone: partial<NonNullable<Plug['alone']>>({ settled: { ...live(settled), add: () => undefined } }),
          }),
          'what needs me',
          false,
        );
      return [x?.title, x?.topic?.text ?? x?.lines.map((l) => l.words)];
    };
  const waits = '“Buy the dip” on BTC ended. $999.14 is still in its account.';
  expect(nowOf([])).toEqual(['An idea of yours ended', [waits]]);
  expect(nowOf([], bare)).toEqual(['1 item to review', ['BTC has no stop', waits]]);
  // Put away on Home is put away here.
  expect(nowOf(['r1'])).toEqual(['Nothing of yours needs you now', []]);

  // Catches: "$2,090.92 if it falls 50%", "You can go" and "its price has to fall 12%" told as of now while nothing could be read any more, and with that
  // the order without an answer left out, so that somebody sends it again.
  const near = partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      leverage: '5',
      size: '1',
      mark: '50000',
      value: '50000',
      room: '0.12',
      liquidation: '44000',
    }),
    go = { is: 'go', words: 'You can go', line: 'Every stop holds.', fix: null } as const,
    fresh = { dangers: live([bare]), positions: live([near]), orders: live([]), walkAway: live({ ...leaving, walk: go }) },
    aged = { dangers: staleRows([bare]), positions: staleRows([near]), orders: staleRows([]) },
    unsure = 'Your current risk can’t be confirmed';
  const each = ['what can hurt me', 'am i in danger', 'can i walk away'];
  for (const part of ['dangers', 'positions', 'orders'] as const)
    for (const text of each) {
      if (part === 'dangers' && text === each[2]) continue;
      const x = asked(plug({ ...fresh, [part]: aged[part] }), text, false);
      expect([x?.title, x?.lines, x?.topic], `${text}, ${part}`).toEqual([unsure, [], null]);
      expect(x?.foot).toContain('last read');
    }
  expect(title(plug({ ...fresh, walkAway: staleRows({ ...leaving, walk: go }) }), each[2]!)).toBe(unsure);
  expect(title(plug(fresh), each[2]!)).toBe('You can go');
  const liquidated = 'how far am i from liquidation';
  expect(title(plug(fresh), liquidated)).toContain('12');
  expect(title(plug({ ...fresh, positions: staleRows([near]) }), liquidated)).toBe(unsure);
  const lever = 'what is my leverage';
  expect(title(plug(fresh), lever)).toContain('times what lies in trading');
  for (const part of [{ positions: aged.positions }, { account: staleRows(partial<Account>({ equity: '100' })) }])
    expect(asked(plug({ ...fresh, ...part }), lever, false)).toMatchObject({ title: unsure, lines: [] });
  const waiting = asked(
    plug({
      ...fresh,
      dangers: staleRows([bare]),
      holds: live([{ market: 'BTC-PERP', since: 1, words: 'No answer yet.' }] as never),
    }),
    each[0]!,
    false,
  );
  expect([waiting?.title, waiting?.lines.map((l) => l.words)]).toEqual([unsure, ['BTC: no answer yet']]);
});

// Catches: open trades shown as 0.0 times trading equity (#20346). The freshness checks above accept any multiple.
it('shows small leverage without rounding an open trade to zero', () => {
  const leverage = (value: string, equity = '100') => {
    const position = partial<Position>({ market: 'BTC-PERP', side: 'long', leverage: '5', value });
    return title({ ...plugWith('1', {}), positions: live([position]), account: live(partial<Account>({ equity })) }, 'what is my leverage');
  };
  expect(leverage('397', '9230')).toBe('Your trades are worth 0.04 times what lies in trading');
  expect(leverage('0.49')).toBe('Your trades are worth less than 0.01 times what lies in trading');
  expect(leverage('0.5')).toContain('worth 0.01 times');
  expect(leverage('1')).toContain('worth 0.01 times');
  expect(leverage('9.5')).toContain('worth 0.10 times');
  expect(leverage('9.99')).toContain('worth 0.10 times');
  expect(leverage('10')).toContain('worth 0.1 times');
  expect(leverage('100')).toContain('worth 1.0 times');
  expect(leverage('200')).toContain('worth 2.0 times');
});

// Catches: "if everything falls 10%" that says $0, or the coins alone, while the trading account is still being read (#17643, #17612).
it('counts a move of everything only once the account, the trades and the coins are there', () => {
  const none = <T>(is: 'loading' | 'unknown'): Live<T> => ({
    read: () => (is === 'loading' ? { is } : { is, why: 'No.' }),
    watch: () => () => undefined,
  });
  const all: Plug = { ...plugWith('5000', {}), account: live(partial<Account>({})), positions: live([]) };
  expect(countedOf(all)).toBe('all');
  for (const part of ['account', 'positions', 'holdings'] as const) {
    expect(countedOf({ ...all, [part]: none('loading') })).toBe('reading');
    expect(countedOf({ ...all, [part]: none('unknown') })).toBe('unread');
  }
  // Catches: old or unavailable gaps mistaken for proof that trading is complete while the other feeds have answered.
  const withGaps = (gaps: Money['gaps']) => countedOf({ ...all, money: partial<Money>({ gaps }) });
  expect(withGaps(none('loading'))).toBe('reading');
  expect(withGaps(none('unknown'))).toBe('unread');
  expect(withGaps({ ...live([]), read: () => ({ is: 'old', value: [], at: 0 }) })).toBe('unread');
  expect(withGaps(live([]))).toBe('all');
  const gap = { id: 'trading', where: 'trading', words: 'Your trading account couldn’t be read' };
  expect(countedOf({ ...all, money: partial<NonNullable<Plug['money']>>({ gaps: live([gap as never]) }) })).toBe('unread');
  // Catches: "Your trades can't be read right now" beside those trades, when only the newest prices were missing (25 Dec 2026).
  const old = { ...live([]), read: () => ({ is: 'old' as const, value: [], at: 0 }) };
  expect(uncountedWords({ ...all, positions: old })).toContain('Waiting for the newest figures');
  expect(uncountedWords({ ...all, positions: none('unknown') })).toContain('can’t be read right now');
  expect(uncountedWords({ ...all, positions: none('loading') })).toContain('Loading positions');
});

// Catches: a coin with a stop or a waiting sale told as falling or rising past it, a waiting buy told as "nothing changes for you", and "falls to 0" told
// as no fall at all. The figures are those of the trading review of 24 December.
describe('what waits on a coin is counted when somebody asks what a move does', () => {
  const COIN = partial<Market>({ id: 'XRP-USDC', kind: 'spot', base: 'XRP', quote: 'USDC', name: 'XRP', priceStep: () => '0.0001' }),
    xrp = partial<Asset>({ id: 'XRP', symbol: 'XRP', name: 'XRP', group: 'crypto', main: 'XRP-USDC', markets: ['XRP-USDC'], about: null }),
    order = (side: 'buy' | 'sell', price: string, size: string): Order =>
      partial<Order>({
        id: side,
        market: 'XRP-USDC',
        kind: 'limit',
        side,
        price,
        size,
        filled: '0',
        trigger: null,
        closesOnly: false,
        role: 'entry',
      });
  const plug = (amount: string | null, orders: Order[], stop: string | null = null): Plug => ({
    ...plugWith('5000', {}),
    markets: live([COIN]),
    orders: live(orders),
    holdings: live(
      amount
        ? [
            partial<Holding>({
              asset: 'XRP',
              name: 'XRP',
              where: 'trading',
              amount,
              price: '0.8',
              value: String(Number(amount) * 0.8),
              day: null,
            }),
          ]
        : [],
    ),
    owned: live(
      amount
        ? [
            partial<Owned>({
              market: 'XRP-USDC',
              asset: 'XRP',
              size: amount,
              value: String(Number(amount) * 0.8),
              cost: null,
              stop: stop ? { orderId: 's', trigger: stop, result: null, open: null } : null,
              target: null,
              stopsRead: 'known',
              guards: stop ? [{ price: stop, size: amount }] : [],
            }),
          ]
        : [],
    ),
    quotes: live({ 'XRP-USDC': partial<Quote>({ mark: '0.8', change24h: null }) }),
    quote: () => live(partial<Quote>({ mark: '0.8', change24h: null })),
    daily: partial<MarketsPart>({
      find: (w: string) => (/^xrp$/i.test(w) ? [partial<Found>({ asset: xrp })] : []),
      asset: () => live(xrp),
      assets: live([xrp]),
    }),
  });
  const words = (of: Plug, text: string) => asked(of, text, false)?.lines.map((l) => `${l.words}: ${l.text}`);
  const both = plug('9993', [order('sell', '0.95', '9993')], '0.65');
  it('a stop and a target end it on the way', () => {
    expect(title(both, 'what if xrp falls to 0.50')).toBe('If XRP falls 38%, you lose $1,498.95');
    expect(words(both, 'what if xrp falls to 0.50')).toContain('Your 9,993 XRP, sold at your stop loss at 0.6500: −$1,498.95');
    expect(title(both, 'what if xrp rises to 1')).toBe('If XRP rises 25%, you make $1,498.95');
    expect(words(both, 'what if xrp rises to 1')).toContain('Your 9,993 XRP, sold at your take profit at 0.9500: +$1,498.95');
  });
  it('a buy that waits is told with its condition, and where it isn’t reached that is told', () => {
    const waiting = plug(null, [order('buy', '0.65', '153')]);
    expect(title(waiting, 'what if xrp falls to 0.50')).toBe('If XRP falls 38%, you lose $22.95');
    expect(words(waiting, 'what if xrp falls to 0.50')).toContain('If your buy of 153 XRP at 0.6500 fills: −$22.95');
    expect(title(waiting, 'what if xrp falls to 0.70')).toBe('If XRP falls 13%, nothing changes for you');
    expect(words(waiting, 'what if xrp falls to 0.70')).toContain('Your buy at 0.6500: isn’t reached');
  });
  // Catches: "nothing changes for you" of a coin that only an idea of theirs holds, and a fall told without what the idea would lose (main, 31 Dec 2026).
  it('what an idea holds of it counts too, down to its stop, and not known is no nothing', () => {
    const ideas = (some: Partial<Also>, what?: 'copy'): Plug => {
      const spot = plug(null, []),
        coin = { ...xrp, markets: ['XRP-USDC', 'XRP-PERP'] },
        run = partial<AlsoRun>({
          id: 'r1',
          ...(what ? { coin: null, what } : { coin: 'XRP' }),
          state: 'running',
          holds: [{ side: 'long', size: '100', coin: 'XRP', stop: { at: '0.7', loss: '10.2' } }],
        });
      return {
        ...spot,
        quotes: live({ 'XRP-USDC': partial<Quote>({ mark: '0.8' }), 'XRP-PERP': partial<Quote>({ mark: '0.8' }) }),
        daily: partial<MarketsPart>({
          find: () => [partial<Found>({ asset: coin })],
          asset: () => live(coin),
          assets: live([coin]),
        }),
        also: live(partial<Also>({ ideas: [{ run, most: '10' }], ideasRead: 'all', ended: [], unread: [], ...some })),
      };
    };
    const one = ideas({});
    expect(title(one, 'what if xrp falls 10%')).toBe('If XRP falls 10%, you lose $8.00');
    expect(title(one, 'what if xrp falls to 0.50')).toBe('If XRP falls 38%, you lose $10.20');
    expect(words(one, 'what if xrp falls to 0.50')).toContain('Your idea, ends at its stop loss at 0.7000: −$10.20');
    expect(words(ideas({}, 'copy'), 'what if xrp falls to 0.50')).toContain('Your copied trader, ends at its stop loss at 0.7000: −$10.20');
    expect(title(one, 'what if everything falls 10%')).toContain('you lose $8.00');
    for (const ideasRead of ['reading', 'unread'] as const)
      expect(title(ideas({ ideas: [], ideasRead }), 'what if xrp falls 10%')).toBe('What that does to your XRP can’t be counted right now');
  });
  it('the digit zero is the word zero, and all of it is gone', () => {
    const bare = plug('9993', []);
    for (const line of ['what if xrp falls to 0', 'what if xrp falls to zero', 'what if xrp goes to $0', 'what if xrp falls 100%'])
      expect(title(bare, line)).toBe('If XRP goes to zero, you lose $7,994.40');
    expect(title(both, 'what if xrp falls to 0')).toBe('If XRP goes to zero, you lose $1,498.95');
  });
  it('a move of everything is answered for somebody who only owns coins', () => {
    expect(title(both, 'what if everything falls 30%')).toBe('If everything falls 30%, you lose $1,498.95');
    expect(words(both, 'what if everything falls 20%')).toContain('Hit their stop loss: XRP you own');
    // Another wallet of theirs isn't in the answer, so the answer says whose it is.
    const beside = { ...both, account: live(partial<Account>({ equity: '0', free: '0', here: '7994.40', everything: '20000.00' })) };
    expect(title(beside, 'what if everything falls 30%')).toBe('If everything falls 30%, the open wallet loses $1,498.95');
    // Catches: "Nothing happens to your money" while the wallet that isn't open has a trade on that very coin (2 Jan 2027).
    for (const line of ['what if everything falls 30%', 'what if xrp falls 10%'])
      expect(asked(beside, line, false)?.foot, line).toContain('Your other wallets aren’t counted here. This is only a look');
    expect(asked(both, 'what if xrp falls 10%', false)?.foot).toContain('Nothing happens to your money.');
    const other = {
      ...beside,
      money: partial<Money>({
        people: live([]),
        ways: live([]),
        moves: live([]),
        places: live([]),
        gaps: live([]),
        missing: live([]),
        elsewhere: live([
          {
            address: '0x9',
            ours: true,
            wallet: '8000',
            trading: '0',
            coins: [{ asset: 'XRP', where: 'wallet' as const, amount: '10000', value: '8000', cents: '8000' }],
          },
        ]),
      }),
    };
    expect(title(both, 'what if xrp falls to 0')).toBe('If XRP goes to zero, you lose $1,498.95');
    expect(title(other, 'what if xrp falls to 0')).toBe('If XRP goes to zero, the open wallet loses $1,498.95');
    expect(words(other, 'what if xrp falls to 0')).toContain('In your INTAFACED wallet, not counted: 10,000 XRP');
    expect(words(plug(null, [order('buy', '0.65', '153')]), 'what if everything falls 20%')).toContain(
      'Fill on the way: XRP coin, buy at 0.6500',
    );
  });
  // Catches: a cached or partial stop presented as a guaranteed sale of every coin.
  it('keeps unconfirmed coin protection, missing valuations and known zero distinct', () => {
    const risk = 'how much can i lose on xrp',
      p = plug('10', [], '0.65');
    const own = partial<Owned>({
      asset: 'XRP',
      market: 'XRP-USDC',
      size: '10',
      value: '8',
      cost: '0.6',
      stopsRead: 'known',
      stop: partial<Exit>({ trigger: '0.65', result: '0.49' }),
    });
    const answer = (owned: NonNullable<Plug['owned']>) => asked({ ...p, owned }, risk, false);
    for (const x of [staleRows([own]), live([{ ...own, stopsRead: 'unknown' as const }]), live([])]) {
      expect(answer(x)?.lines[0]?.text).toBe('its stop loss can’t be confirmed');
      expect(answer(x)?.title).not.toContain('has no stop loss');
    }
    expect(answer(live([{ ...own, stop: { ...own.stop!, covers: '0.5' } }]))?.lines[0]?.text).toBe('its stop loss doesn’t sell all of it');
    expect(answer(live([{ ...own, stop: null, failed: { stop: '0.65', words: '' } }]))?.lines[0]?.text).toContain('didn’t sell');
    expect(answer(live([{ ...own, value: null }]))?.lines[0]?.text).toContain('isn’t known');
    const wallet = (value: string | null) => partial<Holding>({ asset: 'XRP', amount: '1', where: 'wallet', value });
    const riskOn = (...rows: Holding[]) => asked({ ...p, holdings: live(rows) }, risk, false);
    expect(riskOn(wallet(null))?.lines[0]?.text).toBe('not known');
    const mixedValue = riskOn(wallet('1'), wallet(null));
    expect(mixedValue?.lines[0]?.text).toBe('$1.00 counted');
    expect(mixedValue?.lines[1]).toMatchObject({ words: 'Not counted, no price now', text: 'XRP' });
    expect(riskOn(wallet('0'))?.lines[0]?.text).toBe('$0.00');
    expect(answer(live([own]))?.lines[0]?.text).toBe('−$1.51');
    const transit = { ...wallet('3'), where: 'trading', onItsWay: true } as const;
    const inHand = { ...wallet('8'), where: 'trading', amount: '10' } as const;
    const mixed = asked({ ...p, holdings: live([transit, inHand]), owned: live([own]) }, risk, false);
    expect(mixed?.lines.map((x) => x.text)).toEqual(['−$1.51', '$3.00']);
    const split = {
      ...own,
      guards: [
        { price: '0.65', size: '4' },
        { price: '0.55', size: '6' },
      ],
    };
    expect(answer(live([split]))?.lines[0]?.text).toBe('−$2.10');
    expect(answer(live([split]))?.foot).toContain('before fees');
  });
  it('what can be lost begins with the stop of the coin', () => {
    expect(title(both, 'how much can i lose on xrp')).toBe('From now, your XRP can lose about $1,498.96 at its stop loss');
  });
  // Catches: "$52.56" over coins of $25.74 and $26.81, and "$50.73" over $25.45 and $25.29 (both seen on 31 Dec 2026, play money).
  it('what coins can lose at their stop losses is the sum of the lines under it, to the cent', () => {
    const lose = (...all: string[]) => {
      const each = all.map((ahead, i) => ({ asset: `C${i}`, ahead }));
      const said = asked(
        {
          ...plug(null, []),
          holdings: live(each.map(({ asset }) => partial<Holding>({ asset, where: 'trading', amount: '1', value: '500' }))),
          owned: live(
            each.map(({ asset, ahead }) =>
              partial<Owned>({
                asset,
                size: '1',
                value: '500',
                stopsRead: 'known',
                stop: partial<Exit>({ trigger: '1', ahead: `-${ahead}` }),
              }),
            ),
          ),
        },
        'what can i lose today',
        false,
      );
      return [/about (\S+) at/.exec(said?.title ?? '')?.[1], ...(said?.lines.map((l) => l.text) ?? [])];
    };
    expect(lose('25.744', '26.814')).toEqual(['$52.57', '−$25.75', '−$26.82']);
    expect(lose('25.445', '25.285')).toEqual(['$50.74', '−$25.45', '−$25.29']);
    // Each as on its own page, where a loss goes up to the next cent (#21962).
    // Those that share the last line are in it with the cents they would have alone.
    expect(lose(...Array<string>(8).fill('1.004'))).toEqual(['$8.08', ...Array<string>(5).fill('−$1.01'), '−$3.03']);
  });
});

// Catches: IEEE-754 float rounding ($1.00 instead of $1.01 on 1.005), float subtraction/negation precision loss, and scientific-notation carry stringification; types and lint allow Number(...).toFixed(2) and String(-Number(...)) on Dec strings.
it('rounds half-cent amounts half-up and keeps carry negation exact without scientific notation', () => {
  const results = partial<Results>({
      since: Date.UTC(2026, 0, 1),
      total: '1.005',
      closed: '0',
      openNow: '10000000000000001.005',
      openBefore: '10000000000000000',
      coins: '-1.005',
      funding: '-0.005',
      fees: '-0.004',
      won: 1,
      lost: 0,
    }),
    pos = partial<Position>({
      market: 'BTC-PERP',
      side: 'long',
      size: '1',
      mark: '50000',
      value: '50000',
      leverage: '5',
      profit: '0',
      paid: { fees: '1.005', funding: '0' },
      carry: { next: Date.now() + 3_600_000, amount: '-0.00000024', day: '-0.00000024' },
    }),
    plug: Plug = {
      ...plugWith('1.005', {}),
      positions: live([pos]),
      money: partial<Money>({ people: live([]), places: live([]), results: () => live(results) }),
    };

  expect(title(plug, 'how much btc do i have')).toBe('You own 0.00000012 BTC, worth $1.01');

  const ever = asked(plug, 'how much did i make all-time', false);
  expect(ever?.title).toMatch(/^You made \$1\.01 since /);
  expect(ever?.lines).toEqual(
    expect.arrayContaining([
      { words: 'Your open trades', text: '+$1.01', good: true },
      { words: 'Your coins', text: '−$1.01', good: false },
      { words: 'Funding', text: '−$0.01', good: false },
      { words: 'Fees', text: '$0.00' },
    ]),
  );

  const cost = asked(plug, 'what did my btc trade cost me', false);
  expect(cost?.title).toBe('Your BTC long has cost you $1.01 so far');
  expect(cost?.lines).toEqual([
    { words: 'Fees', text: '−$1.01', good: false },
    { words: 'Funding', text: '$0.00' },
    { words: 'Funding in a day, at the rate of now', text: '$0.00' },
  ]);

  expect(neg('0.00000024')).toBe('-0.00000024');
  expect(isDec(neg('0.00000024'))).toBe(true);

  const carryHtml = (carry: string): string =>
    renderToStaticMarkup(
      createElement(
        HouseIs.Provider,
        {
          value: partial<House>({
            plug: {
              ...plug,
              daily: partial<MarketsPart>({
                ...plug.daily,
                board: live(partial<Board>({ groups: [], rows: { BTC: partial<Figures>({ carry }) } })),
                facts: () => live({ alike: [], against: [], usual: [], best: null, worst: null }),
              }),
            },
          }),
        },
        createElement(Moves, { a: asset, bare: true }),
      ),
    );
  expect(carryHtml('0.00000024')).toContain('$0.00');
  expect(carryHtml('0.00000024')).not.toContain('e-');
  expect(carryHtml('-9007199254740993')).toContain('+$9,007,199,254,740,993.00');
});

// Catches: a payment without an answer listed as paid, above a shortcut to send the same money again.
it('answers about a person from completed payments and opens an unanswered one to check it', () => {
  const paid = { ...month.left[0]!, destination: '0xmara', amount: '100.005' };
  const waiting: Left = { ...paid, nonce: '8', status: 'pending', unanswered: true, amount: '25' };
  const activity =
    (coming: string[] = []) =>
    () =>
      Object.assign(live(partial<Activity>({ gaps: [], coming })), { older: async () => false });
  const history = (...left: Left[]) => {
    const moved = movedOf({ ...emptyLists, left });
    return {
      activity: activity(),
      people: live(peopleOf(moved, new Map([[paid.destination, 'Mara']]))),
      moves: live(movesOf(moved, NOW)),
    };
  };
  const plug = (money: Partial<Money>) => ({ ...plugWith('1', {}), money: partial<Money>(money) });
  const ask = (money: Partial<Money>) => asked(plug(money), 'What did I send Mara?', false);
  const both = history(paid, waiting, { ...paid, nonce: '9', status: 'failed' });
  const answer = ask(both);
  expect(answer?.title).toBe('You sent Mara money once');
  expect(answer?.lines[0]).toMatchObject({ words: 'Unconfirmed', text: '$24.00' });
  expect(answer?.lines.map((line) => line.text)).toEqual(['$24.00', '$99.005']);
  expect(answer?.page?.[1]).toEqual({ k: 'move', id: 'withdrawal:8' });
  expect(ask(history(waiting))?.title).toContain('No confirmed payments');
  for (const money of [
    { ...both, moves: staleRows([]) },
    { ...history(), moves: history(paid).moves },
    { ...history(paid), moves: history(waiting).moves },
    { ...history(), activity: activity(['Your withdrawals couldn’t be read']) },
  ])
    expect(ask(money)?.foot).toContain('incomplete');
  const later = ask({ ...history(paid), moves: history(waiting).moves });
  expect(later?.page?.[1]).toEqual({ k: 'move', id: 'withdrawal:8' });
  const unknown = passed('out', 'XYZ', '2', 1, hash('a'), { sure: false, with: paid.destination });
  const mixed = ask({ ...both, moves: live(movesOf(movedOf({ ...emptyLists, left: [paid], passed: [unknown] }), NOW)) });
  expect(mixed?.lines.map((l) => l.text)).toContain('$99.005');
  expect(mixed?.foot).toContain('incomplete');
  const many = history(waiting, { ...waiting, nonce: '10' });
  const who = asked(plug(many), 'who did i pay', false);
  expect(who?.lines[1]).toMatchObject({ words: 'Other payments to check', text: '1' });
  expect(who?.page?.[1].k).toBe('move');
  expect(title(plug({ people: staleRows([]) }), 'who did i pay')).toContain('being checked');
});

// Catches: seven trades going into leverage, but only six appearing, with their values truncated to whole dollars.
it('accounts for every trade and person when an answer has room for six rows', () => {
  const positions = Array.from({ length: 7 }, (_, i) =>
      partial<Position>({ market: `TEST${i}-PERP`, value: '10.99', profit: '0', side: 'long', leverage: String(i + 1) }),
    ),
    people = positions.map(({ market }) => ({ id: market, opens: null, name: market, address: market, times: 1, lastSent: null })),
    plug = { ...plugWith('1', {}), positions: live(positions), money: partial<Money>({ people: live(people), places: live([]) }) };
  const lines = asked(plug, 'my leverage', false)?.lines;
  expect(lines).toHaveLength(6);
  expect(lines?.[0]).toMatchObject({ words: expect.stringContaining('$10.99'), text: '7×' });
  expect(lines?.at(-1)).toMatchObject({ words: '2 more trades', text: '$21.98' });
  expect(asked(plug, 'who did i pay', false)?.lines.at(-1)?.words).toBe('2 more people');
});

describe('the last trade in one coin', () => {
  const HOUR = 3_600_000,
    now = Date.now(),
    of = (base: string, name: string) => ({
      market: partial<Market>({ ...BTC, id: `${base}-PERP`, base, name }),
      asset: partial<Asset>({ ...asset, id: base, symbol: base, name, main: `${base}-PERP`, markets: [`${base}-PERP`] }),
    }),
    all = [of('BTC', 'Bitcoin'), of('SOL', 'Solana'), of('ETH', 'Ethereum'), of('NEAR', 'Near')],
    ended = (id: string, base: string, hours: number, result: string) =>
      partial<Trade>({
        id,
        market: `${base}-PERP`,
        side: 'long',
        result,
        openedAt: now - (hours + 2) * HOUR,
        closedAt: now - hours * HOUR,
      }),
    // As they never come: the newest in a coin isn't the first of the list.
    trades = [ended('b', 'BTC', 1, '-3.21'), ended('s1', 'SOL', 9, '99'), ended('s2', 'SOL', 5, '12.34'), ended('n', 'NEAR', 7, '7.77')],
    solOpen = partial<Position>({ market: 'SOL-PERP', side: 'short', size: '1', value: '150', profit: '4.5', leverage: '2' });
  const plugOf = (money: Partial<Money>, more: Partial<Plug> = {}): Plug => ({
    ...plugWith('1', {}),
    markets: live(all.map((x) => x.market)),
    holdings: live([]),
    daily: partial<MarketsPart>({
      find: () => [],
      asset: (id: string) => live(all.find((x) => x.asset.id === id || x.market.id === id)?.asset ?? null) as never,
      assets: live(all.map((x) => x.asset)),
    }),
    money: partial<Money>({ people: live([]), ways: live([]), trades: live(trades), untold: live([]), cut: live(false), ...money }),
    ...more,
  });
  const texts = (p: Plug, text: string): string => {
    const x = asked(p, text, false);
    return [x?.title, ...(x?.lines ?? []).map((l) => `${l.words}: ${l.text}`), x?.page?.[0], x?.foot].join(' | ');
  };

  // Catches: "my last SOL trade" answered with the price of Solana, or with the sum of all trades in it (#19840).
  it.each([
    'my last SOL trade',
    'my last sol trade?',
    'how did my SOL trade go',
    'how did my last SOL trade go',
    'what was my last closed solana trade',
    'last trade in Solana',
    'mein letzter SOL-Trade',
    'Wie lief mein letzter SOL-Trade?',
    'mein letzter Trade in Solana',
  ])('“%s” is the newest closed one in that coin', (text) => {
    const said = texts(plugOf({}), text);
    expect(said).toContain('Your last trade: SOL long, +$12.34 | Closed: ');
    expect(said).toContain('Held: 2 h | It made: +$12.34 | Open Activity | Fees and funding inside.');
    expect(said).not.toContain('99');
  });
  it('takes the coin that was named, also one that is called like a word', () => {
    expect(title(plugOf({}), 'last trade in bitcoin')).toBe('Your last trade: BTC long, −$3.21');
    expect(title(plugOf({}), 'my last NEAR trade')).toBe('Your last trade: NEAR long, +$7.77');
  });
  it('leaves every other sentence as it was', () => {
    for (const text of ['how did my last trade go', 'my last trade'])
      expect(title(plugOf({}), text)).toBe('Your last trade: BTC long, −$3.21');
    for (const text of ['SOL', 'my last losing trade', 'last trade on monday', 'how did my SOL trades go', 'close my last SOL trade'])
      expect(title(plugOf({}), text), text).not.toContain('Your last trade');
  });
  // Catches: "no closed trade" from a list that isn't there, is old or was cut off.
  it('says that there is none only from the whole list', () => {
    const none = 'You have no closed ETH trade',
      ask = 'my last ETH trade';
    expect(title(plugOf({}), ask)).toBe(none);
    expect(title(plugOf({ trades: { ...live([]), read: () => ({ is: 'loading' }) } }), ask)).toBe('Your ended trades are still being read');
    expect(title(plugOf({ trades: { ...live([]), read: () => ({ is: 'unknown', why: 'x' }) } as never }), ask)).toBe(
      'Your ended trades can’t be read right now',
    );
    expect(title(plugOf({ trades: staleRows(trades) }), ask)).toBe('Your ended trades are being checked');
    expect(title(plugOf({ cut: live(true) }), ask)).toBe('No closed ETH trade of yours is listed now');
    expect(title(plugOf({ untold: live([{ market: 'ETH-PERP', at: now }]) }), ask)).toBe('How your last ETH trade went isn’t known');
    expect(title(plugOf({ untold: live([{ market: 'BTC-PERP', at: now }]) }), ask)).toBe(none);
    const { money: _, ...listed } = plugOf({}, { trades: live(trades) });
    expect(title(listed, ask)).toBe('No ETH trade from the last 7 days is closed');
  });
  // Catches: an older trade called the last one, while the exchange doesn't list the newer one in full.
  it('calls no older trade the last one', () => {
    const said = texts(plugOf({ untold: live([{ market: 'SOL-PERP', at: now - HOUR }]) }), 'my last SOL trade');
    expect(said).toContain('How your last SOL trade went isn’t known | The one before, closed ');
    expect(title(plugOf({ untold: live([{ market: 'SOL-PERP', at: now - 8 * HOUR }]) }), 'my last SOL trade')).toContain('+$12.34');
  });
  it('names an open one as open', () => {
    const open = { positions: live([solOpen]) };
    expect(texts(plugOf({}, open), 'my last SOL trade')).toContain('It made: +$12.34 | Your short, still open: +$4.50');
    expect(texts(plugOf({ trades: live([]) }, open), 'my last SOL trade')).toContain(
      'You have no closed SOL trade | Your short, still open: +$4.50',
    );
    const dark = { positions: { ...live([]), read: () => ({ is: 'loading' }) } } as Partial<Plug>;
    expect(texts(plugOf({}, dark), 'my last ETH trade')).toContain('Whether one is open: not known now');
  });
});

describe('when one coin was bought or sold', () => {
  const NOON = new Date(new Date().setHours(12, 0, 0, 0)).getTime(),
    clock = (at: number) => new Date(at).toTimeString().slice(0, 5),
    of = (base: string, name: string, markets = [`${base}-PERP`]) => ({
      market: partial<Market>({ ...BTC, id: `${base}-PERP`, base, name }),
      asset: partial<Asset>({ ...asset, id: base, symbol: base, name, main: `${base}-PERP`, markets }),
    }),
    all = [of('SOL', 'Solana', ['SOL-PERP', 'SOL-USDC']), of('ETH', 'Ethereum'), of('NEAR', 'Near')],
    did = (market: string, way: string, at: number, more: string) =>
      partial<Line>({ id: `${market}${at}`, at, what: 'trade', words: `${market} ${way}`, more, market }),
    lines = [
      did('SOL-PERP', 'sold', NOON - 60_000, '1 at 151'),
      did('SOL-PERP', 'bought', NOON - 120_000, '5.96 at 150.01'),
      did('SOL-USDC', 'bought', NOON - 180_000, '2 at 149'),
      did('NEAR-PERP', 'sold', NOON - 3 * 86_400_000, '1200 at 2.5'),
    ];
  const plugOf = (rest: Partial<Activity> = {}, money: Partial<Money> = {}): Plug => ({
    ...plugWith('1', {}),
    // The words "buy sol" are an order to the line that reads them.
    say: () => partial<Said>({ parts: [], draft: null, problems: [], next: [] }),
    markets: live(all.map((x) => x.market)),
    holdings: live([]),
    positions: live([]),
    daily: partial<MarketsPart>({
      find: () => [],
      asset: (id: string) => live(all.find((x) => x.asset.id === id || x.market.id === id)?.asset ?? null) as never,
      assets: live(all.map((x) => x.asset)),
    }),
    money: partial<Money>({
      people: live([]),
      ways: live([]),
      cut: live(false),
      gaps: live([]),
      activity: (ask) => ({
        ...live(
          partial<Activity>({
            lines: lines.filter((l) => l.market === ask?.market && l.words.includes(ask?.text ?? '')),
            sums: partial<Sums>({}),
            gaps: [],
            more: false,
            ...rest,
          }),
        ),
        older: () => Promise.resolve(false),
      }),
      ...money,
    }),
  });
  const reading = (now: Known<Activity>): Partial<Money> => ({
    activity: () => ({ read: () => now, watch: () => () => undefined, older: () => Promise.resolve(false) }),
  });

  // Catches: "I don’t understand that question" for the purchase that Activity lists (#19850).
  it.each([
    ['when did I buy SOL', `SOL bought 5.96 at 150.01, ${clock(NOON - 120_000)}`],
    ['When did I last buy solana?', `SOL bought 5.96 at 150.01, ${clock(NOON - 120_000)}`],
    ['at what price did I buy SOL', `SOL bought 5.96 at 150.01, ${clock(NOON - 120_000)}`],
    ['wann habe ich SOL gekauft', `SOL bought 5.96 at 150.01, ${clock(NOON - 120_000)}`],
    ['when did I sell SOL', `SOL sold 1 at 151, ${clock(NOON - 60_000)}`],
    ['wann habe ich Solana verkauft?', `SOL sold 1 at 151, ${clock(NOON - 60_000)}`],
    ['when did I sell ETH', 'You haven’t sold ETH here'],
    ['when did I buy near', 'You haven’t bought NEAR here'],
  ])('“%s” is %s', (text, words) => {
    const said = asked(plugOf(), text, false);
    expect(said?.title).toBe(words);
    expect(said?.page).toEqual(['Open Activity', { k: 'activity' }]);
    expect(said?.foot).toBe('');
  });
  it('names the day when it wasn’t today, and the year when it was another one', () => {
    expect(title(plugOf(), 'when did I sell NEAR')).toMatch(/^NEAR sold 1,200 at 2\.5, \d{1,2} \p{L}+( \d{4})?, 12:00$/u);
    const old = did('ETH-PERP', 'bought', new Date(2021, 4, 3, 9, 5).getTime(), '1 at 2900');
    expect(title(plugOf({ lines: [old] }), 'when did I buy ETH')).toBe('ETH bought 1 at 2,900, 3 May 2021, 09:05');
  });
  // Catches: "You haven’t sold ETH here" from a list that isn't there, is old, or has a part missing.
  it('says that there is none only from the whole list', () => {
    const ask = 'when did I sell ETH',
      none = partial<Activity>({ lines: [], sums: partial<Sums>({}), gaps: [], more: false });
    expect(title(plugOf({}, reading({ is: 'loading' })), ask)).toBe('Your trades are still being read');
    expect(title(plugOf({}, reading({ is: 'unknown', why: 'x' } as Known<Activity>)), ask)).toBe('Your trades can’t be read right now');
    expect(title(plugOf({}, reading({ is: 'old', value: none, at: 0 } as Known<Activity>)), ask)).toBe('Your trades are being checked');
    expect(title(plugOf({ sums: null }), ask)).toBe('Whether you sold ETH here isn’t known now');
    expect(title(plugOf({ coming: ['Older trades are still being read'] }), ask)).toBe('Whether you sold ETH here isn’t known now');
    expect(title(plugOf({}, { cut: live(true) }), ask)).toBe('No sale of ETH is listed now');
    expect(asked(plugOf({ sums: null }), 'when did I buy SOL', false)?.foot).toContain('a newer one may be missing');
  });
  it('leaves orders and other questions as they were', () => {
    for (const text of [
      'buy SOL',
      'sell SOL',
      'buy 200 of sol',
      'my last SOL trade',
      'when should I buy SOL',
      'when did I buy SOL and ETH',
    ])
      expect(title(plugOf(), text) ?? '', text).not.toMatch(/ (?:bought|sold) \d|haven’t/);
    // This one has no market to own it in, so its form is the long.
    expect(formsOf(plugOf(), 'buy SOL')[0]).toMatchObject({ deed: 'long', asset: { id: 'SOL' } });
    expect(title(plugOf({}, { trades: live([]), untold: live([]) }), 'my last SOL trade')).toBe('You have no closed SOL trade');
  });
});

// Catches: "1 losing trade, −$210.00 together" told as of now, long after the connection went.
it('dates what open trades made when they were read last, and is of now again after', () => {
  const rows = [
      partial<Position>({ market: 'BTC-PERP', side: 'long', leverage: '5', profit: '-210', value: '5000' }),
      partial<Position>({ market: 'BTC-PERP', side: 'short', leverage: '2', profit: '40', value: '100' }),
    ],
    at = new Date(2026, 11, 24, 14, 30).getTime(),
    base = plugWith('1', {}),
    fresh: Plug = { ...base, positions: live(rows) },
    old: Plug = { ...base, positions: { ...live(rows), read: () => ({ is: 'old', value: rows, at }) } };
  for (const [ask, sum] of [
    ['Which trades lose money', '1 losing trade, −$210.00 together'],
    ['my winning trades', '1 winning trade, +$40.00 together'],
    ['open trades', '2 open trades, −$170.00 together'],
  ] as const) {
    expect(title(fresh, ask), ask).toBe(sum);
    const then = asked(old, ask, false)!;
    expect(then.title, ask).toMatch(/^Your trades (at 14:30|on 24 Dec): /);
    expect(then.title, ask).toContain(sum);
    expect(JSON.stringify(then), ask).toContain('can’t be confirmed');
    expect(JSON.stringify(asked(fresh, ask, false)), ask).not.toContain('can’t be confirmed');
  }
});

// Catches: "what is a trailing stop" answered with how the person's own trades stand, or with no way to the page that explains it.
it('answers a question about a word with the word, and leads to its page', async () => {
  const plug = plugWith('1', {});
  await bringManual();
  expect(asked(plug, 'what is a trailing stop', false)).toMatchObject({ manual: 'stop-loss', title: 'Stop loss and trailing stop' });
  expect(asked(plug, 'what is leverage?', false)).toMatchObject({ manual: 'leverage' });
  expect(asked(plug, 'what is my leverage', false)?.manual).toBeUndefined();
});

// Catches: "No order waits" with "The same for everybody" under it, where it was read from the person's own account.
it('says that an empty list of theirs is from their own account', () => {
  const plug: Plug = { ...plugWith(null, {}), daily: partial<MarketsPart>({ alerts: live({ list: [] }) as never }) },
    foot = (line: string) => footOf(asked(plug, line, false)!);
  expect(title(plug, 'my orders')).toBe('No order waits');
  expect(title(plug, 'my alerts')).toBe('No alert waits');
  for (const line of ['my orders', 'my alerts']) expect(foot(line), line).toBe('From your own account, as it is now.');
  expect(foot('what is leverage?')).toBe('The same for everybody.');
});

// Catches: Search denying orders shown on Home, or treating an unread schedule or missing progress as zero.
it('answers both open lists with the exchange’s TWAPs alongside ordinary orders', () => {
  const plug = plugWith(null, {});
  const row = { id: 'a', market: BTC.id, side: 'sell', size: '0.5', filled: '0.2', ends: null, startsAt: null, closesOnly: false } as const;
  const waiting = { ...row, id: 'b', startsAt: { above: true, price: '51000' }, closesOnly: true, filled: null };
  const order = partial<Order>({ market: BTC.id, role: 'entry', side: 'buy', price: '48500', size: '1', filled: '0' });
  for (const t of ['my orders', 'what do i have open']) {
    const view = (change: Partial<Plug>) => asked({ ...plug, ...change }, t, false)!;
    expect(view({ overTime: live([row]) }).title).toContain('1 order');
    const last = view({ overTime: staleRows([row]) });
    expect(last.foot).toContain('TWAP orders are being checked');
    expect(last.title).not.toContain('1 order');
    expect(last.lines).toEqual([]);
    const all = view({ overTime: live([row, waiting]), orders: live([order, { ...order, role: 'stop' }]) });
    expect(all.title).toContain('3 orders');
    expect(all.lines).toHaveLength(3);
    const text = all.lines.map((x) => x.words + ' ' + x.text).join(' ');
    for (const part of ['Buy 1 BTC', 'Sell BTC TWAP', '0.3 left', 'filled unknown', 'above 51,000', 'Reduce only'])
      expect(text).toContain(part);
    for (const state of ['loading', 'unknown', 'old'] as const) {
      const overTime: Plug['overTime'] = state === 'old' ? staleRows([]) : { ...live([]), read: () => ({ is: state, why: 'TEST' }) };
      const answer = view({ overTime });
      expect(answer.title).not.toMatch(/No order waits|Nothing of yours is open/);
      expect(answer.foot).toContain('TWAP');
      expect(view({ overTime, orders: live([order]) }).lines[0]?.words).toContain('Buy 1 BTC');
    }
    for (const hidden of [{ borrowed: {} as never }, { replayAt: 1 }]) {
      expect(view({ ...hidden, overTime: live([row]) }).lines).toEqual([]);
    }
  }
  expect(title({ ...plug, orders: live([order]), overTime: live([]) }, 'my orders')).toBe('1 order waits for a price');
});

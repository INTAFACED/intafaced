/** "How much do I have" gets the total that stands on Home, and never a part of it. */
import { expect, it, vi } from 'vitest';
import { written } from '../../live/money/cents.ts';
import { haveOf, type Seen, type Trading } from '../../live/money/have.ts';
import type { Account, Holding, Known, Live, Market, Plug } from '../../plug.ts';
import type { Gap } from '../../plug/money.ts';
import { cash } from '../../ui/columns/figure.ts';
import { totalOf } from '../total.ts';
import { cover } from '../veil.ts';
import { Command } from './command.ts';

const partial = <T>(one: Partial<T>): T => one as T,
  as = <T>(known: Known<T>): Live<T> => ({ read: () => known, watch: () => () => undefined }),
  live = <T>(value: T): Live<T> => as({ is: 'known', value, at: 0 });
const ETH = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', name: 'Ethereum', kind: 'perp', group: 'crypto', open: true });
const coin = (asset: string, amount: string) => ({ asset, amount, sure: true }),
  unread = { missing: 'unread', why: 'offline' } as const,
  network = (coins: Seen['wallet'][number]['coins']) => ({ chainId: 1, name: 'Arbitrum', coins, unread: [], gas: null });

/** What the app's own engine makes of $6,996.92 in trading, and of $2,999 and 0.001 ETH in the wallet. */
function plugOf(wallet: Seen['wallet'][number]['coins'], more: Partial<Plug> = {}, trading: Partial<Trading> = {}): Plug {
  const read = haveOf(
    {
      address: '0x1',
      exchange: 'The exchange',
      trading: {
        value: { coins: [coin('USDC', '6996.9183')], leaves: '0', stays: false, apart: [], positions: [], orders: [], ...trading },
        at: 0,
      },
      wallet: [network(wallet)],
      spending: null,
      between: { value: [], at: 0 },
      price: (x) => ({ ETH: '3000', USDC: '1' })[x] ?? null,
      change: () => null,
      name: () => null,
    },
    0,
  );
  const have = { ...read, ...written(read) };
  return partial<Plug>({
    mode: 'test',
    lines: partial<NonNullable<Plug['lines']>>({ on: true, now: live(null) }),
    who: live({ as: 'person', name: null, blocked: null }),
    markets: live([ETH]),
    positions: live([]),
    orders: live([]),
    dangers: live([]),
    quotes: live({}),
    watchlist: { ...live([]), set: () => undefined },
    account: live(partial<Account>({ equity: '6996.9183', ...(have.everything === null ? {} : { everything: have.everything }) })),
    holdings: live(have.holdings),
    money: partial<NonNullable<Plug['money']>>({
      gaps: live(have.gaps),
      places: live(have.places),
      moves: live([]),
      ways: live([]),
      people: live([]),
    }),
    quote: () => as({ is: 'loading' }),
    ...more,
  });
}
const both = { value: [coin('USDC', '2999'), coin('ETH', '0.001')], at: 0 };
/** The figure under "Everything you have", as the laptop and the phone write it. */
const home = (p: Plug): string => {
  const read = (p.seen ?? p).account.read();
  return cash('value' in read ? totalOf(read.value) : null);
};
function ask(plug: Plug, question: string): string {
  const box = new Command(plug, { here: () => ETH.id, open: () => undefined });
  box.open(question);
  const { rows } = box.read();
  box.close();
  expect(rows[0]?.id, question).toBe('question');
  return rows[0]!.title;
}

// Catches: "Your trading account is worth $6,996.92." to somebody who has $9,998.92 (#19833).
it.each(['how much do I have', 'how much money do I have', 'what am I worth', "what's my balance", 'How much do I have?'])(
  'answers "%s" with the total on Home and where it lies',
  (question) => {
    const plug = plugOf(both);
    expect(home(plug)).toBe('$9,998.92');
    expect(ask(plug, question)).toBe(
      `You have ${home(plug)}. That is $6,996.92 in dollars in trading, $2,999.00 in dollars in your wallet and $3.00 in ETH.`,
    );
  },
);
it('answers in German too', () => {
  expect(ask(plugOf(both), 'wie viel habe ich')).toBe(
    'Du hast 9.998,92 USD. Das sind 6.996,92 USD als Dollar im Handel, 2.999,00 USD als Dollar in deiner Wallet und 3,00 USD in ETH.',
  );
});
// Catches: "Deine anderen Wallets sind nicht mitgezählt" under a total that counts them, and an amount without its dollar sign (review of #23057).
it('says what of the total lies in a wallet that isn’t open, in both languages', () => {
  const plug = plugOf(both);
  const others = [
    { address: '0x1234567890abcdef', ours: true, wallet: '1001.55', trading: '10000' },
    { address: '0x9234567890abcdef', ours: false, wallet: null, trading: null },
  ];
  const beside = { ...plug, money: { ...plug.money!, elsewhere: live(others) } };
  expect(ask(beside, 'how much do I have')).toContain(
    '$1,001.55 of the total is in your INTAFACED wallet and $10,000.00 in its trading account. Your wallet 0x9234…cdef couldn’t be read and isn’t counted here',
  );
  expect(ask(beside, 'wie viel habe ich')).toContain(
    'Davon sind 1.001,55 USD in deiner INTAFACED-Wallet und 10.000,00 USD im Handelskonto deiner INTAFACED-Wallet. Deine Wallet 0x9234…cdef konnte nicht gelesen werden und ist hier nicht mitgezählt',
  );
});
// Catches: "$8,623.81 in dollars in trading" beside $8,644.31 on Home, and no word of the $20.50 that is owed (#22932).
it('names what is borrowed as a part of its own, so that the parts come to the total', () => {
  const owing = (lies: string, owed: string) =>
    plugOf({ value: [], at: 0 }, {}, { coins: [coin('USDC', lies), coin('ETH', '1')], leaves: lies, owed });
  const plug = owing('8644.31', '20.5');
  expect(home(plug)).toBe('$11,623.81');
  expect(ask(plug, 'how much do I have')).toBe(
    'You have $11,623.81. That is $8,644.31 in dollars in trading and $3,000.00 in ETH, less $20.50 borrowed.',
  );
  expect(ask(plug, 'wie viel habe ich')).toBe(
    'Du hast 11.623,81 USD. Das sind 8.644,31 USD als Dollar im Handel und 3.000,00 USD in ETH, abzüglich 20,50 USD geliehen.',
  );
  // As much borrowed as lies there: both are said, though together they are nothing.
  expect(ask(owing('200', '200'), 'how much do I have')).toBe(
    'You have $3,000.00. That is $200.00 in dollars in trading and $3,000.00 in ETH, less $200.00 borrowed.',
  );
});
it.each(['what is my trading account worth', 'how much is in trading', 'how much money is in trading'])('keeps "%s"', (question) => {
  expect(ask(plugOf(both), question)).toBe('Your trading account is worth $6,996.92.');
});

// Catches: the part that could be read told as all they have.
it('says that a part is missing while the wallet isn’t read', () => {
  const plug = plugOf(unread);
  const said = ask(plug, 'how much do I have');
  expect(said).toBe(
    `What could be read: ${home(plug)}. That is $6,996.92 in dollars in trading. Your wallet on Arbitrum couldn’t be read.`,
  );
  // It was read before: Home has the last whole total, with its time.
  const at = new Date(2026, 11, 28, 14, 30).getTime(),
    now = vi.spyOn(Date, 'now').mockReturnValue(at + 600_000),
    account = partial<Account>({ equity: '6996.9183' }),
    last = as<Account>({ is: 'old', value: { ...account, everything: '9998.92' }, at }),
    silent = { ...plug, account: live(account), seen: { account: last, holdings: plug.holdings } };
  expect(ask(silent, 'how much do I have')).toBe(`What you had at 14:30: ${home(silent)}. Your wallet on Arbitrum couldn’t be read.`);
  // A place was missing in that one too.
  const some = {
    ...silent,
    seen: { ...silent.seen, account: as<Account>({ is: 'old', value: { ...account, everything: '6996.92', part: true }, at }) },
  };
  expect(ask(some, 'how much do I have')).toBe(`What could be read at 14:30: ${home(some)}. Your wallet on Arbitrum couldn’t be read.`);
  expect(ask(some, 'wie viel habe ich')).toMatch(/^Was um 14:30 gelesen werden konnte: /);
  now.mockRestore();
  // Nobody ever had a total: trading alone never stands as one, and while the rest is on its way there is no answer yet.
  expect(ask({ ...plug, account: live(account) }, 'how much do I have')).toBe('You have $6,996.92 in trading. The rest isn’t known now.');
  expect(ask({ ...plug, account: live(account), holdings: as({ is: 'loading' }) }, 'how much do I have')).toBe('Reading your account…');
});
it('names a coin without a price, and what more there is than fits a sentence', () => {
  const held = (asset: string, value: string | null): Holding => partial<Holding>({ asset, amount: '1', value, where: 'trading' });
  const plug = {
    ...plugOf(both),
    account: live(partial<Account>({ equity: '15', everything: '15' })),
    holdings: live([held('A', '1'), held('B', '5'), held('C', '4'), held('D', '3'), held('E', '2'), held('F', null)]),
  };
  expect(ask(plug, 'how much do I have')).toBe(
    'You have $15.00. That is $5.00 in B, $4.00 in C, $3.00 in D and the rest in 2 other coins. F has no price now and isn’t counted.',
  );
});
it('says no amount once amounts are hidden', () => {
  for (const question of ['how much do I have', 'wie viel habe ich']) expect(cover(ask(plugOf(both), question))).not.toMatch(/\d/);
  const gap = partial<Gap>({ id: 'wallet-1', where: 'wallet', words: 'Your wallet on Base couldn’t be read', asset: null });
  const plug = plugOf(both);
  expect(cover(ask({ ...plug, money: { ...plug.money!, gaps: live([gap]) } }, 'how much do I have'))).not.toMatch(/\d/);
});

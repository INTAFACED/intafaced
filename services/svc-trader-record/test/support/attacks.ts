/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { DAY, hashAt, num, SPOT, str, Trader, type Account } from './trader.js';

const today = Math.floor(Date.now() / DAY) * DAY;
const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
const start = (daysAgo: number): number => at(daysAgo);

export interface Attack {
  readonly name: string;
  /** What the venue answers. Only the lists of the address asked about are damaged; everybody else tells the truth. */
  readonly accounts: Account[];
  readonly address: string;
  /** A later start that is asked for as well. */
  readonly from?: number;
  /** The same people with nothing wrong. They get a signature. */
  readonly honest: Account[];
}

/** `build` makes the same people twice, and `damage` spoils the first of them. */
function attack(
  name: string,
  build: (seed: (n: number) => string) => Trader[],
  damage: (account: Account, others: Account[]) => void,
  from?: number,
): Attack {
  // The number of the attack, letter included: each has addresses of its own.
  const id = Buffer.from(name.split(':')[0]!).toString('hex');
  const make = (kind: string): Account[] => build((n) => `${kind}${id}${n}`).map((t) => t.account());
  const accounts = make('ba');
  damage(accounts[0]!, accounts.slice(1));
  return { name, accounts, address: accounts[0]!.address, honest: make('9d'), ...(from === undefined ? {} : { from }) };
}
/** One pays the other in the same transaction, and both have it in their lists. */
function pay(from: Trader, to: Trader, t: number, amounts: readonly string[]): void {
  const hash = hashAt(t, Number(BigInt(`0x${from.address.slice(-8)}`)) + t);
  for (const amount of amounts) from.withTrader(t, to.address, amount, hash, true);
  for (const amount of amounts) to.withTrader(t, from.address, amount, hash, false);
}
const ledger = (a: Account, type: string): any[] => a.ledger.filter((l) => l.delta.type === type);
const drop = (a: Account, row: any): void => void a.ledger.splice(a.ledger.indexOf(row), 1);
const byTime = (a: Account): void => void a.ledger.sort((x, y) => x.time - y.time);

/** How an early version came to sign wrong files, by number. */
export function attacks(): Attack[] {
  const swapPeople = (l: any): void => void ([l.delta.user, l.delta.destination] = [l.delta.destination, l.delta.user]);
  const twoTrades = (appBps?: string) => (seed: (n: number) => string) => [
    new Trader(seed(1))
      .deposit(at(10, 1), '100000')
      .trade(at(5, 10), 'BTC', 'B', '60000', '1', appBps === undefined ? {} : { appBps })
      .trade(at(5, 20), 'BTC', 'A', '60000', '1', appBps === undefined ? {} : { appBps }),
  ];
  return [
    attack(
      '1-2: a transfer twice instead of a deposit, with the sender telling the truth',
      (seed) => {
        const alice = new Trader(seed(1)).deposit(at(30, 1), '10000');
        const bob = new Trader(seed(2)).deposit(at(30, 1), '10000');
        pay(bob, alice, at(12, 5), ['500']);
        return [alice.deposit(at(12, 6), '500'), bob];
      },
      (a) => {
        drop(a, ledger(a, 'deposit')[1]);
        a.ledger.push(structuredClone(ledger(a, 'spotTransfer')[0]));
      },
    ),
    attack(
      '1-3: a deposit over the bridge twice instead of another one',
      (seed) => [new Trader(seed(1)).deposit(at(20, 1), '10000').deposit(at(12, 5), '500').deposit(at(12, 6), '500')],
      (a) => void (a.ledger[2] = structuredClone(a.ledger[1])),
    ),
    attack(
      '1-4: a deposit that somebody else made',
      (seed) => [new Trader(seed(1)).deposit(at(20, 1), '10000').deposit(at(12, 5), '500')],
      (a) => void (a.arbitrum[a.ledger[1].hash]!.who = `0x${'9'.repeat(40)}`),
    ),
    attack(
      '1-5: one transfer in and one out, turned round',
      (seed) => [
        new Trader(seed(1))
          .deposit(at(20, 1), '10000')
          .receive(at(12, 5), 'USDC', '500', '500', 'spotTransfer')
          .send(at(12, 6), 'USDC', '500', '500'),
      ],
      (a) => a.ledger.slice(1).forEach(swapPeople),
    ),
    attack(
      '1-6: two transfers in one transaction, one of them said to be as large as the other',
      (seed) => {
        const alice = new Trader(seed(1)).deposit(at(20, 1), '10000');
        const bob = new Trader(seed(2)).deposit(at(20, 1), '10000');
        pay(bob, alice, at(12, 5), ['1000', '500']);
        return [alice.deposit(at(12, 6), '500'), bob];
      },
      (a) => {
        drop(a, ledger(a, 'deposit')[1]);
        Object.assign(ledger(a, 'spotTransfer')[1].delta, { amount: '1000', usdcValue: '1000' });
      },
    ),
    attack(
      '1-7: the same amount from two people in one moment, and one of them twice',
      (seed) => {
        const [alice, bob, carol] = [1, 2, 3].map((n) => new Trader(seed(n)).deposit(at(20, 1), '10000')) as [Trader, Trader, Trader];
        pay(bob, alice, at(12, 5), ['500']);
        pay(carol, alice, at(12, 5), ['500']);
        // More has been signed since than the explorer keeps, so only the two who paid know.
        alice.explorerKeeps = 0;
        return [alice, bob, carol];
      },
      (a) => void (a.ledger[2] = structuredClone(a.ledger[1])),
    ),
    attack(
      '1-8: coins in and out at 5,000 dollars more than they were worth',
      (seed) => [
        new Trader(seed(1))
          .deposit(at(20, 1), '10000')
          .receive(at(12, 5), 'HYPE', '10', '200', 'spotTransfer')
          .send(at(12, 6), 'HYPE', '10', '200'),
      ],
      (a) => a.ledger.slice(1).forEach((l) => void (l.delta.usdcValue = '5200')),
    ),
    attack(
      '1-9: 100 coins and 100 dollars, swapped',
      (seed) => [
        new Trader(seed(1))
          .deposit(at(20, 1), '10000')
          .receive(at(12, 5), 'HYPE', '100', '2000', 'spotTransfer')
          .receive(at(12, 6), 'USDC', '100', '100', 'spotTransfer'),
      ],
      (a) => {
        Object.assign(a.ledger[1].delta, { token: 'USDC', usdcValue: '100' });
        Object.assign(a.ledger[2].delta, { token: 'HYPE', usdcValue: '2000' });
      },
    ),
    ...([false, true] as const).map((daily) =>
      attack(
        daily
          ? '2-17: two days of funding wrong by 10,000 dollars, with rates to match'
          : '2-10: two hours of funding wrong by 10,000 dollars, with rates to match',
        (seed) => [
          new Trader(seed(1))
            .deposit(at(20, 1), '50000')
            .trade(at(daily ? 15 : 4, 30), 'BTC', 'B', '60000', '1')
            .trade(at(daily ? 12 : 2, 30), 'BTC', 'A', '60000', '1'),
        ],
        (a) => {
          const one = a.funding[daily ? 0 : 5];
          const two = a.funding[daily ? 1 : 30];
          for (const [row, by] of [
            [one, 10_000],
            [two, -10_000],
          ] as const) {
            const usdc = Number(row.delta.usdc) + by;
            row.delta.usdc = usdc.toFixed(6);
            row.delta.fundingRate = (-usdc / (Number(row.delta.szi) * (row.delta.nSamples ?? 1) * 60_000)).toFixed(10);
          }
        },
        daily ? undefined : start(3),
      ),
    ),
    attack('3-11a: what the venue took is said to be an app fee', twoTrades(), (a) => {
      for (const f of a.fills) f.builderFee = f.fee;
    }),
    attack('3-11b: what an app took is said to be the fee of the venue', twoTrades('5'), (a) => {
      for (const f of a.fills) delete f.builderFee;
    }),
    attack('3-11c: a part of the app fee is said to be the fee of the venue', twoTrades('5'), (a) => {
      for (const f of a.fills) f.builderFee = str(num(f.builderFee) - num('6'));
    }),
    attack(
      '4-12: a transfer of 100 coins is said to be the price of opening an account',
      (seed) => [
        new Trader(seed(1))
          .deposit(at(20, 1), '10000')
          .receive(at(12, 5), 'HYPE', '100', '2000', 'spotTransfer')
          .send(at(12, 6), 'HYPE', '100', '2000'),
      ],
      (a) => void (a.ledger[2].delta = { type: 'accountActivationGas', token: 'HYPE', amount: '100' }),
    ),
    attack(
      '4-21: a transfer of 90 coins hidden in the network fee of another one',
      (seed) => {
        const trader = new Trader(seed(1)).deposit(at(20, 1), '10000').receive(at(12, 5), 'HYPE', '100', '2000', 'spotTransfer');
        // More has been signed since than the explorer keeps.
        trader.explorerKeeps = 0;
        return [trader.send(at(12, 6), 'HYPE', '10', '200').send(at(12, 7), 'HYPE', '90', '1800')];
      },
      (a) => {
        a.ledger.pop();
        a.ledger[2].delta.nativeTokenFee = '90';
        byTime(a);
      },
    ),
  ];
}

/** Number 15: nothing is wrong with the answers, and the sum of the parts was. */
export const coinFee = (seed: string): Trader =>
  new Trader(seed).deposit(at(10, 1), '1000').trade(at(5, 10), SPOT, 'B', '20', '10').trade(at(5, 20), SPOT, 'A', '20', '9.99');

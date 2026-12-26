import type { Account } from './trader.js';
import { DAY, SPOT, Trader } from './trader.js';

/** People to try the service with. None of them exists, and neither do their addresses. */
export interface MadeUp {
  readonly who: string;
  readonly account: Account;
  /** How the stand-in for the exchange treats them. */
  readonly rules: Record<string, number>;
}

export function madeUpPeople(now = Date.now()): MadeUp[] {
  const today = Math.floor(now / DAY) * DAY;
  const at = (daysAgo: number, minutes = 0): number => today - daysAgo * DAY + minutes * 60_000;
  /** Trades every day, in BTC. */
  const daily = (seed: string, days: number): Trader => {
    const trader = new Trader(seed, now).deposit(at(days, 1), '10000');
    for (let day = days; day >= 1; day--) {
      const px = 60_000 + ((day * 7919) % 500);
      trader
        .trade(at(day, 10), 'BTC', 'B', `${px}`, '0.013', { appBps: '5' })
        .trade(at(day, 20), 'BTC', 'B', `${px + 3}`, '0.007')
        .trade(at(day, 30), 'BTC', 'A', `${px + 11}`, '0.02')
        .point(at(day, 55));
    }
    return trader;
  };
  const coins = new Trader('2'.repeat(40), now)
    .deposit(at(9, 1), '5000')
    .trade(at(9, 5), 'ETH', 'B', '3000', '0.5', { appBps: '5' })
    .trade(at(7, 1), SPOT, 'B', '20', '10')
    .send(at(6, 2), 'HYPE', '1.5', '30')
    .trade(at(5, 1), 'ETH', 'A', '3100', '0.5', { appBps: '10', app: `0x${'9'.repeat(40)}` })
    .withdraw(at(4, 5), '500')
    .trade(at(3, 1), SPOT, 'A', '21', '2');
  const gap = daily('4'.repeat(40), 30);
  gap.fills.splice(45, 1);
  return [
    { who: 'only perps: signed, complete', account: daily('1'.repeat(40), 20).account(), rules: {} },
    { who: 'with coins, a payout and two apps: signed, complete', account: coins.account(), rules: {} },
    {
      who: 'the exchange no longer lists the oldest trades: signed, from a later day on',
      account: daily('3'.repeat(40), 60).account(),
      rules: { keep: 90 },
    },
    { who: 'a trade is missing in the middle: not signed', account: gap.account(), rules: {} },
  ];
}

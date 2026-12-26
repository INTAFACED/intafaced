import { DAY, HOUR, SPOT, Trader, type Account } from './trader.js';

const MINUTE = 60_000;
/** At the venue it is the afternoon of yesterday, so a record ends at the midnight before. */
const end = Math.floor(Date.now() / DAY) * DAY - DAY;
const now = end + 14 * HOUR + 7 * MINUTE;

const settled = (seed: string): Trader =>
  new Trader(seed, now)
    .deposit(end - 6 * DAY, '20000')
    .trade(end - 3 * DAY, 'BTC', 'B', '60000', '0.1')
    .trade(end - 2 * DAY, 'BTC', 'B', '60100', '0.1');

export interface Late {
  readonly name: string;
  readonly account: Account;
}

/**
 * The venue publishes what was paid in less paid out about once an hour, and it did so for the last time a quarter of an hour ago.
 *
 * How an early version came to sign a wrong file: money that moved a moment ago is in the balance and not yet in the
 * list, and what came in is as much as what went out, so every sum is right.
 */
export function late(prefix: string): Late[] {
  const bridged = (t: Trader): Trader => t.deposit(now - 12 * MINUTE, '500').withdraw(now - 6 * MINUTE, '499');
  const sent = (t: Trader): Trader => t.receive(now - 50_000, 'USDC', '300', '300').send(now - 20_000, 'USDC', '300', '300');
  const cases: [string, Trader, number][] = [
    ['a deposit and a withdrawal in the last hour', bridged(settled(`${prefix}1`)), 2],
    ['a receive and a send in the last minute', sent(settled(`${prefix}2`)), 2],
    ['all four of them', sent(bridged(settled(`${prefix}3`))), 4],
    // The end of the record lies between the two, so its balance would be wrong. Here the sums of the hours in between show it as well.
    [
      'a deposit from before the end of the record, and a withdrawal in the last hour',
      settled(`${prefix}4`)
        .deposit(end - 5 * MINUTE, '500')
        .withdraw(now - 6 * MINUTE, '499'),
      2,
    ],
  ];
  return cases.map(([name, trader, missing]) => {
    const account = trader.account();
    account.ledger.splice(-missing);
    return { name, account };
  });
}

/** The same kind of day with every row there. A lot happens after the end, and none of it may be in a sum. */
export const busyDay = (seed: string): Trader =>
  settled(seed)
    .trade(end - DAY, SPOT, 'B', '20', '50')
    .trade(end + HOUR, 'BTC', 'A', '61000', '0.05')
    // Turns round, and more on top.
    .trade(end + 2 * HOUR, 'BTC', 'A', '61000', '0.25')
    .trade(end + 3 * HOUR, 'BTC', 'A', '61500', '0.01')
    .trade(end + 4 * HOUR, 'ETH', 'B', '3000', '1')
    .trade(end + 5 * HOUR, SPOT, 'A', '21', '30')
    .send(end + 6 * HOUR, 'HYPE', '5', '105')
    .deposit(now - 12 * MINUTE, '500')
    .withdraw(now - 6 * MINUTE, '499')
    .receive(now - 50_000, 'USDC', '300', '300')
    .send(now - 20_000, 'USDC', '300', '300');

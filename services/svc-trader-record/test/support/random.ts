import { DAY, DEX_COIN, HOUR, num, SPOT, str, Trader } from './trader.js';

/** The same numbers for the same seed. */
export function randomOf(seed: number) {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const whole = (from: number, to: number): number => from + Math.floor(next() * (to - from + 1));
  return {
    next,
    whole,
    chance: (part: number): boolean => next() < part,
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!,
    /** Often small, now and then large. */
    spread: (from: number, to: number): number => Math.round(from * (to / from) ** next()),
  };
}
export type Random = ReturnType<typeof randomOf>;

const FIRST: Record<string, { px: number; step: number; size: [number, number]; digits: number }> = {
  BTC: { px: 60_000, step: 1, size: [100, 50_000], digits: 5 },
  ETH: { px: 3_000, step: 0.1, size: [100, 100_000], digits: 4 },
  [DEX_COIN]: { px: 250, step: 0.01, size: [100, 50_000], digits: 3 },
  [SPOT]: { px: 20, step: 0.001, size: [100, 20_000], digits: 2 },
};

/**
 * Somebody who does everything an account can do, in any order. `rare`: also vaults, staking and rewards. `seenAt`: the same person at an
 * earlier moment, as a server knows them that is behind.
 */
export function randomTrader(random: Random, rare: boolean, seenAt = Infinity): Trader {
  const { whole, chance, pick, spread, next } = random;
  const now = Date.UTC(2026, 11, 20) + whole(0, DAY - 1);
  const days = spread(2, 120);
  const seen = Math.min(now, seenAt);
  const trader = new Trader(whole(1, 2 ** 40).toString(16), seen);
  let t = now - days * DAY + whole(0, HOUR);
  const steps = whole(4, 90);
  const pace = (days * DAY) / (steps * 1.5);
  const prices = Object.fromEntries(Object.entries(FIRST).map(([coin, { px }]) => [coin, px * (0.7 + next())]));
  const price = (coin: string): string => {
    const { step } = FIRST[coin]!;
    prices[coin] = prices[coin]! * (1 + (next() - 0.5) * 0.02);
    return str(num((Math.round(prices[coin]! / step) * step).toFixed(6)));
  };
  const coins = ['BTC', 'ETH', DEX_COIN].filter(() => chance(0.7));
  if (coins.length === 0) coins.push('BTC');
  const apps = [pick(['5', '2.7', '10', '3.4']), pick(['1', '8.7'])];
  const usesApp = chance(0.6);
  const usesSpot = chance(0.5);
  let twap = 0;
  const usd = (low: number, high: number): string => (spread(low * 100, high * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
  const sizeOf = (coin: string): string => {
    const { size, digits } = FIRST[coin]!;
    return str(num((spread(...size) / 10 ** digits).toFixed(digits)));
  };
  /** Not more than there is. */
  const coinsUpTo = (part: number): string | null => {
    const amount = (trader.hype() * BigInt(Math.round(part * 100))) / 100n / num('0.01');
    return amount === 0n ? null : str(amount * num('0.01'));
  };

  if (chance(0.3)) trader.referredFrom = t + whole(0, days * DAY);
  if (chance(0.3)) trader.activation(t);
  trader.deposit(t, usd(500, 100_000));
  for (let i = 0; i < steps; i++) {
    t += Math.max(1, Math.round(-Math.log(1 - next()) * pace));
    if (chance(0.2)) t += whole(0, 3);
    if (t >= now - 4 * HOUR || t >= seen - 4 * HOUR) break;
    if (chance(0.12)) {
      // Two or three of the same amount within minutes: that is where one could stand in for another without any sum changing.
      const much = usd(10, 2_000);
      const soon = (): number => (t += whole(0, 3) === 0 ? 0 : whole(1, 5 * 60_000));
      const coinsToo = usesSpot && chance(0.4);
      const alike: (() => unknown)[] = [
        () => trader.deposit(t, much),
        () => trader.receive(t, 'USDC', much, much, pick(['send', 'spotTransfer'] as const)),
        () => trader.send(t, 'USDC', much, much, 1, '0.0', pick(['0.0', '0.001985'])),
        () => trader.subAccount(t, much, chance(0.5)),
        () => trader.internalTransfer(t, much, true),
      ];
      if (coinsToo) alike.push(() => trader.receive(t, 'HYPE', much, (Number(much) * prices[SPOT]!).toFixed(2), 'spotTransfer'));
      for (let n = whole(2, 4); n > 0; n--) {
        pick(alike)();
        soon();
      }
      continue;
    }
    const what = next();
    if (what < 0.62) {
      // Perps: open, add, take off, turn round, close.
      const coin = pick(coins);
      const held = trader.position(coin);
      const closing = held !== 0n && chance(0.45);
      const side = closing ? (held > 0n ? 'A' : 'B') : pick(['B', 'A'] as const);
      const whole_ = closing ? str(held < 0n ? -held : held) : sizeOf(coin);
      const how = {
        crossed: chance(0.75),
        // Now and then neither the app's file nor a signed order has it.
        ...(chance(0.8) ? { app: `0x${'4'.repeat(40)}` } : {}),
        resting: chance(0.3),
        ...(usesApp && chance(0.9) ? { appBps: chance(0.85) ? apps[0]! : apps[1]! } : {}),
      };
      if (chance(0.08)) {
        // A TWAP order, a piece every half a minute.
        twap++;
        const { digits } = FIRST[coin]!;
        for (let n = whole(2, 20); n > 0 && t < now - 60_000; n--, t += 30_000)
          trader.trade(t, coin, side, price(coin), str(BigInt(whole(100, 900)) * num((10 ** -digits).toFixed(digits))), { twap });
      } else if (chance(0.25)) {
        // One order filled in parts, in one moment.
        const parts = whole(2, 4);
        for (let n = 0; n < parts; n++) trader.trade(t, coin, side, price(coin), sizeOf(coin), how);
      } else
        trader.trade(
          t,
          coin,
          side,
          price(coin),
          whole_,
          closing && chance(0.05) ? { liquidated: true } : { ...how, trigger: closing && chance(0.2) },
        );
    } else if (what < 0.76 && usesSpot) {
      const sale = chance(0.5) ? coinsUpTo(chance(0.5) ? 1 : next()) : null;
      if (sale === null) trader.trade(t, SPOT, 'B', price(SPOT), sizeOf(SPOT), { crossed: chance(0.8) });
      else trader.trade(t, SPOT, 'A', price(SPOT), sale, { crossed: chance(0.8) });
    } else if (what < 0.84) trader.deposit(t, usd(10, 20_000));
    else if (what < 0.89) {
      const amount = usd(10, 5_000);
      trader.withdraw(t, amount);
      // The same amount in again some time after.
      if (chance(0.2)) trader.deposit((t += whole(1, 3 * HOUR)), str(num(amount) + num('1')));
    } else {
      const some = usd(5, 3_000);
      const list: (() => unknown)[] = [
        () => trader.send(t, 'USDC', some, some, chance(0.2) ? 2 : 1, '0.0', pick(['0.0', '0.0', '1.003614', '0.001985'])),
        () => trader.receive(t, 'USDC', some, some, pick(['send', 'spotTransfer'] as const)),
        () => trader.internalTransfer(t, some, chance(0.5)),
        () => trader.subAccount(t, some, chance(0.5)),
        () => trader.between(t, some),
        () => {
          const amount = coinsUpTo(0.5);
          if (amount !== null)
            trader.send(t, 'HYPE', amount, (Number(amount) * prices[SPOT]!).toFixed(2), 1, chance(0.3) ? '0.0004' : '0.0');
        },
        () => usesSpot && trader.receive(t, 'HYPE', '3.5', (3.5 * prices[SPOT]!).toFixed(2)),
      ];
      if (rare)
        list.push(
          () => trader.liquidation(t),
          () => trader.toVault(t, some),
          () => trader.fromVault(t, usd(5, 500)),
          () => trader.reward(t, pick(['rewardsClaim', 'vaultDistribution', 'vaultLeaderCommission'] as const), usd(1, 300)),
          () => trader.genesis(t, '12.5'),
          () => {
            const amount = coinsUpTo(0.3);
            if (amount !== null) trader.stake(t, amount);
          },
        );
      pick(list)();
    }
  }
  return trader;
}

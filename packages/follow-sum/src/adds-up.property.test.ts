import { describe, expect, it } from 'vitest';
import { abs, mul, SCALE, ZERO } from '@intafaced/ledger-client/money';
import { answer, STEPS } from './answer.js';
import { ready, run } from './run.js';
import { ALL, type Order } from './types.js';
import { $, TERMS, world } from './world.testkit.js';

const SEEDS = Array.from({ length: Number(process.env.FOLLOW_WORLDS ?? 24) }, (_, n) => n + 1);

describe('what is left always adds up', () => {
  it('to the last digit, from the money at the start through every line', () => {
    for (const seed of SEEDS) {
      const { left, lines } = run(ready(world(seed)), TERMS);
      expect(left, `world ${seed}`).toBe(TERMS.money + lines.trades - lines.exchangeFees - lines.appFees + lines.funding + lines.byForce);
    }
  });

  it('with books kept beside it that know only the orders', () => {
    for (const seed of SEEDS) {
      const orders: Order[] = [];
      const { lines, traded } = run(ready(world(seed)), TERMS, { tell: (order) => orders.push(order) });
      const held = new Map<string, bigint>();
      let [cash, dollars, app] = [0n, 0n, 0n];
      for (const { coin, side, size, price, after } of orders) {
        const change = side === 'buy' ? size : -size;
        // Exact: twice eighteen digits, and nothing is rounded.
        cash -= change * price;
        dollars += size * price;
        app += (((size * price) / SCALE) * 25n) / 100_000n;
        held.set(coin, (held.get(coin) ?? 0n) + change);
        expect(held.get(coin)).toBe(after);
      }
      expect(
        [...held.values()].every((size) => size === ZERO),
        `world ${seed} ends with nothing open`,
      ).toBe(true);
      // Each order is rounded once, at the last digit and against the follower; each fee is cut to a millionth of a dollar.
      const most = BigInt(orders.length);
      expect(cash / SCALE - lines.trades).toBeGreaterThanOrEqual(-1n);
      expect(cash / SCALE - lines.trades).toBeLessThanOrEqual(most);
      expect(abs(dollars / SCALE - traded)).toBeLessThanOrEqual(most);
      expect(app - lines.appFees).toBeGreaterThanOrEqual(-most);
      expect(app - lines.appFees).toBeLessThanOrEqual(most * (SCALE / 1_000_000n));
    }
  });

  it('and so do the steps between the trader and the follower', async () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const got = await answer(world(seed), TERMS, { delaysMs: [0, 60_000] });
      expect(got.steps.map(({ step }) => step)).toEqual([...STEPS]);
      expect(got.steps.reduce((all, { amount }) => all + amount, got.theirTrades)).toBe(got.follower.left);
      expect(got.between.least <= got.follower.left && got.follower.left <= got.between.most).toBe(true);
    }
  });
});

describe('what the person allows', () => {
  it('no order below the smallest one unless it ends a position, and none that opens more than the limits let it', () => {
    let cut = 0;
    for (const seed of SEEDS) {
      const tape = world(seed);
      const before = new Map<string, bigint>();
      const { limited } = run(ready(tape), TERMS, {
        tell: ({ coin, size, price, after }) => {
          const was = before.get(coin) ?? 0n;
          before.set(coin, after);
          const gap = tape.markets.get(coin)?.gapBps ?? 0n;
          if (after !== ZERO) expect(mul(size, price) * 10_000n).toBeGreaterThanOrEqual($('10') * 9_995n);
          // The worth it was measured against is at most what they began with and all they won, so a wide bound holds in every world.
          if (abs(after) > abs(was)) expect(mul(abs(after), price)).toBeLessThan(mul($('100000'), SCALE + gap));
        },
      });
      cut += limited;
    }
    expect(cut).toBeGreaterThan(0);
  });

  it('stops at the loss they set, at the next full hour', () => {
    let stopped = 0;
    for (const seed of SEEDS) {
      const { stoppedAtMs, days } = run(ready(world(seed)), { ...TERMS, mostLoss: $('0.05') });
      if (stoppedAtMs === null) continue;
      stopped += 1;
      const after = days.filter(({ atMs }) => atMs >= stoppedAtMs).map(({ worth }) => worth);
      expect(new Set(after).size, `world ${seed}: nothing moves after the stop`).toBeLessThanOrEqual(1);
    }
    expect(stopped).toBeGreaterThan(2);
  });
});

it('with the same money, no delay and no cost of its own the follower has exactly what the trader has', () => {
  const tape = world(7);
  const worth = tape.worth[0]?.worth ?? 0n;
  const terms = { ...TERMS, money: worth, fromMs: tape.fills[0]!.atMs - (tape.fills[0]!.atMs % 3_600_000), delayMs: 0 };
  // Each new position is sized by what they have then. The trader's worth stands still in this world, so the first one alone is compared.
  const coin = tape.fills[0]!.coin;
  const own = tape.fills.filter((fill) => fill.coin === coin);
  const end = own.findIndex((fill) => fill.before + (fill.side === 'buy' ? fill.size : -fill.size) === 0n);
  const until = Math.ceil((own[end]!.atMs + 1) / 3_600_000) * 3_600_000;
  const first = own.slice(0, end + 1);
  const got = run(
    ready({ ...tape, fills: first, open: [], funding: (tape.funding ?? []).filter((row) => row.coin === coin) }),
    { ...terms, untilMs: until },
    { counts: { ...ALL, price: 'theirs', small: false, limits: false, gap: false, exchangeFee: false, appFee: false } },
  );
  const cash = first.reduce((all, { side, size, price, fee }) => all + (side === 'buy' ? -1n : 1n) * mul(size, price) - fee, 0n);
  const paid = (tape.funding ?? [])
    .filter((row) => row.coin === coin && row.atMs < until - 1 && row.atMs > first[0]!.atMs)
    .reduce((all, { amount }) => all + amount, 0n);
  expect(abs(got.left - worth - cash - paid)).toBeLessThan($('0.000001'));
});

/** Closing a part of a trade: the review says where the exchange would close what stays open by force, and no longer where it would have closed all of it. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft } from '../../plug';
import { add, dec, str, sub, times, ZERO, type Scaled } from './amounts';
import { endAfterPart } from './end';
import { exchange } from './exchange.testkit';

const TICK = '0.1';
const tiers = [
  { fromNotional: '0', maxLeverageBps: 400_000, maintenanceRate: '0.0125', maintenanceDeduction: '0' },
  { fromNotional: '100000', maxLeverageBps: 250_000, maintenanceRate: '0.02', maintenanceDeduction: '750' },
];
const market = { tickSize: TICK, marginTiers: { known: true as const, value: tiers } };
const n = (s: string): Scaled => dec(s)!;
/** What the exchange wants kept, by its own table. */
const keeps = (worth: Scaled): Scaled =>
  tiers.map((t) => sub(times(worth, n(t.maintenanceRate)), n(t.maintenanceDeduction))).reduce((a, b) => (a > b ? a : b), ZERO);
/** An account as the exchange counts it: money, less what everything else in it must keep, and one trade. How much is left above what has to stay, at this price. */
const spare = (money: Scaled, size: Scaled, price: Scaled): Scaled => {
  const worth = times(size, price);
  return sub(add(money, worth), keeps(worth < ZERO ? -worth : worth));
};
/** The first price on its way against the trade at which nothing is left above that. Looked for step by step in halves, without the formula. */
function gone(money: Scaled, size: Scaled, from: Scaled): Scaled {
  const step = n(TICK);
  let [safe, over] = size > ZERO ? [from / step, 0n] : [from / step, (from / step) * 10n];
  while (safe - over > 1n || over - safe > 1n) {
    const mid = (safe + over) / 2n;
    if (spare(money, size, mid * step) > ZERO) safe = mid;
    else over = mid;
  }
  return over * step;
}

for (const side of ['long', 'short'] as const)
  for (const own of [false, true])
    it(`a part of a ${side} with ${own ? 'margin of its own' : 'the margin of the account'} moves the liquidation to where the exchange then has it`, () => {
      const [all, part, mark, fee] = [n('2.4'), n('0.9'), n('48770'), n('24.13')];
      const signed = side === 'long' ? all : -all;
      const left = side === 'long' ? all - part : part - all;
      // What stands behind the trade beside its own worth, so that 9,000 are left above it now.
      const money = sub(n('9000'), times(signed, mark));
      const then = own ? (sub(money, fee) * (all - part)) / all : sub(add(money, times(signed - left, mark)), fee);
      const [before, after] = [gone(money, signed, mark), gone(then, left, mark)];
      const position = {
        side,
        size: str(all),
        marginMode: own ? 'isolated' : 'cross',
        liquidationPrice: { known: true, value: str(before) },
      } as const;
      const said = endAfterPart(position, { market }, str(part), str(mark), str(fee));
      expect(said).toMatchObject({ at: expect.any(String) });
      // It starts from a price that the exchange rounded to its step.
      const off = sub(n((said as { at: string }).at), after);
      expect(off < ZERO ? -off : off).toBeLessThanOrEqual(times(n(TICK), n('3')));
      const moved = sub(before, after);
      if (!own) expect(side === 'long' ? moved : -moved, 'further away than before').toBeGreaterThan(n('1000'));
    });

it('says nothing where it cannot be known', () => {
  const position = { side: 'long', size: '2', marginMode: 'cross', liquidationPrice: { known: false } } as const;
  expect(endAfterPart(position, { market }, '1', '48770', '20')).toBe('unknown');
  const known = { ...position, liquidationPrice: { known: true, value: '43032' } } as const;
  expect(endAfterPart(known, { market }, '1', '48770', null)).toBe('unknown');
  expect(endAfterPart(known, { market: { ...market, marginTiers: { known: false as const } } }, '1', '48770', '20')).toBe('unknown');
});

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
it('the review of half says what holds afterwards, a part that waits says what holds now, and all of it says nothing', async () => {
  const x = exchange();
  const tab = x.tab();
  const review = async (draft: Draft) => {
    const made = await running(tab.review(draft));
    if ('refused' in made) throw new Error(made.words);
    return made;
  };
  const BTC = 'BTC-PERP';
  await running(
    tab.send(
      await review({
        do: 'open',
        market: BTC,
        side: 'long',
        size: { in: 'base', amount: '0.4' },
        kind: 'market',
        stop: '48000',
        target: 'none',
      }),
    ),
  );
  await vi.advanceTimersByTimeAsync(1_000);
  x.alone(BTC, '4000');
  const close = { do: 'close', market: BTC, kind: 'market' } as const;
  // Bought at 50,001: 16,000.4 / 0.396 = 40,406. The fee of the half comes out of its margin first: 5.5 in 10,000 of 0.2 at the bid, over the same 0.396.
  const half = (await review({ ...close, share: '0.5' })).preview;
  expect(half.liquidation).toEqual({ before: '40406', after: '40420' });
  expect((await review({ ...close, share: '0.5', kind: 'limit', price: '52000' })).preview.liquidation).toEqual({
    before: '40406',
    after: '40406',
  });
  expect((await review({ ...close, share: '1' })).preview.liquidation).toEqual({ before: '40406', after: null });
});

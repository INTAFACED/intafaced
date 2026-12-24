import { beforeEach, expect, it, vi } from 'vitest';
import type { Draft, Plug, Side } from '../../plug.ts';
import { exchange } from '../../live/orders/exchange.testkit.ts';
import { Would, wouldOf } from './would.ts';

type Some<T> = T extends readonly (infer U)[] ? readonly Some<U>[] : T extends object ? { [K in keyof T]?: Some<T[K]> } : T;
/** As much of the contract as the rows read, and each field of it checked. */
function partial<T>(one: Some<T>): T;
function partial(one: unknown): unknown {
  return one;
}
const [BTC, ETH] = ['BTC-PERP', 'ETH-PERP'] as const;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

/** A long of 0.4 BTC and a short of 2 ETH, each with a stop, seen by the engine's own preview. */
async function evening() {
  const tab = exchange().tab();
  const send = async (draft: Draft): Promise<void> => {
    const made = await tab.review(draft);
    if ('refused' in made) throw new Error(made.words);
    let done = false;
    void tab.send(made).finally(() => void (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(100);
    await vi.advanceTimersByTimeAsync(1_000);
  };
  const open = { do: 'open', kind: 'market', target: 'none' } as const;
  await send({ ...open, market: BTC, side: 'long', size: { in: 'base', amount: '0.4' }, stop: '48000' });
  await send({ ...open, market: ETH, side: 'short', size: { in: 'base', amount: '2' }, stop: '3200' });
  const row = (market: string, side: Side, size: string, mark: string, stop: string) => ({
    market,
    side,
    size,
    mark,
    value: '1',
    profit: '9999',
    stop: { trigger: stop },
    target: null,
  });
  const plug = partial<Plug>({
    preview: tab.preview,
    positions: {
      read: () => ({ is: 'known', value: [row(BTC, 'long', '0.4', '50000', '48000'), row(ETH, 'short', '2', '3000', '3200')] }),
    },
    markets: { read: () => ({ is: 'known', value: [BTC, ETH].map((id) => ({ id, kind: 'perp' as const, base: id.slice(0, 3) })) }) },
    holdings: { read: () => ({ is: 'known', value: [] }) },
  });
  const seen = (draft: Draft) => wouldOf(plug, { k: 'sure', draft });
  return { tab, seen, plug };
}

// Catches: the command repriced a half close while the row behind it kept the first proceeds.
it('updates the projected row from the same new preview even while the words stay unchanged', async () => {
  const { tab, plug } = await evening();
  const draft = { do: 'close', market: BTC, share: '0.5', kind: 'market' } as const;
  const page = { k: 'sure', draft } as const;
  const home = new Would();
  const before = tab.preview(draft);
  home.say(wouldOf(plug, page, before));
  expect(home.read()?.trades.get(BTC)?.brings).toBe(before.earns!.amount);
  const next = { ...before, earns: { ...before.earns!, amount: '12.34' } };
  home.say(wouldOf(plug, page, next));
  expect(home.read()?.trades.get(BTC)).toMatchObject({ size: '0.2', brings: next.earns.amount });
  home.say(null);
  expect(home.read()).toBeNull();
});

// Catches: "close everything except BTC" over a page on which BTC closes too.
it('shows as closed only what the review closes', async () => {
  const { tab, seen } = await evening();
  const draft: Draft = { do: 'close all', except: [BTC] };
  const made = await tab.review(draft);
  expect(made.words).toContain('ETH short 2. BTC stays open.');
  const after = seen(draft)!;
  expect([...after.trades.keys()]).toEqual([ETH]);
  // The result is the one the review names, its fees in it, and not the row's own.
  expect(after.trades.get(ETH)).toMatchObject({ size: '0', brings: 'refused' in made ? '' : made.preview.earns!.amount });
  expect([...seen({ do: 'close all', only: [BTC] })!.trades.keys()]).toEqual([BTC]);
  expect([...seen({ do: 'close all' })!.trades.keys()]).toEqual([BTC, ETH]);
});

it('shows the stop where the review puts it, a trade that turns, and nothing for a limit that waits', async () => {
  const { seen } = await evening();
  const half = { do: 'close', market: BTC, share: '0.5', kind: 'market' } as const;
  expect(seen({ ...half, stopTo: '49000' })!.trades.get(BTC)).toMatchObject({ size: '0.2', stop: '49000' });
  expect(seen(half)!.trades.get(BTC)).toMatchObject({ size: '0.2', stop: '48000' });
  expect(seen({ do: 'flip', market: ETH })!.trades.get(ETH)).toMatchObject({ side: 'long', size: '2' });
  expect(seen({ ...half, kind: 'limit', price: '52000' })).toBeNull();
});

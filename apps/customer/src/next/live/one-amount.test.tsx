// @vitest-environment happy-dom
/** One amount is said once: the sentence of a review and the rows under it, on the desk, on the Mac and on the phone, from the real engine. TEST figures. */
import { act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dollars } from '../base/dollars';
import type { Dec, Draft, Live, Market, Plug, Position, Reviewed } from '../plug';
import { HouseIs, type House } from '../ui/columns/kit';
import { Sure } from '../ui/columns/sure';
import { Engine, Shell } from '../ui/desk/core';
import { Review as DeskReview } from '../ui/desk/Review';
import { Review as MacReview } from '../ui/glass/stage-sure';
import { PhoneSure } from '../ui/phone/sure';
import { exchange } from './orders/exchange.testkit';
import type { Orders } from './orders/engine';

vi.mock('../ui/desk/parts/Exposure', () => ({ Exposure: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BTC = 'BTC-PERP',
  partial = <T,>(some: Partial<T>): T => some as T,
  live = <T,>(value: T): Live<T> => {
    const now = { is: 'known', value, at: Date.now() } as const;
    return { read: () => now, watch: () => () => undefined };
  };
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  Element.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 40, 20);
});
afterEach(() => void vi.useRealTimers());
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
const open = (size: Dec, more: object = {}): Draft => ({
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: size },
  kind: 'market',
  stop: '49377',
  target: '51713',
  ...more,
});

/** What stands on a page that shows this review: its sentence, and everything under it. */
async function page(
  on: (draft: Draft) => JSX.Element,
  made: Reviewed,
  positions: readonly Position[],
  market = partial<Market>({ id: BTC, base: 'BTC', quote: 'USDC', name: 'Bitcoin', kind: 'perp', priceStep: () => '1' }),
): Promise<[string, string]> {
  const quote = live({ mark: '50000' });
  const plug = partial<Plug>({
    mode: 'test',
    account: live({ equity: '80000', free: '80000', marginUsed: '0' }) as never,
    who: live({ as: 'person', name: null, blocked: null }) as never,
    markets: live([market]),
    positions: live(positions),
    orders: live([]),
    fills: live([]),
    holds: live([]),
    told: live([]),
    holdings: live([]),
    dangers: live([]),
    watchlist: { ...live([]), set: () => undefined },
    quote: () => quote as never,
    quotes: live({ [BTC]: { mark: '50000' } }) as never,
    book: () => live({ bids: [], asks: [] }),
    preview: () => made.preview,
    review: async () => ({ ...made, until: Date.now() + 30_000 }),
  });
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box);
  await act(async () =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ review: () => undefined, tell: () => undefined, market: BTC } as never}>
          <HouseIs.Provider value={partial<House>({ plug, open: () => undefined })}>{on(made.draft)}</HouseIs.Provider>
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
  for (let i = 0; i < 20; i += 1) await act(async () => vi.advanceTimersByTimeAsync(50));
  const all = box.textContent!,
    // The words of the engine, as this page writes them.
    said =
      [...box.querySelectorAll('p')]
        .map((x) => x.textContent!)
        .find(
          (x) =>
            x.startsWith(made.words.slice(0, 20)) ||
            x === made.preview.riskSummary?.market?.title ||
            x === made.preview.orderSummary?.title,
        ) ?? '';
  await act(async () => root.unmount());
  box.remove();
  return [said, all.replace(said, '')];
}
const PAGES: readonly [string, (draft: Draft) => JSX.Element][] = [
  ['the desk', (draft) => <DeskReview draft={draft} close={() => undefined} accepted={() => undefined} />],
  ['the Mac', (draft) => <MacReview draft={draft} />],
  ['beside another page', (draft) => <Sure draft={draft} />],
  ['the phone', (draft) => <PhoneSure draft={draft} at={0} />],
];
const cents = (words: string): number[] =>
  [...words.matchAll(/\$([\d,]+\.\d\d)(?!\d)/g)].map(([, x]) => Math.round(Number(x!.replace(/,/g, '')) * 100));

// Catches: "you lose about 10.38 USDC" over "Stop · about −$10.37", and 61.55 over $61.54 (the beta, 25 Dec 2026).
it.each(PAGES)('%s: an amount of the sentence stands in the rows to the same cent, in dollars', async (_, on) => {
  let seen = 0;
  const holds = async (made: Reviewed, positions?: readonly Position[]): Promise<void> => {
    const [said, rows] = await page(on, made, positions ?? []),
      // A compact review puts the loss in its rows only. Check every amount in the full terms against those rows too.
      amounts = [...new Set([...cents(said), ...cents(dollars(made.words))])],
      under = cents(rows);
    expect(said).not.toBe('');
    expect(said + rows).not.toContain('USDC');
    expect(amounts.length, said).toBeGreaterThan(0);
    for (const one of amounts) {
      // The desk says what a close brings in its sentence alone. Whoever says it twice says it the same.
      if (!positions) expect(under, `${said}\n${rows}`).toContain(one);
      expect(under, `${said}\n${rows}`).not.toContain(one - 1);
      expect(under, `${said}\n${rows}`).not.toContain(one + 1);
      seen += 1;
    }
  };
  for (const size of ['0.017', '0.123', '0.4', '0.007']) {
    await holds(await reviewed(exchange().tab(), open(size)));
    await holds(await reviewed(exchange().tab(), open(size, { target: 'none' })));
    await holds(await reviewed(exchange().tab(), open(size, { side: 'short', stop: '50719', target: '48611' })));
    // Catches: a limit order whose review names its stop in the sentence alone, on the Mac and on the phone.
    await holds(await reviewed(exchange().tab(), open(size, { kind: 'limit', price: '49831' })));
  }
  const x = exchange(),
    tab = x.tab();
  await running(tab.send(await reviewed(tab, open('0.123', { target: 'none' }))));
  await vi.advanceTimersByTimeAsync(1_000);
  x.priceTo(BTC, '50337');
  const held = [
    partial<Position>({ market: BTC, side: 'long', size: '0.123', entry: '50001', mark: '50337', guards: [], guardsRead: 'known' }),
  ];
  for (const draft of [
    { do: 'close', market: BTC, share: '1', kind: 'market' },
    { do: 'close', market: BTC, share: '0.3', kind: 'market' },
    { do: 'close', market: BTC, share: '1', kind: 'limit', price: '50713' },
  ] as Draft[])
    await holds(await reviewed(tab, draft), held);
  expect(seen).toBeGreaterThan(20);
});

// Catches: "Trading account now $4,248.52, after $4,248.53" and "Reserved $100.01" under "100.00 is kept aside for it" (the beta, 31 December 2026).
it.each(PAGES)('%s: a coin order that waits doesn’t raise the account, and sets aside what its sentence says', async (_, on) => {
  const x = exchange(),
    free = '4248.528349',
    read = (value: object) => async () => ({ ok: true, data: { venueId: 'sim', value, asOf: new Date().toISOString() } });
  // One balance for coins and futures, with nothing open and nothing set aside.
  Object.assign(x.asked.venue, {
    accountSummary: read({ asset: 'USDC', equity: free, free, usedMargin: '0', crossAvailable: { known: true, value: free } }),
    balances: read([{ asset: 'USDC', free, locked: '0', total: free }]),
  });
  const draft = open('1.25', { market: 'SOL-USDC', kind: 'limit', price: '80', stop: 'none', target: 'none' }),
    coin = partial<Market>({ id: 'SOL-USDC', base: 'SOL', quote: 'USDC', name: 'Solana', kind: 'spot', priceStep: () => '0.01' }),
    made = await reviewed(x.tab(), draft);
  expect(made.words).toContain('100.00 USDC is kept aside for it');
  expect(made.preview).toMatchObject({
    before: { equity: free, free, marginUsed: '0' },
    after: { equity: free, free: '4148.528349', marginUsed: '100' },
  });
  const [said, rows] = await page(on, made, [], coin);
  expect(said).toContain('$100.00 is kept aside for it');
  expect(rows).toMatch(/Reserved\$0\.00(?: → )?\$100\.00/);
  expect(rows).toMatch(/\$4,248\.52(?: → )?\$4,248\.52/);
  expect(rows).toMatch(/\$4,248\.52(?: → )?\$4,148\.52/);
  expect(rows).not.toMatch(/4,248\.53|100\.01/);
});

// @vitest-environment happy-dom
/** Guards the way into the replay's desk: no waiting line with the files in hand, and a load that failed is told and can be tried again. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known';
import type { Plug } from '../../plug';
import type { ReplayScenarioPublic } from '../../plug/replay';
import { Guard } from '../columns/guard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TRADE = { market: 'ETH-PERP', openedAt: Date.parse('2026-12-26T08:50:15Z'), closedAt: Date.parse('2026-12-26T08:55:40Z') };
const SCENARIO: ReplayScenarioPublic = {
  id: 'own-eth-trade',
  title: 'Your ETH trade',
  subtitle: '',
  source: 'practice',
  address: null,
  tradeScoped: true,
  startMs: Date.parse('2026-12-26T08:51:00Z'),
  endMs: Date.parse('2026-12-26T09:01:00Z'),
  primaryMarket: 'ETH-PERP',
  markets: [],
  leadCandles: [],
  startEquity: '1000',
  startCash: '1000',
  free: '1000',
  marginUsed: '0',
  openProfit: '0',
  makerFeeBps: '1.5',
  takerFeeBps: '4.5',
  positions: [],
  orders: [],
  gaps: [],
};

let root: Root, waited: MutationObserver;
/** Every text that came onto the page, also one that was gone before anybody could ask. */
let came: string[];
const said = (): string => document.body.textContent ?? '';
/** So much time goes by, and every file that was asked for has come or failed. */
const later = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
    await vi.dynamicImportSettled();
  });

/** The room over a search that ends when the test says so. `refused`: so many loads of the desk's files fail first. */
async function room(phone: boolean, refused = 0) {
  vi.resetModules();
  let loads = 0,
    found!: () => void;
  vi.doMock('../desk', () => {
    loads += 1;
    if (loads <= refused) throw new Error('no line');
    return { default: () => <p>The desk stands</p> };
  });
  const { ReplayRoom } = await import('./index');
  const plug: Partial<Plug> = {
    replay: {
      ownOwner: still({ is: 'known', value: { address: `0x${'1'.repeat(40)}`, unknown: false }, at: 0 }),
      scenarios: async () => ({ ok: true, value: [] }),
      scenario: async () => ({ ok: false, words: 'unused' }),
      fromAddress: async () => ({ ok: false, words: 'unused' }),
      ownAccount: () => new Promise((r) => (found = () => r({ ok: true, value: { ok: true, scenario: SCENARIO } }))),
      run: async () => ({ ok: false, words: 'unused' }),
    },
  };
  await act(async () =>
    root.render(
      <Guard>
        <ReplayRoom plug={plug as Plug} back={() => {}} phone={phone} trade={TRADE} />
      </Guard>,
    ),
  );
  await later();
  return { found: () => act(async () => found()), loads: () => loads };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  document.body.innerHTML = '<div id="root"></div>';
  came = [];
  waited = new MutationObserver((all) => all.forEach((m) => m.addedNodes.forEach((n) => came.push(n.textContent ?? ''))));
  waited.observe(document.body, { childList: true, subtree: true });
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  waited.disconnect();
  vi.doUnmock('../desk');
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Catches: "Opening the desk…" standing for a third of a second over files that are here already.
test('the desk is drawn in the same step as the answer when its files are here, and the waiting line never stands', async () => {
  const { found } = await room(false);
  await import('../desk');
  expect(said()).toContain('Finding ten minutes of your ETH trade');
  await found();
  expect(said()).toContain('The desk stands');
  await later();
  expect(came.join()).toContain('The desk stands');
  expect(came.join()).not.toContain('Opening the desk');
});

// Catches: a desk that failed to load once and then never opened again, however often somebody pressed.
test('a desk that did not load is told by the room, and the next try opens it', async () => {
  vi.stubGlobal('reportError', () => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { found } = await room(false, 3);
  await found();
  expect(said()).toContain('Opening the desk…');
  // it asked once more by itself first
  await later(1_000);
  expect(said()).toContain('This page stopped. The rest goes on.');
  // the guard starts the room again by itself, which searches anew
  await later(700);
  expect(said()).toContain('Finding ten minutes');
  await found();
  expect(said()).toContain('The desk stands');
});

// Catches: the desk's files asked for only once the search is over, and a phone, which never shows the desk, loading all of it.
test('the desk’s files are asked for beside the search, and never by a phone', async () => {
  const phone = await room(true);
  expect(phone.loads()).toBe(0);
  const wide = await room(false);
  expect(said()).toContain('Finding ten minutes of your ETH trade');
  expect(wide.loads()).toBe(1);
});

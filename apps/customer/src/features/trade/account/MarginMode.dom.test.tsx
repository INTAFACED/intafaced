// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Switch margin mode → Cross on the venue account (J-derivatives-25 #6) while the venue is slow. The precheck reads the
// venue's markets and the person's leverage on each it offers in cross, all at once under one signal with one deadline:
// a venue still silent when it passes is refused naming the venue and the deadline, and Cancel stops every open read.
// Nothing here signs or sends.

const OWNER = '0x1111111111111111111111111111111111111111';
const VENUE = { id: undefined, name: 'TEST venue simulator' };
const SUMMARY = {
  venueId: 'test-venue',
  asOf: '2026-11-29T00:00:00.000Z',
  value: {
    asset: 'USDC',
    equity: '100',
    free: '100',
    usedMargin: '0',
    maintenanceMargin: '0',
    marginRatio: { known: false as const },
    marginMode: 'isolated' as const,
    crossTiers: { known: true as const, value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025' }] },
  },
};
const perp = (symbol: string) => ({ symbol, kind: 'perpetual', marginModes: ['isolated', 'cross'] });
const answered = <T,>(value: T) => ({ ok: true, data: { asOf: SUMMARY.asOf, value } });

const api = { markets: vi.fn(), leverage: vi.fn() };
vi.mock('../venue/VenueKit', async (actual) => ({
  ...(await actual<typeof import('../venue/VenueKit')>()),
  useVenueApi: () => api,
  useVenueActions: () => ({ run: vi.fn() }),
}));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { MarginModePanel } = await import('./MarginMode');

let host: HTMLDivElement;
let root: Root;
// Each leverage read the panel opens, with the signal it was given; a read answers only when the test says, or stops
// with its signal, as the app's REST client does.
let reads: { symbol: string; signal: AbortSignal | undefined; answer: (value: unknown) => void }[];
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  reads = [];
  api.markets.mockReset().mockResolvedValue(answered([perp('BTC-PERP'), perp('ETH-PERP')]));
  api.leverage.mockReset().mockImplementation(
    (_owner: string, symbol: string, signal?: AbortSignal) =>
      new Promise((resolve) => {
        reads.push({ symbol, signal, answer: resolve });
        signal?.addEventListener('abort', () => resolve({ ok: false, message: 'stopped' }));
      }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const settle = () =>
  act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
const q = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => q(id)?.click());

async function pickCross() {
  await act(async () => root.render(<MarginModePanel owner={OWNER} summary={SUMMARY} venue={VENUE} onChanged={() => {}} />));
  await press('margin-mode-open');
  await press('margin-mode-pick-cross');
  await settle();
}

describe('the switch to cross while the venue is slow (J-derivatives-25 #6)', () => {
  it("asks for every market's leverage at once, under one signal, and lists what the switch sets", async () => {
    await pickCross();
    expect(reads.map((r) => r.symbol)).toEqual(['BTC-PERP', 'ETH-PERP']);
    expect(reads[0]?.signal).toBeInstanceOf(AbortSignal);
    expect(reads[1]?.signal).toBe(reads[0]?.signal);
    await act(async () => {
      reads[0]?.answer(answered({ leverageBps: 50_000, marginMode: 'isolated' }));
      reads[1]?.answer(answered(null));
    });
    await settle();
    const targets = [...(q('margin-mode-targets')?.querySelectorAll('li') ?? [])].map((li) => [li.dataset.symbol, li.dataset.leverageBps]);
    expect(targets).toEqual([
      ['BTC-PERP', '50000'],
      ['ETH-PERP', '10000'],
    ]);
  });

  it('refuses naming the venue and the 15 s deadline when the venue is still silent, and stops every read', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await pickCross();
    expect(q('margin-mode-precheck')?.textContent).toContain('Reading from TEST venue simulator which markets the switch sets…');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await settle();
    const refused = q('margin-mode-refused');
    expect(refused?.dataset.code).toBe('read_failed');
    expect(refused?.textContent).toBe(
      'Refused: TEST venue simulator didn’t answer which markets the switch sets (no answer within 15 seconds). Nothing was signed. The account stays Isolated.',
    );
    expect(q('margin-mode-sign')).toBeNull();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((r) => r.signal?.aborted)).toBe(true);
  });

  it('refuses under the same deadline when the market list itself never comes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    api.markets.mockImplementation(
      (signal?: AbortSignal) =>
        new Promise((resolve) => signal?.addEventListener('abort', () => resolve({ ok: false, message: 'stopped' }))),
    );
    await pickCross();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await settle();
    expect(q('margin-mode-refused')?.dataset.code).toBe('read_failed');
    expect(q('margin-mode-refused')?.textContent).toContain('(no answer within 15 seconds)');
  });

  it("refuses in the venue's own words when one market's read is refused", async () => {
    await pickCross();
    await act(async () => {
      reads[0]?.answer(answered(null));
      reads[1]?.answer({ ok: false, message: 'TEST venue refused the read' });
    });
    await settle();
    expect(q('margin-mode-refused')?.textContent).toBe(
      'Refused: TEST venue simulator didn’t answer which markets the switch sets (TEST venue refused the read). Nothing was signed. The account stays Isolated.',
    );
  });

  it('Cancel stops every open read', async () => {
    await pickCross();
    expect(reads.length).toBeGreaterThan(0);
    const cancel = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Cancel');
    await act(async () => cancel?.click());
    await settle();
    expect(reads.every((r) => r.signal?.aborted)).toBe(true);
    expect(q('margin-mode-switch')).toBeNull();
  });
});

describe("the account's figures in cross (J-derivatives-25 #6)", () => {
  const cross = (marginRatio: { known: true; value: string } | { known: false }) => ({
    ...SUMMARY,
    value: { ...SUMMARY.value, marginMode: 'cross' as const, marginRatio },
  });
  const ratioLine = () => q('margin-mode-figures')?.querySelector<HTMLElement>('[data-line="ratio"]');

  it("shows the venue's margin ratio as its exact percent, keeping the venue's fraction on data-value", async () => {
    await act(async () =>
      root.render(<MarginModePanel owner={OWNER} summary={cross({ known: true, value: '0.012133' })} venue={VENUE} onChanged={() => {}} />),
    );
    expect(ratioLine()?.dataset.value).toBe('0.012133');
    expect(ratioLine()?.querySelector('dd')?.textContent).toBe('1.2133%');
  });

  it('says the venue reports no ratio when it reports none, with no percent sign', async () => {
    await act(async () =>
      root.render(<MarginModePanel owner={OWNER} summary={cross({ known: false })} venue={VENUE} onChanged={() => {}} />),
    );
    expect(ratioLine()?.dataset.value).toBe('');
    expect(ratioLine()?.querySelector('dd')?.textContent).not.toContain('%');
  });
});

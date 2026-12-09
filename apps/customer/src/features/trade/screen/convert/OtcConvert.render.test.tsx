// @vitest-environment happy-dom
/**
 * CB-otc-12 — a large conversion at the desk price. The pair, sizes, prices and ids are TEST fixtures; the API is a
 * stub that answers exactly what each test names, so every shown value is traced to the answer it came from.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConvertBounds, OtcConvertQuote } from '../rooms/api';

type Loadable<T> = { status: 'ready'; data: T } | { status: 'loading' };
const state = vi.hoisted(() => ({
  bounds: null as Loadable<ConvertBounds> | null,
  api: {} as Record<string, ReturnType<typeof vi.fn>>,
  runs: [] as { kind: string; id: string; symbol: string }[],
  note: { state: 'none' } as { state: 'none' } | { state: 'pending'; pending: { id: string; kind: string; symbol: string } },
  resolved: [] as string[],
  outcome: { kind: 'idle' } as { kind: string; words?: unknown },
}));

vi.mock('../rooms/read', async (real) => ({
  ...(await real<typeof import('../rooms/read')>()),
  useRoomApi: () => state.api,
  usePrivateRead: () => state.bounds,
}));
vi.mock('../otc/data', () => ({
  useDeskStatus: () => ({ status: 'ready', data: { assets: ['BTC'] } }),
  usePairs: () => ({
    status: 'ready',
    data: [
      { symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', lot: '0.0001' },
      { symbol: 'ETH/USDT', base: 'ETH', quote: 'USDT', lot: '0.001' },
    ],
  }),
}));
vi.mock('../rooms/write', () => ({
  useRoomWriter: () => ({
    busy: false,
    get outcome() {
      return state.outcome;
    },
    get note() {
      return state.note;
    },
    signedIn: true,
    resolve: (id: string) => void state.resolved.push(id),
    dismiss: () => undefined,
    run: async (intent: { kind: string; id: string; symbol: string; call: () => Promise<{ ok: boolean; data?: unknown }> }) => {
      state.runs.push({ kind: intent.kind, id: intent.id, symbol: intent.symbol });
      const r = await intent.call();
      return r.ok ? { kind: 'done', data: r.data } : { kind: 'refused', words: { title: 'refused' } };
    },
  }),
}));

const { OtcConvert } = await import('./OtcConvert');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

const QUOTE: OtcConvertQuote = {
  quoteId: 'q-test-1',
  side: 'buy',
  baseAsset: 'BTC',
  quoteAsset: 'USDT',
  qty: '0.5',
  midPrice: '200',
  spreadBps: 25,
  quotedPrice: '200.5',
  userNotional: '100.25',
  // Firm for a minute from the test's start, so the price can be confirmed.
  expiresAt: new Date(Date.now() + 60_000).toISOString(),
  flow: 'convert',
  settleWindowMs: 45_000,
} as OtcConvertQuote;

async function show() {
  await act(async () => root.render(<OtcConvert />));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  state.runs = [];
  state.note = { state: 'none' };
  state.resolved = [];
  state.outcome = { kind: 'idle' };
  state.bounds = { status: 'ready', data: { convert: { minQty: '0.1', maxQty: '5' }, oneClickBuy: null } };
  state.api = {
    otcConvertQuote: vi.fn(async () => ({ ok: true, data: QUOTE })),
    rfqAccept: vi.fn(async () => ({ ok: true, data: { ...QUOTE } })),
    otcSettle: vi.fn(async () => ({
      ok: true,
      data: { qty: '0.5', baseAsset: 'BTC', quoteAsset: 'USDT', fillPrice: '200.5', fillNotional: '100.25' },
    })),
    rfqGet: vi.fn(),
  };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('a desk refusal on the Convert page (#12591)', () => {
  it('reads in plain words, names what to do, and shows no service code', async () => {
    const { roomWords } = await import('../rooms/refusals');
    state.outcome = { kind: 'refused', words: roomWords({ reason: 'error', code: 'trade.otc_stake_gate' }) };
    await show();
    const text = host.textContent ?? '';
    expect(text).toContain('A stake is needed for the quote desk');
    expect(text).toContain('use the Convert form at the top of Trade > Convert');
    expect(text).not.toContain('trade.otc_stake_gate');
    expect(text).not.toMatch(/\btrade\.[a-z_]+/);
  });
});

// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import type { Eip1193Provider } from '../../../shared/eip1193';
import { TestWalletProvider } from '../../protocol';
import { letSignByItself } from '../../protocol/wallet/signs-by-itself';
import { TestSessionProvider } from '../../session';
import { DeskSessionProvider } from './VenueSession';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const asOf = '2026-12-24T00:00:00.000Z';
let owner = '';
let nth = 0;
let held = '10';
let starts: unknown[] = [];
let reads: (string | undefined)[] = [];
let current: unknown = null;
let approved = '0';
let keyTaken = false;
let prepared: { intent?: { kind?: string; maxFeeBps?: string } }[] = [];
let host: HTMLDivElement;
let root: Root;
const was = (state: string) => ({
  sessionId: 's.1',
  actionKey: 'session-key:1',
  agentAddress: `0x${'2'.repeat(40)}`,
  validUntil: null as string | null,
  state,
  replacedBy: null,
  refusal: null,
});
const ok = (data: unknown) => Promise.resolve({ ok: true, data });
const balance = () => ({ asset: 'USDC', free: held, locked: '0', total: held });
const api = {
  rest(path: string, _schema: unknown, options: { body?: unknown } = {}) {
    const at = path.split('?')[0];
    reads.push(at);
    if (at === '/venue/session') return ok({ venueId: 'test-hl', owner, current, asOf });
    if (at === '/venue/balances') return ok({ venueId: 'test-hl', asOf, value: [balance()] });
    if (at === '/venue/builder-fee-approval') return ok({ venueId: 'test-hl', asOf, value: approved });
    if (at === '/venue/prepare') prepared.push(options.body as (typeof prepared)[number]);
    if (at === '/venue/session/start') {
      starts.push(options.body);
      // The exchange took it, and only the answer was lost.
      if (keyTaken) current = { ...was('live'), agentAddress: (options.body as { agentAddress: string }).agentAddress };
    }
    return Promise.resolve({ ok: false, reason: 'error', code: 'test.refused', message: 'TEST: not answered here' });
  },
  call: () => Promise.resolve({ ok: false, reason: 'error', message: 'TEST: not answered here' }),
};
const STATUS = {
  enabled: true,
  available: true,
  venue: { id: 'test-hl', displayName: 'TEST venue', proofLevel: 'testnet' },
  test: true,
  chainId: 421614,
  deposit: null,
  builder: { address: `0x${'b'.repeat(40)}`, feeBps: '0.5' },
  tradesSignedBy: 'session_key',
} as never;

async function desk({ byItself }: { byItself: boolean }) {
  const provider: Eip1193Provider = { request: async () => null };
  if (byItself) letSignByItself(provider);
  const connected = { info: { uuid: 'u', name: 'TEST', icon: '', rdns: 'test.wallet' }, provider };
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: 'u-1', api }}>
        <TestWalletProvider value={{ status: 'connected', address: owner, guard: { ok: true }, connected, sign: vi.fn() }}>
          <DeskSessionProvider owner={owner} status={STATUS}>
            <p>desk</p>
          </DeskSessionProvider>
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );
}
const settled = async () => {
  for (let i = 0; i < 20; i += 1) await act(async () => {});
};
/** Making a key takes real time, so what must happen is waited for. What must not is looked at once the desk has read `path`. */
const until = (check: () => void) =>
  vi.waitFor(
    async () => {
      await act(async () => {});
      check();
    },
    { timeout: 4_000 },
  );
const started = (times: number) => until(() => expect(starts).toHaveLength(times));
const hasRead = async (path: string) => {
  await until(() => expect(reads).toContain(path));
  await settled();
};
const comeBack = async () => {
  await act(async () => window.dispatchEvent(new Event('focus')));
  await settled();
};

/** The pause of 5 s before another try, as each test wants it: a slow machine must not end it halfway through a test. */
let pause = 600_000;
const setTimeoutFor = globalThis.setTimeout;

beforeEach(() => {
  pause = 600_000;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) =>
    setTimeoutFor(run, ms === 5_000 ? pause : ms)) as typeof setTimeout);
  forgetDeviceSessionKeys();
  owner = `0x${String((nth += 1)).padStart(40, '1')}`;
  held = '10';
  starts = [];
  reads = [];
  current = null;
  approved = '0';
  keyTaken = false;
  prepared = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  window.dispatchEvent(new Event('focus'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('the trading key of a TEST wallet that asks no passkey', () => {
  it('starts by itself, once for each time the person comes to the page', async () => {
    await desk({ byItself: true });
    await started(1);
    await settled();
    expect(starts, 'not again at once').toHaveLength(1);
    await comeBack();
    await started(2);
  });

  // Catches: one slow answer leaves the person with "Start trading session" to press, or a start that never works is asked for ever.
  it('tries three times in one visit while nothing was sent, then waits for the next visit', async () => {
    pause = 0;
    await desk({ byItself: true });
    await comeBack();
    await started(3);
    for (let i = 0; i < 20; i += 1) await act(async () => new Promise<void>((next) => void setImmediate(next)));
    expect(starts).toHaveLength(3);
    await comeBack();
    await started(6);
  });

  it('waits for the test money, which the exchange wants to see first', async () => {
    held = '0';
    await desk({ byItself: true });
    await hasRead('/venue/balances');
    expect(starts).toEqual([]);
  });

  // Catches: "End trading session" undone at once, or at the next return to the page.
  it('starts again after one that ran out, never after one the person ended', async () => {
    current = was('ended');
    await desk({ byItself: true });
    await hasRead('/venue/session');
    await comeBack();
    expect(starts).toEqual([]);

    current = was('expired');
    owner = `0x${String((nth += 1)).padStart(40, '1')}`;
    await comeBack();
    await desk({ byItself: true });
    await started(1);
  });

  // Catches: the first order stops at "Approve our builder fee" for somebody whose wallet asks nothing else.
  it('has our fee approved by itself, once, as soon as the key stands', async () => {
    keyTaken = true;
    await desk({ byItself: true });
    await comeBack();
    await until(() => expect(prepared).toHaveLength(1));
    expect(prepared[0]?.intent).toMatchObject({ kind: 'approve_builder_fee', maxFeeBps: '0.5' });
    await settled();
    expect(prepared, 'not again at once').toHaveLength(1);
  });

  it('leaves a fee that is approved already alone', async () => {
    approved = '0.5';
    keyTaken = true;
    await desk({ byItself: true });
    await comeBack();
    await started(1);
    await hasRead('/venue/builder-fee-approval');
    expect(prepared).toEqual([]);
  });

  it('is never started for a wallet that asks its owner', async () => {
    await desk({ byItself: false });
    await hasRead('/venue/session');
    await comeBack();
    expect(starts).toEqual([]);
  });
});

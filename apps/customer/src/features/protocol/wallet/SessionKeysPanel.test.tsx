// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROTOCOL_BUILD_REVOKE_ALL_SESSIONS,
  PROTOCOL_BUILD_SESSION_GRANT,
  PROTOCOL_BUILD_SESSION_REVOKE,
  PROTOCOL_PREDICT_ADDRESS,
  PROTOCOL_REPRESENTATION_ACCEPT,
  PROTOCOL_REPRESENTATION_STATUS,
  PROTOCOL_SESSIONS_LIST,
} from '@intafaced/contracts/protocol-procedures';
import { SessionKeysPanel } from './SessionKeysPanel';
import { parseReceipt } from './receipt';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '..';

const ME = '0x1111111111111111111111111111111111111111';
const SMART = '0x2222222222222222222222222222222222222222';
const KEY_A = '0x000000000000000000000000000000000005E001';
const KEY_B = '0x000000000000000000000000000000000005e003';
const HASH = `0x${'c'.repeat(64)}`;
const key = (over: object) => ({
  key: KEY_A,
  targets: ['0x3333333333333333333333333333333333333333'],
  selectors: ['0x38ed1739'],
  spendLimitWei: '50000000000000000',
  spentWei: '0',
  validAfter: 0,
  validUntil: 1_800_000_000,
  status: 'active',
  grantedBlock: '10',
  lastUsedAt: null,
  ...over,
});
const list = (keys: object[], blockNumber = '40') => ({
  ok: true,
  data: { account: SMART, chainId: 84532, deployed: true, blockNumber, blockTime: '2026-11-07T08:00:00.000Z', logsFromBlock: '0', keys },
});
const wallet = {
  status: 'connected',
  address: ME as string | null,
  guard: { ok: true },
  sendSequence: vi.fn(),
  read: vi.fn(),
  receipt: vi.fn(),
};
const api = {
  predictAccount: vi.fn(),
  sessionsList: vi.fn(),
  buildSessionRevoke: vi.fn(),
  buildRevokeAllSessions: vi.fn(),
  buildSessionGrant: vi.fn(),
  representationStatus: vi.fn(),
  representationAccept: vi.fn(),
};
const sessionApi = {
  call: (record: { path: string }, input: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
    if (record.path === PROTOCOL_PREDICT_ADDRESS.path) return api.predictAccount(input.owner, options?.signal);
    if (record.path === PROTOCOL_SESSIONS_LIST.path) return api.sessionsList(input.account, options?.signal);
    if (record.path === PROTOCOL_BUILD_SESSION_REVOKE.path) return api.buildSessionRevoke(input);
    if (record.path === PROTOCOL_BUILD_REVOKE_ALL_SESSIONS.path) return api.buildRevokeAllSessions(input);
    if (record.path === PROTOCOL_BUILD_SESSION_GRANT.path) return api.buildSessionGrant(input);
    if (record.path === PROTOCOL_REPRESENTATION_STATUS.path) return api.representationStatus(input.address, options?.signal);
    if (record.path === PROTOCOL_REPRESENTATION_ACCEPT.path) return api.representationAccept(input);
    throw new Error(`unexpected ${record.path}`);
  },
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
let host: HTMLDivElement, root: Root;
const doc = () => host.ownerDocument;
const button = (name: string) =>
  [...doc().querySelectorAll('button')].find((node) => node.textContent?.trim() === name) as HTMLButtonElement;
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const mount = async () => {
  await act(async () => {
    root.render(
      <TestWalletProvider value={wallet}>
        <TestSessionProvider value={{ api: sessionApi }}>
          <SessionKeysPanel />
        </TestSessionProvider>
      </TestWalletProvider>,
    );
  });
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  api.predictAccount
    .mockReset()
    .mockResolvedValue({ ok: true, data: { address: SMART, chainId: 84532, factory: ME, implementation: ME, deployed: true } });
  api.sessionsList.mockReset().mockResolvedValue(list([key({}), key({ key: KEY_B, status: 'expired', validUntil: 1_700_000_000 })]));
  api.representationStatus.mockReset().mockResolvedValue({ ok: true, data: { accepted: true } });
  api.buildSessionRevoke.mockReset().mockResolvedValue({ ok: true, data: { to: SMART, data: '0xdeadbeef', value: '0', summary: 's' } });
  api.buildRevokeAllSessions.mockReset().mockResolvedValue({ ok: true, data: { to: SMART, data: '0xfeedface', value: '0', summary: 's' } });
  api.buildSessionGrant.mockReset();
  wallet.sendSequence.mockReset().mockResolvedValue({ status: 'sent', hashes: [HASH] });
  wallet.receipt.mockReset().mockResolvedValue(parseReceipt({ status: '0x1', blockNumber: '0x29' }));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('Session keys (D-portfolio-wallet-02)', () => {
  it('a scope with withdrawal power is refused before anything is signed, and the refusal is brought into view', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    api.buildSessionGrant.mockResolvedValue({
      ok: false,
      reason: 'refused',
      message: 'A session key may never be granted "transfer(address,uint256)" (0xa9059cbb).',
    });
    await mount();
    await act(async () => button('New session key').click());
    const set = async (label: string, value: string) => {
      const field = [...doc().querySelectorAll('label')].find((node) => node.textContent?.startsWith(label))!;
      const input = field.querySelector('input') ?? doc().getElementById(field.htmlFor)!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    await set('Session key address', '0x000000000000000000000000000000000005e0ff');
    await set('Contract it may call', '0x00000000000000000000000000000000000a11ce');
    await set('Functions it may call', '0xa9059cbb');
    await act(async () => {
      doc()
        .querySelector('dialog form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(api.buildSessionGrant).toHaveBeenCalledTimes(1);
    expect(api.representationStatus).not.toHaveBeenCalled();
    expect(wallet.sendSequence).not.toHaveBeenCalled();
    expect(doc().querySelector('dialog [role="alert"]')?.textContent).toContain(
      'a session key can never call a function that moves tokens',
    );
    expect(scrolled.mock.contexts).toContain(doc().querySelector('dialog [role="alert"]'));
  });
});

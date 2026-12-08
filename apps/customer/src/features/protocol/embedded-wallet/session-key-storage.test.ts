// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import { bindLiveKey, freshKey, heldKey, keepKey, type SessionView } from './trading-session';

// The trading session's key signs orders as the person, so no page script may read it back as bytes. It is
// kept in this tab's memory only, never in sessionStorage (or localStorage), which any script in the page can read.

/** Every 64-hex run in `text`, at every offset, that is the private key for `address`: none may be found. */
function keysFor(address: string, text: string): string[] {
  const found: string[] = [];
  for (const run of text.toLowerCase().match(/[0-9a-f]{64,}/g) ?? []) {
    for (let i = 0; i + 64 <= run.length; i += 1) {
      const candidate = `0x${run.slice(i, i + 64)}` as const;
      try {
        if (privateKeyToAccount(candidate).address.toLowerCase() === address) found.push(candidate);
      } catch {
        /* not a valid key */
      }
    }
  }
  return found;
}
const everything = (store: Storage) =>
  Array.from({ length: store.length }, (_, i) => `${store.key(i)}=${store.getItem(store.key(i)!)}`).join('\n');

const live = (agentAddress: string): SessionView => ({
  sessionId: 'fam.1',
  actionKey: 'session-key:u:v:fam.1',
  agentAddress,
  validUntil: null,
  state: 'live',
  replacedBy: null,
  refusal: null,
});

afterEach(() => {
  forgetDeviceSessionKeys();
  sessionStorage.clear();
  localStorage.clear();
});

describe('the trading session key is never kept where page script can read it back', () => {
  it('after a session starts and an order is ticketed, sessionStorage and localStorage hold no key material', async () => {
    const key = await freshKey('user-1');
    const bound = bindLiveKey('user-1', live(key.address), key);
    expect(bound).not.toBeNull();
    keepKey('user-1', { ...bound!, pendingOrder: { key: 'order:user-1:session:fam.1:1', intent: { kind: 'place_order' } } });
    // The tab still signs with it.
    expect(heldKey('user-1')?.address).toBe(key.address);
    expect(privateKeyToAccount(heldKey('user-1')!.privateKey).address.toLowerCase()).toBe(key.address);
    expect(keysFor(key.address, everything(sessionStorage))).toEqual([]);
    expect(keysFor(key.address, everything(localStorage))).toEqual([]);
    expect(everything(sessionStorage)).not.toMatch(/privateKey/);
  });

  it('a key left in sessionStorage is removed, never read', () => {
    const left = privateKeyToAccount(`0x${'ab'.repeat(32)}`).address.toLowerCase();
    sessionStorage.setItem(
      'intafaced.venue-session-key:user-1',
      JSON.stringify({ address: left, privateKey: `0x${'ab'.repeat(32)}`, nextTicket: 1, pendingOrder: null, lane: '' }),
    );
    expect(heldKey('user-1')).toBeNull();
    expect(keysFor(left, everything(sessionStorage))).toEqual([]);
  });

  it('signing out drops the key from memory', async () => {
    await freshKey('user-1');
    expect(heldKey('user-1')).not.toBeNull();
    forgetDeviceSessionKeys();
    expect(heldKey('user-1')).toBeNull();
  });
});

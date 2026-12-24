// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../../../shared/api';
import type { HeldKey, SessionView } from './trading-session';

const USER = 'user-1';
const live = (agentAddress: string, over: Partial<SessionView> = {}): SessionView => ({
  sessionId: 'fam.1',
  actionKey: 'session-key:u:v:fam.1',
  agentAddress,
  validUntil: null,
  state: 'live',
  replacedBy: null,
  refusal: null,
  ...over,
});

/** A page as a browser opens it: its own memory, and the storage the last one left. */
async function page() {
  vi.resetModules();
  const session = await import('./trading-session');
  const device = await import('../../../shared/device-session-key');
  /** One read of the trading session, answered by a server that does or doesn't let the browser keep the key. */
  const read = async (current: SessionView | null, kept: boolean | undefined, held: HeldKey | null) => {
    const data = { venueId: 'v', owner: '0x', current, asOf: '', ...(kept === undefined ? {} : { keptInBrowser: kept }) };
    const api = createApiClient({ fetch: async () => Response.json(data) });
    await session.createTradingSessionApi(api).session('0xAB');
    return session.bindLiveKey(USER, current, held) ?? held;
  };
  return { ...session, ...device, read };
}
const wipe = () => {
  sessionStorage.clear();
  localStorage.clear();
};
beforeEach(wipe);
afterEach(wipe);

describe('the beta keeps the trading key for the next visit', () => {
  it('a reload finds the running key, in a lane of its own, so two windows never give two orders one key', async () => {
    const first = await page();
    const made = await first.freshKey(USER);
    await first.read(live(made.address), true, made);

    const again = (await page()).heldKey(USER)!;
    const beside = (await page()).heldKey(USER)!;
    expect(again.privateKey).toBe(made.privateKey);
    expect(again.pendingOrder).toBeNull();
    const keys = [made, again, beside].map((key) => first.orderKey(USER, 'fam.1', key.nextTicket, key.lane));
    expect(new Set(keys).size).toBe(3);
    expect((await page()).heldKey('somebody-else')).toBeNull();
  });

  it.each([
    ['says nothing about it, as in production', undefined],
    ['says no', false],
  ] as const)('a server that %s leaves nothing in the browser, and takes an older key away', async (_label, kept) => {
    const beta = await page();
    const made = await beta.freshKey(USER);
    await beta.read(live(made.address), true, made);
    expect(localStorage).toHaveLength(1);

    const other = await page();
    await other.read(live(made.address), kept, other.heldKey(USER));
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
  });

  it('a key that no longer runs, a dropped key and signing out leave nothing behind', async () => {
    for (const end of [
      async (p: Awaited<ReturnType<typeof page>>, key: HeldKey) => void (await p.read(live(key.address, { state: 'expired' }), true, key)),
      async (p: Awaited<ReturnType<typeof page>>) => p.dropKey(USER),
      async (p: Awaited<ReturnType<typeof page>>) => p.forgetDeviceSessionKeys(),
    ]) {
      const p = await page();
      const made = await p.freshKey(USER);
      await p.read(live(made.address), true, made);
      expect(localStorage).toHaveLength(1);
      await end(p, made);
      expect(localStorage).toHaveLength(0);
    }
  });
});

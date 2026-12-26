import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as Person from './person.js';

/** One person plays the leader and the member of a group in one window, and goes back and forth as often as they like, also tomorrow. */

let page: typeof Person;
/** What this browser keeps, over every reload. */
let kept: Map<string, string>;
/** Every sign-in the service saw, by address, and the sessions that still hold. */
let signedIn: string[];
let sessions: Map<string, string>;

/** Loads the page again: whatever only lay in the tab is gone. */
async function reload() {
  vi.resetModules();
  page = await import('./person.js');
  const { settings } = (await import('./service.js')) as { settings(): Promise<unknown> };
  await settings();
}
const yes = vi.fn(async () => undefined);
const nobodyAsks = async () => Promise.reject(new Error('a wallet that lies here already was asked again'));

beforeEach(async () => {
  kept = new Map();
  signedIn = [];
  sessions = new Map();
  yes.mockClear();
  // Its keys are listed with `Object.keys`, as a browser does it.
  vi.stubGlobal(
    'localStorage',
    new Proxy(
      {},
      {
        get: (_, name) =>
          ({
            getItem: (k: string) => kept.get(k) ?? null,
            setItem: (k: string, v: string) => void kept.set(k, v),
            removeItem: (k: string) => void kept.delete(k),
          })[name as 'getItem'],
        ownKeys: () => [...kept.keys()],
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
      },
    ),
  );
  vi.stubGlobal('fetch', async (path: string, { body, headers }: { body?: string; headers: Record<string, string> }) => {
    const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json });
    const { address } = body ? (JSON.parse(body) as { address?: string }) : {};
    if (path === '/v1/config') return answer(200, { practice: true });
    if (path === '/v1/session/challenge') {
      signedIn.push(address!);
      return answer(200, { nonce: address, message: `sign in ${address}` });
    }
    if (path === '/v1/session') {
      const token = `session-${signedIn.length}`;
      sessions.set(token, signedIn.at(-1)!);
      return answer(200, { token });
    }
    const token = headers.authorization?.slice('Bearer '.length) ?? '';
    if (path === '/v1/session/end') return answer(200, { ended: sessions.delete(token) });
    return sessions.has(token)
      ? answer(200, { address: sessions.get(token) })
      : answer(401, { error: { code: 'session.required', message: 'Sign in with your wallet first.' } });
  });
  await reload();
});
afterEach(() => vi.unstubAllGlobals());

const enter = async (side: 'leader' | 'member', deskId: string | null) => {
  await page.signIn(page.madeWallet(page.slotOf(side, deskId), yes));
  if (side === 'member') page.isIn(deskId);
  return page.person.wallet!.address;
};
const back = async (side: 'leader' | 'member', deskId: string | null) =>
  (await page.comeBack(side, deskId, nobodyAsks)) ? page.person.wallet!.address : null;

it('goes from the leader to the member and back without a question, and each side stays who it was', async () => {
  const leader = await enter('leader', null);
  const member = await enter('member', 'a');
  expect(member).not.toBe(leader);
  expect(yes).toHaveBeenCalledTimes(2);
  for (let k = 0; k < 3; k++) {
    expect(await back('leader', 'a')).toBe(leader);
    expect(await back('member', 'a')).toBe(member);
  }
  expect(signedIn).toEqual([leader, member]);
});

it('does the same tomorrow, after the page was loaded again', async () => {
  const leader = await enter('leader', null);
  const member = await enter('member', 'a');
  await reload();
  expect(page.person.wallet).toBeNull();
  expect(await back('member', 'a')).toBe(member);
  expect(await back('leader', 'a')).toBe(leader);
});

it('gives every group a member of its own, so a second group is no dead end', async () => {
  await enter('leader', null);
  const first = await enter('member', 'a');
  // Nobody is in the second group yet: its invitation is open to a new wallet, and the first member stays in the first group.
  expect(page.lyingHere('member', 'b')).toBeNull();
  expect(await back('member', 'b')).toBeNull();
  const second = await enter('member', 'b');
  expect(second).not.toBe(first);
  expect(await back('member', 'a')).toBe(first);
  expect(await back('member', 'b')).toBe(second);
});

it('comes back by itself when the service forgot the session, and never after they signed out themselves', async () => {
  const leader = await enter('leader', null);
  const over = vi.fn();
  page.onOver(over);
  sessions.clear();
  const { api } = (await import('./service.js')) as { api(method: string, path: string): Promise<unknown> };
  await expect(api('GET', '/v1/me')).rejects.toMatchObject({ code: 'session.required' });
  expect(over).toHaveBeenCalledTimes(1);
  expect(page.person.wallet).toBeNull();
  expect(await back('leader', null)).toBe(leader);

  await page.signOut();
  expect(sessions.size).toBe(0);
  expect(await back('leader', null)).toBeNull();
  await reload();
  expect(await back('leader', null)).toBeNull();
  // Their own press signs them in again, with the same wallet and without a new question.
  await page.signIn(page.madeWallet(page.slotOf('leader', null), nobodyAsks));
  expect(page.person.wallet!.address).toBe(leader);
});

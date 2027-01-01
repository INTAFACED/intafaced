import { beforeEach, expect, it, vi } from 'vitest';
import type { ProtocolEmbeddedWalletStatus } from '@intafaced/contracts/protocol-embedded-wallet';
import type { Wallets } from '../../plug/person';
import type { Answer } from '../store';

const ADDRESS = '0x1111111111111111111111111111111111111111';
const at = vi.hoisted(() => ({
  made: { status: 'made', before: false } as object,
  exported: { ok: true, data: { privateKey: '0xTEST' } } as object,
  added: { ok: true, data: { passkeys: 2 } } as object,
  exports: 0,
  noted: 0,
  opened: 0,
  wallets: [] as { info: { uuid: string; name: string; icon: string; rdns?: string }; provider: object }[],
  used: 'used',
  second: { ok: true, data: {} } as object,
  seconds: 0,
  settled: 0,
  openedSecond: 0,
}));
vi.mock('../../../features/protocol/plain', () => ({
  walletMaker: () => async () => at.made,
  createEmbeddedWalletApi: () => ({
    read: async () => null,
    backedUp: async () => ((at.noted += 1), { ok: true, data: {} }),
    createSecond: async () => ((at.seconds += 1), at.second),
  }),
  embeddedWalletClient: () => ({ exportKey: async () => ((at.exports += 1), at.exported), addRecoveryPasskey: async () => at.added }),
}));
vi.mock('../services', () => ({
  walletNow: {
    read: () => ({ wallets: at.wallets, status: 'disconnected', connected: null, address: null }),
    watch: () => () => undefined,
  },
}));
vi.mock('../wallet', () => ({
  isOurs: () => false,
  pick: () => undefined,
  picking: { read: () => null, watch: () => () => undefined },
  use: async () => at.used,
  useOurs: async (second = false) => void (second ? (at.openedSecond += 1) : (at.opened += 1)),
}));
const { createWallets, outlives } = await import('./wallets');

const PROVIDER = { id: 'turnkey', displayName: 'TEST keeper', test: false, capabilities: { export: true, recovery: true } } as const;
const WALLET = {
  address: ADDRESS,
  providerWalletId: 'TEST-wallet',
  provider: 'turnkey',
  idempotencyKey: 'TEST',
  createdAt: '2026-12-24T00:00:00Z',
  test: false,
  holdsKey: false,
} as const;
const stays = <T>(value: T) => ({ now: { read: () => ({ value, at: 1 }), watch: () => () => undefined }, again: () => undefined });
function open(said: Partial<ProtocolEmbeddedWalletStatus>) {
  const value: ProtocolEmbeddedWalletStatus = {
    provider: PROVIDER,
    wallet: WALLET,
    gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
    ...said,
  };
  const now: Answer<ProtocolEmbeddedWalletStatus> = { value, at: 1 };
  const store = { read: () => now, watch: () => () => undefined };
  let facts: Wallets | null = null;
  const them = createWallets({
    api: () => ({}) as never,
    said: store,
    readAgain: () => undefined,
    settle: async () => void (at.settled += 1),
    kept: stays({ wallet: null, offers: null }),
    back: stays({ recovery: null }),
    picking: { read: () => ({ is: 'known', value: true, at: 0 }), watch: () => () => undefined },
    mine: (work) => ({
      read() {
        const answer = work((one) => one.read());
        return 'value' in answer ? { is: 'known', value: answer.value, at: 1 } : { is: 'loading' };
      },
      watch: () => () => undefined,
    }),
  });
  const read = them.wallets.read();
  if ('value' in read) facts = read.value;
  return { ...them, facts: facts! };
}
beforeEach(() => {
  Object.assign(at, {
    made: { status: 'made', before: false },
    exported: { ok: true, data: { privateKey: '0xTEST' } },
    added: { ok: true, data: { passkeys: 2 } },
    exports: 0,
    noted: 0,
    opened: 0,
    wallets: [],
    used: 'used',
    second: { ok: true, data: {} },
    seconds: 0,
    settled: 0,
    openedSecond: 0,
  });
});

it('makes one, opens it, and says when the answer was lost instead of that nothing was made', async () => {
  const { order } = open({ wallet: null });
  expect(await order({ do: 'make a wallet' })).toMatchObject({ result: 'done' });
  expect(at.opened).toBe(1);
  at.made = { status: 'refused', provider: PROVIDER, failure: { ok: false, reason: 'uncertain', message: '' } };
  const lost = await order({ do: 'make a wallet' });
  expect(lost).toMatchObject({ result: 'refused', words: expect.stringContaining('may have been created') });
  at.made = { status: 'no_passkey', provider: PROVIDER, failure: 'passkey' };
  expect(await order({ do: 'make a wallet' })).toMatchObject({ words: expect.stringContaining('No wallet was created') });
  at.made = { status: 'no_passkey', provider: PROVIDER, failure: 'in_doubt' };
  expect(await order({ do: 'make a wallet' })).toMatchObject({
    result: 'refused',
    words: 'Passkey setup unconfirmed. No wallet was created. Try again.',
  });
  expect(at.opened).toBe(1);
});

// Catches: somebody whose passkey is on another device and who is offered nothing, and a page that says "made" when it wasn't.
it('makes a second wallet only where one is offered, connects it and opens it', async () => {
  expect(open({}).facts).not.toHaveProperty('second');
  const { facts, order } = open({ second: 'offered' });
  expect(facts).toMatchObject({ second: true, made: { address: ADDRESS, opens: 'passkey' } });
  const [one, two] = await Promise.all([order({ do: 'make a wallet', second: true }), order({ do: 'make a wallet', second: true })]);
  expect(one).toMatchObject({ result: 'done' });
  expect([two === one, at.seconds, at.settled, at.openedSecond, at.opened]).toEqual([true, 1, 1, 1, 0]);
  at.second = { ok: false, reason: 'uncertain', message: '' };
  expect(await order({ do: 'make a wallet', second: true })).toMatchObject({
    result: 'refused',
    words: expect.stringContaining('may have been created'),
  });
  expect(at.openedSecond).toBe(1);
});

it('gives the key out once, as something that is forgotten, and asks its keeper once for two presses', async () => {
  const { order } = open({});
  const [one, two] = await Promise.all([
    order({ do: 'back up the wallet', with: 'key' }),
    order({ do: 'back up the wallet', with: 'key' }),
  ]);
  expect([at.exports, at.noted, two === one]).toEqual([1, 1, true]);
  if (one?.result !== 'done') throw new Error('not given');
  const [key] = one.once!;
  expect(JSON.stringify(one)).not.toContain('0xTEST');
  expect(key!.show()).toEqual(['0xTEST']);
  key!.forget();
  expect(key!.show()).toBeNull();
});

// Catches: a promise of a key or a second passkey that the keeper would refuse at the press.
it('offers no second way in where none can be had', async () => {
  const quiet = open({ provider: { ...PROVIDER, noPasskey: true } });
  expect(quiet.facts.made).toMatchObject({ opens: 'sign-in', backup: [] });
  expect(await quiet.order({ do: 'back up the wallet', with: 'key' })).toMatchObject({ result: 'refused' });
  expect(at.exports).toBe(0);
  const bare = open({ provider: { ...PROVIDER, capabilities: { export: false, recovery: false } } });
  expect(bare.facts.made).toMatchObject({ opens: 'passkey', backup: [], keptBy: 'TEST keeper' });
  expect(open({ provider: null, wallet: null }).facts.make).toHaveProperty('no');
});

it('doesn’t claim that nothing happened when no answer came after the passkey', async () => {
  at.exported = { ok: false, failure: 'down' };
  expect(await open({}).order({ do: 'back up the wallet', with: 'key' })).toMatchObject({ result: 'unanswered' });
  expect(at.noted).toBe(0);
});

// Catches: a black square beside the wallet somebody comes back with.
it('shows the picture of a wallet from their browser, and none for the first one we made', () => {
  const icon = 'data:image/svg+xml,TEST';
  at.wallets = [
    { info: { uuid: 'TEST-1', name: 'MetaMask', icon, rdns: 'io.metamask' }, provider: {} },
    { info: { uuid: 'TEST-2', name: 'INTAFACED wallet with a passkey', icon, rdns: 'com.intafaced.wallet.first' }, provider: {} },
  ];
  expect(open({}).facts.here.map((one) => one.picture)).toEqual([icon, null]);
});

it('says which wallet they said no in', async () => {
  at.wallets = [{ info: { uuid: 'TEST-1', name: 'MetaMask', icon: '' }, provider: {} }];
  const { order } = open({});
  at.used = 'declined';
  expect(await order({ do: 'connect a wallet', id: 'TEST-1' })).toMatchObject({
    result: 'refused',
    words: expect.stringContaining('MetaMask'),
  });
  expect(await order({ do: 'connect a wallet', id: 'TEST-gone' })).toMatchObject({ result: 'refused' });
  expect(order({ do: 'sign out' })).toBeNull();
});

// Catches: a page that says a wallet outlives the phone when it doesn't, and one that calls a passkey copied when nobody said so.
it('says what opens it once this device is lost, and "unknown" where nobody can tell', () => {
  const of = (ways: object, more: object = {}) =>
    outlives({ provider: PROVIDER, wallet: WALLET, ways: { passkeys: [], mail: false, key: false, ...ways }, ...more } as never);
  const [bound, copied, silent] = [false, true, null].map((synced) => ({ credentialId: `p${synced}`, synced }));
  expect(of({ passkeys: [bound] })).toBe('nothing');
  expect(of({ passkeys: [silent] })).toBe('unknown');
  expect(of({ passkeys: [] })).toBe('unknown');
  expect(of({ passkeys: [copied] })).toBe('copied passkey');
  expect(of({ passkeys: [bound, bound] })).toBe('second passkey');
  expect(of({ passkeys: [bound], mail: true })).toBe('mail');
  expect(of({ passkeys: [bound], key: true })).toBe('key');
  expect(of({}, { provider: { ...PROVIDER, noPasskey: true } })).toBe('sign-in');
});

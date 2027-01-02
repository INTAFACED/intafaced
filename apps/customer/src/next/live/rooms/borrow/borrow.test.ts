import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VenueLoan } from '@intafaced/contracts/trade-venue-door';
import type { VenueIntent } from '../../../../features/trade/venue-api';
import type { ApiClient } from '../../../../shared/api';
import type { Known } from '../../../plug';
import { leaveAsked } from '../../pay/asked';
import type { Store } from '../../store';
import { isAsked, openOf, type Asked } from './asked';
import { createBorrow } from './index';

const partial = <T>(some: Partial<T>): T => some as T;
const always = <T>(value: T): Store<T> => ({ read: () => value, watch: () => () => undefined });
const ME = '0x1111111111111111111111111111111111111111',
  EVE = '0x4444444444444444444444444444444444444444';
const OWED: VenueLoan = {
  asset: 'USDC',
  owed: '200.123456',
  charged: '0.123456',
  changes: 1,
  yearly: '0.05',
  most: '0.2',
  least: '20',
  coins: [{ asset: 'BTC', free: '0.08', pledged: '0.02', price: '60000', room: '900', soldBelow: '0.165', sellsAt: '0.75' }],
  sells: { fall: '0.7', price: '18000' },
};

/** The text that the practice exchange gives the wallet: its words in order, sums written out. */
const FIELDS = ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'];
const asks = (intent: VenueIntent, change: { payload?: object; message?: object; form?: object } = {}) => ({
  domain: { name: 'INTAFACED Practice', version: '1', chainId: 421_614 },
  types: { Action: FIELDS.map((name) => ({ name, type: 'string' })) },
  primaryType: 'Action',
  ...change.form,
  message: {
    venue: 'intafaced-practice',
    owner: ME,
    subAccount: '',
    signer: ME,
    signerRole: 'owner',
    kind: intent.kind,
    payload: JSON.stringify({ ...intent, expiresAfter: '1798700000000', ...change.payload }),
    nonce: '7',
    ...change.message,
  },
});
type State = 'accepted' | 'refused' | 'never_sent' | 'lapsed' | 'waiting' | 'elsewhere';
/** An exchange that keeps one book: a wish is done when it was submitted, whatever the answer looked like from here. */
function world({ change = {}, box = new Map<string, string>() }: { change?: Parameters<typeof asks>[1]; box?: Map<string, string> } = {}) {
  const book = new Map<string, { intent: Asked; state: State }>(),
    is = { loses: false, sees: true, signs: 'signed' as 'signed' | 'rejected', loan: OWED, onWallet: () => {}, onPrepare: () => {} },
    signed = vi.fn(),
    settled = vi.fn();
  const api = partial<ApiClient>({
    rest: ((path: string) =>
      Promise.resolve(
        path === '/venue/loan'
          ? { ok: true, data: { venueId: 'practice', value: is.loan, asOf: '2026-12-31T08:00:00Z' } }
          : { ok: false, reason: 'unreachable', message: '' },
      )) as never,
    call: ((_: unknown, { actionKey }: { actionKey: string }) => {
      settled(actionKey);
      if (!is.sees) return Promise.resolve({ ok: false, reason: 'uncertain', message: '' });
      const one = book.get(actionKey);
      if (one?.state === 'waiting') one.state = 'never_sent';
      return Promise.resolve(
        one ? { ok: true, data: { state: one.state, detail: null } } : { ok: false, code: 'trade.venue_action_unknown', message: '' },
      );
    }) as never,
  });
  const acting = () =>
    ({
      owner: ME,
      session: () => null,
      connect: () => Promise.resolve({ status: 'connected', address: ME }),
      say: (words: string) => words,
      sign: (request: unknown) => {
        signed(request);
        is.onWallet();
        return Promise.resolve(is.signs === 'signed' ? { status: 'signed', signature: '0x1' } : { status: 'rejected' });
      },
      venue: {
        release: () => Promise.resolve({ ok: true, data: { state: 'free' } }),
        prepare: ({ intent }: { intent: Asked }) => {
          is.onPrepare();
          book.set(intent.moveKey, { intent, state: 'waiting' });
          return Promise.resolve({
            ok: true,
            data: {
              actionKey: intent.moveKey,
              prepared: {
                venueId: 'practice',
                signer: { role: 'owner', address: ME },
                nonce: '7',
                venueClientOrderId: null,
                typedData: asks(intent, change),
                digest: `0x${'1'.repeat(64)}`,
              },
              reused: false,
              signed: false,
              lastOutcome: null,
            },
          });
        },
        submit: (key: string) => {
          book.get(key)!.state = 'accepted';
          return Promise.resolve(
            is.loses
              ? { ok: false, reason: 'uncertain', message: '' }
              : { ok: true, data: { outcome: { definite: true, accepted: true, venueRef: '7', order: null } } },
          );
        },
      },
    }) as never;
  const open = (brought: string | null = null) =>
    createBorrow({
      api: () => api,
      userId: always<string | null>('one'),
      address: always<string | null>(ME),
      brought: always(brought),
      mayLeave: always<string | null>('500'),
      apart: () => ({ value: [], at: 0 }),
      read: (() => always({ data: null, failure: null, at: 0 })) as never,
      again: vi.fn(),
      moved: vi.fn(),
      loanToPay: { ...always<Known<string | null>>({ is: 'known', value: null, at: 0 }), set: () => true },
      alone: async (_, work) => ({ done: await work() }),
      acting,
      box: {
        getItem: (key) => box.get(key) ?? null,
        setItem: (key, value) => void box.set(key, value),
        removeItem: (key) => void box.delete(key),
      },
      wait: () => Promise.resolve(),
    });
  const done = () => [...book.values()].filter(({ state }) => state === 'accepted').map(({ intent }) => intent);
  return { open, is, box, signed, settled, done };
}
const WISH = { amount: '200', coin: 'BTC', behind: '0.0171', changes: 1 };

beforeEach(() => vi.stubGlobal('crypto', { ...globalThis.crypto, randomUUID: () => `k${Math.random().toString(36).slice(2)}` }));
afterEach(() => vi.unstubAllGlobals());

it('borrows what was read, once, and keeps no note of it afterwards', async () => {
  const w = world();
  expect(await w.open().borrow(WISH)).toBeNull();
  expect(w.done()).toEqual([
    {
      kind: 'borrow',
      asset: 'USDC',
      amount: '200',
      behind: { asset: 'BTC', amount: '0.0171' },
      moveKey: expect.stringMatching(/^loan:/),
      changes: 1,
    },
  ]);
  expect(w.box.size).toBe(0);
});

// Catches: a second loan of the same sum because the answer to the first one was lost, on this page or after it was opened anew.
it('finds out about a lost answer first, and never borrows the same wish twice', async () => {
  const w = world();
  w.is.loses = true;
  expect(await w.open().borrow(WISH)).toBeNull();
  expect(w.done()).toHaveLength(1);

  // Now nobody answers the question either.
  w.is.sees = false;
  expect(await w.open().borrow(WISH)).toMatchObject({ refused: 'next.loan_unsure' });
  expect(w.done()).toHaveLength(2);
  const again = w.open();
  expect(again.open.read()).toEqual({ does: 'borrow', amount: '200' });
  expect(await again.borrow(WISH)).toMatchObject({ refused: 'next.loan_unsure' });
  expect(await again.repay({ amount: 'all', changes: 1 })).toMatchObject({ refused: 'next.loan_unsure' });
  expect(w.done()).toHaveLength(2);
  expect(w.signed).toHaveBeenCalledTimes(2);

  w.is.sees = true;
  w.is.loses = false;
  expect(await again.borrow(WISH)).toMatchObject({ refused: 'next.loan_done_before' });
  expect(w.done()).toHaveLength(2);
  expect(again.open.read()).toBeNull();
});

// Catches: a wallet that signs what our service made up, such as more dollars, another coin behind them, or somebody else's account.
it('hands the wallet nothing that is something else than was read', async () => {
  for (const change of [
    { payload: { amount: '2000' } },
    { payload: { behind: { asset: 'BTC', amount: '1' } } },
    { payload: { behind: { asset: 'HYPE', amount: '0.0171' } } },
    { payload: { asset: 'USDT' } },
    { payload: { kind: 'repay' } },
    { payload: { moveKey: 'loan:other' } },
    { payload: { destination: EVE } },
    { payload: { expiresAfter: 'never' } },
    { payload: { changes: 2 } },
    { message: { signer: EVE } },
    { message: { signerRole: 'agent' } },
    { message: { venue: 'hyperliquid' } },
    { message: { to: EVE } },
    { form: { primaryType: 'TransferWithAuthorization' } },
    { form: { domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: EVE } } },
    { form: { types: {} } },
    { message: { owner: EVE } },
    { message: { kind: 'withdraw' } },
    { message: { subAccount: EVE } },
    { message: { payload: 'no json' } },
  ]) {
    const w = world({ change });
    expect(await w.open().borrow(WISH), JSON.stringify(change)).toMatchObject({ words: expect.stringContaining('Nothing was signed') });
    expect(w.signed).not.toHaveBeenCalled();
    expect(w.done()).toEqual([]);
    expect(w.box.size).toBe(0);
  }
  const back: Asked = { kind: 'repay', asset: 'USDC', amount: '5', moveKey: 'loan:a', changes: 1 };
  expect(isAsked(asks(back), back, ME.toUpperCase().replace('0X', '0x'))).toBe(true);
  expect(isAsked(asks(back, { payload: { behind: { asset: 'BTC', amount: '1' } } }), back, ME)).toBe(false);
  for (const odd of [null, 'text', {}, { message: null }, { message: [] }]) expect(isAsked(odd, back, ME)).toBe(false);
});

// Catches: one wish pressed in two tabs or on two devices that becomes two loans, or is paid back twice.
it('asks for nothing when the loan has changed since the person read it', async () => {
  const w = world();
  const [laptop, phone] = [w.open(), w.open()];
  expect(await laptop.borrow(WISH)).toBeNull();
  w.is.loan = { ...OWED, owed: '400.123456', changes: 2 };
  expect(await phone.borrow(WISH)).toMatchObject({ refused: 'next.loan_changed', words: expect.stringContaining('Nothing changed') });
  expect(await phone.repay({ amount: '100', changes: 1 })).toMatchObject({ refused: 'next.loan_changed' });
  expect(w.signed).toHaveBeenCalledTimes(1);
  expect(await phone.repay({ amount: '100', changes: 2 })).toBeNull();
});

it('says that somebody turned it down, and lets them press again', async () => {
  const w = world();
  w.is.signs = 'rejected';
  const page = w.open();
  expect(await page.borrow(WISH)).toEqual({
    refused: 'next.wallet_rejected',
    words: 'You declined in your wallet. Nothing changed.',
  });
  expect(w.done()).toEqual([]);
  w.is.signs = 'signed';
  expect(await page.borrow(WISH)).toBeNull();
  expect(w.done()).toHaveLength(1);
});

// Catches: a loan taken, or paid back, by a yes in MetaMask to a question that somebody had gone back from.
it.each(['borrow', 'repay'] as const)('%s: changes nothing once they went back before the wallet they brought answered', async (what) => {
  const w = world(),
    page = w.open('MetaMask'),
    press = () => (what === 'borrow' ? page.borrow(WISH) : page.repay({ amount: '50', changes: 1 }));
  w.is.onWallet = leaveAsked;
  expect(await press()).toEqual({ refused: 'next.left', words: 'You went back before it was signed. Nothing changed.' });
  // Our service was asked as well, and that takes it back there for good.
  expect([w.signed.mock.calls.length, w.settled.mock.calls.length, w.done(), w.box.size]).toEqual([1, 1, [], 0]);
  expect(page.open.read()).toBeNull();
  // Gone back while it was still being prepared: no window opens afterwards.
  Object.assign(w.is, { onWallet: () => {}, onPrepare: leaveAsked });
  expect(await press()).toMatchObject({ refused: 'next.left' });
  expect(w.done()).toEqual([]);
  w.is.onPrepare = () => {};
  expect(await press()).toBeNull();
  expect(w.done()).toMatchObject([{ kind: what }]);
});

// Catches: a crumb of interest that stays owed after "all of it", because an hour ended between reading and signing.
it('pays all of it back with a little room for the hour that ends meanwhile, in whole millionths', async () => {
  const w = world();
  expect(await w.open().repay({ amount: 'all', changes: 1 })).toBeNull();
  // 200.123456 + a thousandth of it + a cent, cut after six places
  expect(w.done()).toMatchObject([{ kind: 'repay', amount: '200.333579' }]);
  expect(await w.open().repay({ amount: '50', changes: 1 })).toBeNull();
  expect(w.done()[1]).toMatchObject({ kind: 'repay', amount: '50' });
  w.is.loan = { ...OWED, owed: '0' };
  expect(await w.open().repay({ amount: 'all', changes: 1 })).toMatchObject({ refused: 'next.loan_none' });
});

// Catches: a browser that keeps nothing, where a lost answer would be forgotten and the wish made twice.
it('signs nothing in a browser that can’t keep a note of it', async () => {
  const w = world();
  w.box.set = () => {
    throw new Error('full');
  };
  expect(await w.open().borrow(WISH)).toMatchObject({ words: 'This browser can’t keep what it sends. Nothing changed.' });
  expect(w.signed).not.toHaveBeenCalled();
  expect(openOf({ does: 'withdraw', amount: '1', key: 'a' })).toBeNull();
  expect(openOf({ does: 'repay', amount: '1', key: 'a' })).toEqual({ does: 'repay', amount: '1', key: 'a' });
});

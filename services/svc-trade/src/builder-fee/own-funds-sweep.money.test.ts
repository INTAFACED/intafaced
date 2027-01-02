import { beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  MemoryLedger,
  formatAmount,
  ownFundsCostAccount,
  parseAmount,
  recipes,
  treasuryWallet,
  venueBuilderAccount,
} from '@intafaced/ledger-client';
import { operatorReverse } from '@intafaced/ledger-client/recipes';
import type { UserVenue, UserVenueAccount } from '@intafaced/venue-contracts';
import { HyperliquidTestnetUserVenue, PERP_COLLATERAL_ASSET, type FetchLike } from '@intafaced/venue-hyperliquid';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryOwnFundsSweepStore } from './own-funds-sweep-store.js';
import { bookForgottenSweeps, sweepOwnFunds, type OwnFundsSweepDeps } from './own-funds-sweep.js';
import { apartAtVenue, apartInWallet, putInOf, saysApart, walletReader } from './own-money.js';
import { tradeLedgerOver } from '../ledger-client.js';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';

const a = parseAmount;
const KEY = privateKeyToAccount(keccak256(toHex('intafaced TEST own-funds-sweep builder')));
const BUILDER = KEY.address.toLowerCase();
const WALLET = { walletId: 'test-chain:rewards', address: '0x00000000000000000000000000000000000ce510' };
const USER = '11111111-1111-4111-8111-1111111111d1';

let sim: TestVenueSimulator;
let ledger: MemoryLedger & RecipePoster;
let store: MemoryOwnFundsSweepStore;
let clock: number;
const builderAccount = (): UserVenueAccount => ({ venueId: sim.venue.id, owner: BUILDER, subAccount: null });
const bal = async (ref: Parameters<MemoryLedger['balance']>[0]) => formatAmount((await ledger.balance(ref)).amount);
const signer = {
  address: BUILDER,
  sign: async (typedData: unknown) => {
    const t = typedData as TestVenueTypedData;
    return KEY.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
  },
};
const deps = (over: Partial<OwnFundsSweepDeps> = {}): OwnFundsSweepDeps => ({
  venue: sim,
  builder: BUILDER,
  signer,
  float: a('2'),
  wallet: WALLET,
  store,
  ledger,
  ...over,
});

const apart = (amount: bigint | null) => (amount === null ? null : formatAmount(amount));
const atVenue = async (putIn = '0') => apart(await apartAtVenue({ ...deps(), putIn: a(putIn) }));

const pay = (txHash: string) => {
  const [pending] = sim.pendingWithdrawals();
  expect(sim.settleWithdrawal(pending!.account, pending!.nonce, { outcome: 'done', txHash })).toBe(true);
};

beforeEach(() => {
  clock = Date.UTC(2026, 10, 14, 13);
  sim = new TestVenueSimulator({ clock: () => new Date((clock += 1000)), markets: TEST_VENUE_MARKETS });
  ledger = tradeLedgerOver(new MemoryLedger());
  store = new MemoryOwnFundsSweepStore();
});

describe('sweepOwnFunds', () => {
  it('sweeps against the Hyperliquid adapter using its withdrawal asset (USDC-PERP) while reading and booking USDC on the ledger', async () => {
    const now = Date.UTC(2026, 10, 14, 14);
    const exchangeBodies: Record<string, unknown>[] = [];
    let ledgerUpdates: unknown[] = [];
    const fakeFetch: FetchLike = async (url, init) => {
      const body = JSON.parse(init.body) as Record<string, unknown>;
      if (url.endsWith('/info')) {
        if (body.type === 'clearinghouseState') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ marginSummary: { accountValue: '10' }, withdrawable: '10', assetPositions: [], time: now }),
          };
        }
        if (body.type === 'spotClearinghouseState') {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ balances: [{ coin: 'USDC', total: '10', hold: '0' }] }),
          };
        }
        if (body.type === 'userNonFundingLedgerUpdates') {
          return { ok: true, status: 200, text: async () => JSON.stringify(ledgerUpdates) };
        }
        if (body.type === 'userAbstraction') return { ok: true, status: 200, text: async () => JSON.stringify('default') };
        return { ok: false, status: 400, text: async () => `unexpected info ${String(body.type)}` };
      }
      exchangeBodies.push(body);
      return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'ok', response: { type: 'default' } }) };
    };

    const hl = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: fakeFetch, clock: () => new Date(now) });
    await ledger.post(
      recipes.builderFeeEarn({
        venueId: hl.venue.id,
        venueAccount: '0xtrader',
        fillId: 'hl-f1',
        assetId: 'USDC',
        amount: a('10'),
        userId: USER,
      }),
    );
    await ledger.post(recipes.builderFeeReceive({ venueId: hl.venue.id, claimId: 'hl-c1', assetId: 'USDC', amount: a('10') }));

    const sent = await sweepOwnFunds(deps({ venue: hl }));
    expect(sent).toEqual({ status: 'sent', key: `own-funds-sweep:${hl.venue.id}:1` });
    const open = await store.open(hl.venue.id);
    expect(open?.prepared.intent).toMatchObject({
      kind: 'withdraw',
      asset: PERP_COLLATERAL_ASSET,
      amount: a('8'),
      destination: WALLET.address,
    });
    expect(exchangeBodies).toHaveLength(1);
    expect(exchangeBodies[0]?.action).toMatchObject({ type: 'withdraw3', destination: WALLET.address, amount: '8' });

    ledgerUpdates = [
      {
        time: now + 1000,
        hash: `0x${'0b'.repeat(32)}`,
        delta: { type: 'withdraw', usdc: '7', nonce: Number(open!.prepared.nonce) * 1000, fee: '1' },
      },
    ];
    expect(await sweepOwnFunds(deps({ venue: hl }))).toMatchObject({ status: 'posted', moved: '8' });
    expect(exchangeBodies).toHaveLength(1);
    expect(await bal(venueBuilderAccount(hl.venue.id, 'USDC'))).toBe('-2');
    expect(await bal(treasuryWallet(WALLET.walletId, 'USDC'))).toBe('-7');
    expect(await bal(ownFundsCostAccount('network-fee', 'test-chain', 'USDC'))).toBe('-1');
  });

  it('on Hyperliquid reads only the perp withdrawable balance (USDC-PERP), never spot USDC', async () => {
    const now = Date.UTC(2026, 10, 14, 15);
    const fakeFor = (perpWithdrawable: string, spotUsdc: string | null) => {
      const exchangeBodies: Record<string, unknown>[] = [];
      const fetch: FetchLike = async (url, init) => {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        if (url.endsWith('/info')) {
          if (body.type === 'clearinghouseState') {
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  marginSummary: { accountValue: perpWithdrawable },
                  withdrawable: perpWithdrawable,
                  assetPositions: [],
                  time: now,
                }),
            };
          }
          if (body.type === 'spotClearinghouseState') {
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ balances: spotUsdc ? [{ coin: 'USDC', total: spotUsdc, hold: '0' }] : [] }),
            };
          }
          if (body.type === 'userAbstraction') return { ok: true, status: 200, text: async () => JSON.stringify('default') };
          return { ok: false, status: 400, text: async () => `unexpected info ${String(body.type)}` };
        }
        exchangeBodies.push(body);
        return { ok: true, status: 200, text: async () => JSON.stringify({ status: 'ok', response: { type: 'default' } }) };
      };
      return { venue: new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, clock: () => new Date(now) }), exchangeBodies };
    };

    const spotOnly = fakeFor('0', '10');
    await ledger.post(
      recipes.builderFeeEarn({
        venueId: spotOnly.venue.venue.id,
        venueAccount: '0xtrader',
        fillId: 'hl-spot-only',
        assetId: 'USDC',
        amount: a('10'),
        userId: USER,
      }),
    );
    await ledger.post(
      recipes.builderFeeReceive({ venueId: spotOnly.venue.venue.id, claimId: 'hl-c-spot', assetId: 'USDC', amount: a('10') }),
    );
    expect(await sweepOwnFunds(deps({ venue: spotOnly.venue }))).toEqual({ status: 'nothing_above_float', held: a('0') });
    expect(spotOnly.exchangeBodies).toHaveLength(0);

    const perpOnly = fakeFor('10', null);
    expect(await sweepOwnFunds(deps({ venue: perpOnly.venue }))).toEqual({
      status: 'sent',
      key: `own-funds-sweep:${perpOnly.venue.venue.id}:1`,
    });
    expect(perpOnly.exchangeBodies).toHaveLength(1);
    expect(perpOnly.exchangeBodies[0]?.action).toMatchObject({ type: 'withdraw3', amount: '8', destination: WALLET.address });
  });

  it('maps a settled withdrawal of the venue withdrawal asset (USDC-PERP) to the ledger USDC account, and holds an asset mismatch', async () => {
    sim.venue = { ...sim.venue, withdrawalAssets: { USDC: PERP_COLLATERAL_ASSET } };
    sim.deposit(builderAccount(), PERP_COLLATERAL_ASSET, a('10'), 'TEST-claim-perp-1');
    await ledger.post(
      recipes.builderFeeEarn({
        venueId: sim.venue.id,
        venueAccount: '0xtrader',
        fillId: 'f-perp-1',
        assetId: 'USDC',
        amount: a('10'),
        userId: USER,
      }),
    );
    await ledger.post(recipes.builderFeeReceive({ venueId: sim.venue.id, claimId: 'c-perp-1', assetId: 'USDC', amount: a('10') }));

    const sent = await sweepOwnFunds(deps());
    expect(sent).toEqual({ status: 'sent', key: `own-funds-sweep:${sim.venue.id}:1` });
    expect(sim.pendingWithdrawals()[0]!.withdrawal).toMatchObject({ asset: PERP_COLLATERAL_ASSET, amount: a('8') });

    pay('0xperp1');
    const wrongAssetVenue = Object.assign(Object.create(Object.getPrototypeOf(sim)) as TestVenueSimulator, sim, {
      withdrawal: async (acct: UserVenueAccount, nonce: string) => {
        const read = await sim.withdrawal(acct, nonce);
        return { ...read, value: read.value ? { ...read.value, asset: 'USDT' } : null };
      },
    });
    expect(await sweepOwnFunds(deps({ venue: wrongAssetVenue }))).toEqual({
      status: 'held',
      key: `own-funds-sweep:${sim.venue.id}:1`,
      reason: 'trade.own_funds_sweep_asset_mismatch',
    });
    expect(ledger.journal().filter((t) => t.reason === 'treasury.own_funds.moved')).toHaveLength(0);

    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'posted', moved: '8' });
    expect(await bal(venueBuilderAccount(sim.venue.id, 'USDC'))).toBe('-1');
    expect(await bal(treasuryWallet(WALLET.walletId, 'USDC'))).toBe('-7.75');
    expect(await bal(ownFundsCostAccount('venue-withdrawal-fee', sim.venue.id, 'USDC'))).toBe('-1');
    expect(await bal(ownFundsCostAccount('network-fee', 'test-chain', 'USDC'))).toBe('-0.25');
  });
});

/** Every way our fee can go wrong between the exchange and our wallet. What counts after each: it left once, and both sides say the same. */
describe('our fee on its way to our wallet', () => {
  const over = (calls: Partial<Record<keyof UserVenue, unknown>>): UserVenue =>
    new Proxy(sim as UserVenue, {
      get: (venue, name) => {
        const own = calls[name as keyof UserVenue] ?? Reflect.get(venue, name, venue);
        return typeof own === 'function' ? own.bind(venue) : own;
      },
    });
  const forgotten = (more: Partial<Parameters<typeof bookForgottenSweeps>[0]> = {}) =>
    bookForgottenSweeps({ ...deps(), ledger, settled: new Set(), ...more });
  const moves = () => ledger.journal().filter((t) => t.reason === 'treasury.own_funds.moved');
  const left = async () => (await sim.departures(builderAccount())).value.length + sim.pendingWithdrawals().length;
  /** What the exchange holds for us and what our books say it holds, and what our wallet has by the books. */
  const agree = async () => {
    const there = (await sim.balances(builderAccount())).value.find((b) => b.asset === 'USDC')!.free;
    expect(await bal(venueBuilderAccount(sim.venue.id, 'USDC'))).toBe(formatAmount(-there));
  };
  const earnAndClaim = async (n: number, amount: string) => {
    const [venueId, assetId] = [sim.venue.id, 'USDC'];
    sim.deposit(builderAccount(), assetId, a(amount), `TEST-claim-${n}`);
    await ledger.post(
      recipes.builderFeeEarn({ venueId, venueAccount: '0xtrader', fillId: `f-${n}`, assetId, amount: a(amount), userId: USER }),
    );
    await ledger.post(recipes.builderFeeReceive({ venueId, claimId: `c-${n}`, assetId, amount: a(amount) }));
  };
  const once = async (wallet = '-7.75') => {
    expect(await left()).toBe(1);
    expect(moves()).toHaveLength(1);
    expect(await bal(treasuryWallet(WALLET.walletId, 'USDC'))).toBe(wallet);
    await agree();
  };
  beforeEach(() => earnAndClaim(1, '10'));

  // Catches: a second withdrawal after an answer that got lost, whether the first one arrived or not.
  it.each([true, false])('a lost answer (it arrived: %s) is settled by looking, and it leaves once', async (arrives) => {
    const lost = over({
      submit: async (...sent: Parameters<UserVenue['submit']>) => {
        if (arrives) await sim.submit(...sent);
        return { definite: false, reason: 'connection_lost' };
      },
    });
    expect(await sweepOwnFunds(deps({ venue: lost }))).toMatchObject({ status: 'sent' });
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: arrives ? 'pending' : 'resent' });
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'pending' });
    pay('0xlost');
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'posted' });
    await once();
  });

  // Catches: money that left under a name nobody wrote down, or that is sent anew under another one after the restart.
  it('a crash between writing it down and sending it: after the restart the same one goes out', async () => {
    const dies = over({ submit: () => Promise.reject(new Error('the service died')) });
    await expect(sweepOwnFunds(deps({ venue: dies }))).rejects.toThrow('died');
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'resent', key: `own-funds-sweep:${sim.venue.id}:1` });
    pay('0xcrash');
    await sweepOwnFunds(deps());
    await once();
  });

  // Catches: the move booked twice because its row didn't hear that the books have it, or held for good because the books were shut.
  it('a crash between booking it and writing that down, and a frozen ledger: booked once, when it can be', async () => {
    await sweepOwnFunds(deps());
    pay('0xbooked');
    const frozen: OwnFundsSweepDeps['ledger'] = {
      balance: (ref) => ledger.balance(ref),
      postRecipe: () => Promise.reject(Object.assign(new Error('frozen'), { code: 'ledger.frozen' })),
    };
    expect(await sweepOwnFunds(deps({ ledger: frozen }))).toMatchObject({ status: 'held' });
    const forgets = new Proxy(store, {
      get: (kept, name) =>
        name === 'update'
          ? () => Promise.reject(new Error('the service died'))
          : (Reflect.get(kept, name, kept) as () => unknown).bind(kept),
    });
    await expect(sweepOwnFunds(deps({ store: forgets }))).rejects.toThrow('died');
    expect(moves()).toHaveLength(1);
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'posted' });
    await once();
  });

  // Catches: a withdrawal that failed at the exchange booked as if it had arrived.
  it('one that the exchange gives back is not booked, and the next one brings all of it', async () => {
    await sweepOwnFunds(deps());
    const [pending] = sim.pendingWithdrawals();
    sim.settleWithdrawal(pending!.account, pending!.nonce, { outcome: 'failed' });
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'failed' });
    expect(moves()).toHaveLength(0);
    await agree();
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'sent', key: `own-funds-sweep:${sim.venue.id}:2` });
    pay('0xsecond');
    await sweepOwnFunds(deps());
    await once();
  });

  // Catches: fees in more decimals than the exchange takes, which it refused on every run, so nothing ever left.
  it('takes what the exchange can take, and leaves the rest for the next time', async () => {
    await earnAndClaim(2, '0.00000091');
    sim.venue = { ...sim.venue, withdrawalDecimals: 6 };
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'sent' });
    expect(formatAmount(sim.pendingWithdrawals()[0]!.withdrawal.amount)).toBe('8');
  });

  // Catches: our books saying for good that money lies at the exchange which is in our wallet, because the database came back to a minute before it left.
  it('a database that came back to before it was sent: found at the exchange, booked once, nothing sent again', async () => {
    await sweepOwnFunds(deps());
    pay('0xforgotten');
    expect(await atVenue()).toBeNull();
    store = new MemoryOwnFundsSweepStore();
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'nothing_above_float' });
    expect(moves()).toHaveLength(0);
    // Catches: a wrong book that stays green. Every entry balances here, and 9 that left still count as lying at the exchange.
    expect(await atVenue()).toBe('-9');

    const settled = new Set<string>();
    expect(await forgotten({ settled })).toMatchObject({ status: 'booked' });
    expect(await forgotten({ settled })).toEqual({ status: 'nothing_forgotten' });
    expect(await forgotten()).toEqual({ status: 'nothing_forgotten' });
    expect(await atVenue()).toBe('0');
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'nothing_above_float' });
    await once();

    // And what is earned after the comeback leaves as always.
    await earnAndClaim(2, '5');
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'sent', key: `own-funds-sweep:${sim.venue.id}:1` });
    pay('0xnext');
    await sweepOwnFunds(deps());
    expect(await forgotten()).toEqual({ status: 'nothing_forgotten' });
    expect(moves()).toHaveLength(2);
    await agree();
  });

  // Catches: a transfer taken out of our books by mistake while every check stays green, as its entries do balance.
  it('one whose booking was reversed is said to be missing at the exchange', async () => {
    await sweepOwnFunds(deps());
    pay('0xreversed');
    await sweepOwnFunds(deps());
    expect(await atVenue()).toBe('0');
    const { id: originalTxId } = moves()[0]!;
    const { entries } = recipes.ownFundsMove({
      from: { kind: 'venue-builder-account', venueId: sim.venue.id },
      to: { kind: 'treasury-wallet', walletId: WALLET.walletId },
      assetId: 'USDC',
      amount: a('7.75'),
      costs: [
        { kind: 'venue-withdrawal-fee', paidTo: sim.venue.id, amount: a('1') },
        { kind: 'network-fee', paidTo: 'test-chain', amount: a('0.25') },
      ],
      reference: '0xreversed',
    });
    await ledger.post(operatorReverse({ originalTxId, entries, ordinal: '1', why: 'TEST mistake', caseRef: 'TEST-1' }));
    expect(await atVenue()).toBe('-9');
  });

  // Catches: money in one of our two places that no booking explains, in either direction, while every check of ours stays green.
  it('our books are held against what really lies at the exchange and in our wallet, and what we put in ourselves is no fee', async () => {
    const [venueId, wallet] = [sim.venue.id, WALLET];
    const inWallet = async (there: string, putIn = '0') =>
      apart(await apartInWallet({ venueId, wallet, store, ledger, there: a(there), putIn: putInOf(putIn, 'TEST') }));
    expect([await atVenue(), await inWallet('0')]).toEqual(['0', '0']);
    sim.deposit(builderAccount(), 'USDC', a('100.000001'), 'TEST-by-hand');
    expect([await atVenue(), await atVenue('100.000001'), await atVenue('100.000002')]).toEqual(['100.000001', '0', '-0.000001']);

    await sweepOwnFunds(deps());
    // On its way the two sides speak of different moments, and that is no "they agree".
    expect([await atVenue('100.000001'), await inWallet('0')]).toEqual([null, null]);
    expect([null, 0n, a('-5')].map(saysApart)).toEqual([undefined, null, '-5']);
    pay('0xwallet');
    await sweepOwnFunds(deps());
    expect([await atVenue('100.000001'), await inWallet('7.75'), await inWallet('7.749999'), await inWallet('57.75')]).toEqual([
      '0',
      '0',
      '-0.000001',
      '50',
    ]);
    expect(await inWallet('57.75', '50')).toBe('0');
  });

  // Catches: a wallet nobody can read taken for an empty one, and a mistyped setting taken for zero.
  it('what is not set is unknown, and what is set wrongly is refused', async () => {
    const coin = `42161:${WALLET.address}:6`;
    expect(walletReader('', '', WALLET.address)).toBeNull();
    for (const [url, named] of [
      ['https://node.example', ''],
      ['', coin],
      ['https://node.example', `${WALLET.address}:6`],
    ])
      expect(() => walletReader(url!, named!, WALLET.address)).toThrow('set together');
    // The address of a node can hold a key, so it is in no message of ours.
    await expect(walletReader('http://127.0.0.1:1/TEST-KEY', coin, WALLET.address)!()).rejects.toThrow(
      /^our wallet could not be read: \w+$/,
    );
    expect(() => putInOf('-5', 'TEST')).toThrow('TEST is an amount');
  }, 30_000);

  // Catches: one that the exchange answered with a no and paid all the same, left out of our books for good.
  it('one that was refused when it was asked again, and had left the first time, is booked', async () => {
    await sweepOwnFunds(deps());
    const unlisted = over({
      withdrawal: async () => ({ value: null, asOf: new Date(clock) }),
      submit: async () => ({
        definite: true,
        accepted: false,
        refusal: { venueId: sim.venue.id, code: 'nonce_rejected', detail: 'nonce too low' },
        asOf: new Date(clock),
      }),
    });
    expect(await sweepOwnFunds(deps({ venue: unlisted }))).toMatchObject({ status: 'refused' });
    expect(await forgotten()).toEqual({ status: 'nothing_forgotten' });
    pay('0xrefused');
    expect(await forgotten()).toMatchObject({ status: 'booked' });
    expect(await forgotten()).toEqual({ status: 'nothing_forgotten' });
    await once();
  });

  // Catches: money booked to our wallet although nobody knows that it went there.
  it('one that went elsewhere, or nobody knows where, is told and never booked', async () => {
    await sweepOwnFunds(deps());
    pay('0xelsewhere');
    store = new MemoryOwnFundsSweepStore();
    for (const [destination, reason] of [
      [null, 'trade.own_funds_destination_unknown'],
      ['0x00000000000000000000000000000000000bad00', 'trade.own_funds_sweep_destination_mismatch'],
    ]) {
      const venue = over({
        withdrawal: async (...asked: Parameters<UserVenue['withdrawal']>) => {
          const read = await sim.withdrawal(...asked);
          return { ...read, value: { ...read.value!, destination } };
        },
      });
      expect(await forgotten({ venue })).toMatchObject({ status: 'unexplained', withdrawals: [{ reason }] });
    }
    expect(moves()).toHaveLength(0);
  });
});

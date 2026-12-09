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
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import { HyperliquidTestnetUserVenue, PERP_COLLATERAL_ASSET, type FetchLike } from '@intafaced/venue-hyperliquid';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { MemoryOwnFundsSweepStore } from './own-funds-sweep-store.js';
import { sweepOwnFunds, type OwnFundsSweepDeps } from './own-funds-sweep.js';
import { tradeLedgerOver } from '../ledger-client.js';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';

/**
 * Move own funds (OWNER 288 Q4; launch money model): our builder fees, claimed into our builder account at the TEST venue,
 * swept above the float to our TEST wallet, and posted once from the venue's own withdrawal record with its costs. TEST
 * keys and amounts only.
 */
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

const pay = (txHash: string) => {
  const [pending] = sim.pendingWithdrawals();
  expect(sim.settleWithdrawal(pending!.account, pending!.nonce, 'done', txHash)).toBe(true);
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
      { time: now + 1000, hash: '0x02', delta: { type: 'withdraw', usdc: '8', nonce: Number(open!.prepared.nonce), fee: '1' } },
    ];
    expect(await sweepOwnFunds(deps({ venue: hl }))).toEqual({ status: 'pending', key: `own-funds-sweep:${hl.venue.id}:1` });
    expect(exchangeBodies).toHaveLength(1);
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

    // If the venue reports a done withdrawal for an unexpected asset, the sweep holds and posts nothing.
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

    // With the matching venue withdrawal asset (USDC-PERP), it posts to the ledger's USDC accounts.
    expect(await sweepOwnFunds(deps())).toMatchObject({ status: 'posted', moved: '8' });
    expect(await bal(venueBuilderAccount(sim.venue.id, 'USDC'))).toBe('-1');
    expect(await bal(treasuryWallet(WALLET.walletId, 'USDC'))).toBe('-7.75');
    expect(await bal(ownFundsCostAccount('venue-withdrawal-fee', sim.venue.id, 'USDC'))).toBe('-1');
    expect(await bal(ownFundsCostAccount('network-fee', 'test-chain', 'USDC'))).toBe('-0.25');
  });
});

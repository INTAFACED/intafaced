import { describe, expect, it } from 'vitest';
import { HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import { decodeVenueWire, type VenueIntent } from '@intafaced/venue-contracts';
import { toTokenUnits, transferCalldata } from '../../protocol';
import { RECORDED_OWNER, recordedVenueSummary, recordedVenueWithdrawal } from '../venue/recorded-venue.testkit';
import { followWithdrawal, moveOutRefusal, moveOutWithdrawal, parseKeptWithdrawal } from './move-out';

// The move out of the trading account on the Hyperliquid TEST venue (J-derivatives-25 #10 #11). The venue's
// answers are recorded ones, read by the real adapter: the summary's asset from J-derivatives-03's run, and the
// withdrawal's ledger entry (`pending`, no fee for the network, no transaction) from the venue's documented answer.

const account = { venueId: 'hyperliquid-testnet', owner: RECORDED_OWNER, subAccount: null } as const;
const NONCE = '1796338800000';
const USDC_DECIMALS = 6;
const PAY_IN = '0x2222222222222222222222222222222222222222';

describe('J-derivatives-25 #10 #11: the move out on the Hyperliquid TEST venue', () => {
  it("prepares the room's own withdraw intent: the asset is the one the venue's summary names", async () => {
    const summary = await recordedVenueSummary('J-derivatives-03-hl-venue');
    expect(summary.asset).toBe('USDC-PERP');
    expect(moveOutRefusal('12.5', summary.withdrawable ?? null)).toBeNull();
    const { intent, stepUpFields } = moveOutWithdrawal(summary.asset, '12.5', RECORDED_OWNER, 'withdraw:test-user:move-out');
    // The door binds the second factor to the intent's asset: the two are the same value.
    expect(stepUpFields.asset).toBe(intent.asset);
    // A withdrawal is prepared with no venue answer: the adapter is asked nothing.
    const venue = new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch: async () => {
        throw new Error('a withdrawal is prepared with no venue answer');
      },
    });
    const prepared = await venue.prepare(account, { role: 'owner', address: RECORDED_OWNER }, decodeVenueWire<VenueIntent>(intent));
    const typed = prepared.typedData as { primaryType: string; message: { destination: string; amount: string } };
    expect(typed.primaryType).toBe('HyperliquidTransaction:Withdraw');
    expect(typed.message.destination).toBe(RECORDED_OWNER);
    expect(typed.message.amount).toBe('12.5');
    // What the room asked before: a withdrawal of `USDC`, which this venue refuses after the second factor.
    await expect(
      venue.prepare(account, { role: 'owner', address: RECORDED_OWNER }, decodeVenueWire<VenueIntent>({ ...intent, asset: 'USDC' })),
    ).rejects.toThrow(/move spot funds to the perpetual account first/);
  });

  it('follows a withdrawal the venue reports only as a debit until it reaches the wallet, then sends what arrived once', async () => {
    const w = await recordedVenueWithdrawal('J-derivatives-25-hl-withdraw', NONCE);
    // The venue's own answer: the debit, pending, with no network fee and no paying transaction.
    expect(w).toMatchObject({ nonce: NONCE, amount: '12.5', status: 'pending', networkFee: { known: false } });
    expect(w?.txHash).toBeUndefined();

    // The wallet's pay-in token balance before the signature, then as its chain reports it: the bridge pays 11.5 (the
    // amount less the venue's 1.0 fee) on the third read.
    const before = 3_000_000n;
    const balances = [before, before, before + 11_500_000n];
    let reads = 0;
    let pauses = 0;
    const out = await followWithdrawal({
      read: async () => w,
      balance: async () => balances[Math.min(reads++, balances.length - 1)]!,
      before: before.toString(),
      tokenDecimals: USDC_DECIMALS,
      pause: async () => {
        pauses += 1;
      },
      waitMs: 180_000,
      everyMs: 1_500,
      now: () => 0,
    });
    expect(out.arrival).toEqual({ at: 'arrived', amount: '11.5' });
    expect(pauses).toBe(2);
    // The one send the room signs: exactly what arrived, to the pay-in address.
    const units = toTokenUnits(out.arrival.at === 'arrived' ? out.arrival.amount : '', USDC_DECIMALS);
    expect(units).toBe(11_500_000n);
    expect(transferCalldata(PAY_IN, units!)).toBe(
      `0xa9059cbb${PAY_IN.slice(2).padStart(64, '0')}${(11_500_000).toString(16).padStart(64, '0')}`,
    );
  });

  it('never sends more than the withdrawal, and keeps waiting (the withdrawal kept) while nothing has arrived', async () => {
    const w = await recordedVenueWithdrawal('J-derivatives-25-hl-withdraw', NONCE);
    const more = await followWithdrawal({
      read: async () => w,
      balance: async () => 50_000_000n,
      before: '0',
      tokenDecimals: USDC_DECIMALS,
      pause: async () => undefined,
      waitMs: 0,
      everyMs: 0,
      now: () => 0,
    });
    expect(more.arrival).toEqual({ at: 'arrived', amount: '12.5' });
    let t = 0;
    const none = await followWithdrawal({
      read: async () => w,
      balance: async () => 3_000_000n,
      before: '3000000',
      tokenDecimals: USDC_DECIMALS,
      pause: async () => {
        t += 1_500;
      },
      waitMs: 180_000,
      everyMs: 1_500,
      now: () => t,
    });
    expect(none.arrival).toEqual({ at: 'waiting' });
    // With no balance read before the signature, nothing is taken as arrived.
    const unread = await followWithdrawal({
      read: async () => w,
      balance: async () => 50_000_000n,
      before: null,
      tokenDecimals: USDC_DECIMALS,
      pause: async () => undefined,
      waitMs: 0,
      everyMs: 0,
      now: () => 0,
    });
    expect(unread.arrival).toEqual({ at: 'waiting' });
  });

  it('keeps the TEST venue path: a paid withdrawal with its network fee sends that amount less the fee, no chain read', async () => {
    const paid = {
      nonce: '7',
      asset: 'USDC',
      amount: '451.75',
      destination: RECORDED_OWNER,
      status: 'done' as const,
      fee: { known: true as const, value: '1' },
      networkFee: { known: true as const, value: '0.25' },
      txHash: '0xabc',
    };
    let chain = 0;
    const out = await followWithdrawal({
      read: async () => paid,
      balance: async () => {
        chain += 1;
        return null;
      },
      before: null,
      tokenDecimals: USDC_DECIMALS,
      pause: async () => undefined,
      waitMs: 180_000,
      everyMs: 1_500,
    });
    expect(out.arrival).toEqual({ at: 'arrived', amount: '451.5' });
    expect(chain).toBe(0);
    const failed = await followWithdrawal({
      read: async () => ({ ...paid, status: 'failed' as const }),
      balance: async () => null,
      before: null,
      tokenDecimals: USDC_DECIMALS,
      pause: async () => undefined,
      waitMs: 0,
      everyMs: 0,
    });
    expect(failed.arrival).toEqual({ at: 'failed' });
  });

  it('reads back the withdrawal it keeps by nonce, and nothing else', () => {
    expect(parseKeptWithdrawal(JSON.stringify({ nonce: NONCE, amount: '12.5', before: '3000000' }))).toEqual({
      nonce: NONCE,
      amount: '12.5',
      before: '3000000',
    });
    expect(parseKeptWithdrawal(JSON.stringify({ nonce: NONCE, amount: '12.5', before: null }))?.before).toBeNull();
    expect(parseKeptWithdrawal('{')).toBeNull();
    expect(parseKeptWithdrawal(JSON.stringify({ amount: '1' }))).toBeNull();
    expect(parseKeptWithdrawal(null)).toBeNull();
  });
});

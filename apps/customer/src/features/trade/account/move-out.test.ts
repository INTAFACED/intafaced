import { describe, expect, it } from 'vitest';
import type { VenueWithdrawal } from '../../protocol';
import {
  dropWithdrawal,
  followWithdrawal,
  keepWithdrawal,
  moveOutRefusal,
  paidToWallet,
  parseKeptWithdrawals,
  payoutChainRefusal,
} from './move-out';
import { parseReceipt } from '../../protocol';

describe('moveOutRefusal (J-derivatives-25 #10)', () => {
  it('takes exactly the venue’s withdrawable figure and refuses the smallest amount above it', () => {
    expect(moveOutRefusal('451.75', '451.75')).toBeNull();
    expect(moveOutRefusal('451.750001', '451.75')).toBe('above');
    expect(moveOutRefusal('0.01', '0')).toBe('above');
  });
  it('refuses with no figure from the venue, and an amount that is not above zero', () => {
    expect(moveOutRefusal('1', null)).toBe('unreported');
    expect(moveOutRefusal(null, '10')).toBe('amount');
    expect(moveOutRefusal('0', '10')).toBe('amount');
  });
});

describe('payoutChainRefusal (#13178)', () => {
  it('passes a venue paying on the pay-in’s chain, and refuses another chain or none named', () => {
    expect(payoutChainRefusal(84532, 84532)).toBeNull();
    expect(payoutChainRefusal(421614, 84532)).toBe('other');
    expect(payoutChainRefusal(null, 84532)).toBe('undeclared');
  });
});

describe('the withdrawals a move out keeps on their way (#13279)', () => {
  const a = { nonce: '1', amount: '12.5' };
  const b = { nonce: '2', amount: '10' };
  it('keeps a second beside the first and drops each by its nonce', () => {
    const both = keepWithdrawal(keepWithdrawal([], a), b);
    expect(both).toEqual([a, b]);
    expect(keepWithdrawal(both, a)).toEqual([b, a]);
    expect(dropWithdrawal(both, '1')).toEqual([b]);
  });
  it('reads a list, one kept before the room kept a list as a list of one, and an older starting balance as nothing', () => {
    expect(parseKeptWithdrawals(JSON.stringify([a, b]))).toEqual([a, b]);
    expect(parseKeptWithdrawals(JSON.stringify(a))).toEqual([a]);
    expect(parseKeptWithdrawals(JSON.stringify([{ ...a, before: '3000000' }]))).toEqual([a]);
    expect(parseKeptWithdrawals('not json')).toEqual([]);
    expect(parseKeptWithdrawals(null)).toEqual([]);
  });
});

const OWNER = '0x1111111111111111111111111111111111111111';
const TOKEN = '0x3333333333333333333333333333333333333333';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const word = (hex: string) => `0x${hex.replace(/^0x/, '').padStart(64, '0')}`;
const transfer = (units: bigint, to = OWNER, token = TOKEN) => ({
  address: token,
  topics: [TRANSFER, word('0x4444444444444444444444444444444444444444'), word(to)],
  data: word(units.toString(16)),
});

describe('paidToWallet: what the venue’s payout transaction paid the wallet (#13280)', () => {
  it('sums the pay-in token’s transfers to the wallet, and nothing else in the transaction', () => {
    const logs = [
      transfer(11_500_000n),
      transfer(7_000_000n, OWNER, '0x5555555555555555555555555555555555555555'),
      transfer(2_000_000n, '0x5555555555555555555555555555555555555555'),
    ];
    expect(paidToWallet(parseReceipt({ status: '0x1', logs }), TOKEN.toUpperCase().replace('0X', '0x'), OWNER)).toBe(11_500_000n);
  });
  it('sees no payout in a receipt not there, reverted, or paying the wallet none of the token', () => {
    expect(paidToWallet(null, TOKEN, OWNER)).toBeNull();
    expect(paidToWallet(parseReceipt({ status: '0x0', logs: [transfer(1n)] }), TOKEN, OWNER)).toBeNull();
    expect(paidToWallet(parseReceipt({ status: '0x1', logs: [] }), TOKEN, OWNER)).toBeNull();
  });
});

describe('followWithdrawal takes only the venue’s own payout as the arrival (#13280)', () => {
  const debit: VenueWithdrawal = {
    nonce: '1',
    asset: 'USDC-PERP',
    amount: '12.5',
    destination: OWNER,
    status: 'pending',
    fee: { known: false },
    networkFee: { known: false },
  };
  const follow = (records: (VenueWithdrawal | null)[], paid: (hash: string) => bigint | null, waitMs = 10) => {
    let t = 0;
    let i = 0;
    const asked: string[] = [];
    return followWithdrawal({
      read: async () => records[Math.min(i++, records.length - 1)] ?? null,
      paid: async (hash) => (asked.push(hash), paid(hash)),
      tokenDecimals: 6,
      pause: async (ms) => void (t += ms),
      now: () => t,
      waitMs,
      everyMs: 1,
    }).then((r) => ({ ...r, asked }));
  };
  it('waits while the venue reports only the debit, whatever reaches the wallet', async () => {
    const r = await follow([debit], () => 99_000_000n);
    expect(r.arrival).toEqual({ at: 'waiting' });
    expect(r.asked).toEqual([]);
  });
  it('takes what the payout the venue names paid, never more than the withdrawal', async () => {
    const named = { ...debit, txHash: '0xab' };
    expect((await follow([debit, named], () => 11_500_000n)).arrival).toEqual({ at: 'arrived', amount: '11.5' });
    expect((await follow([named], () => 20_000_000n)).arrival).toEqual({ at: 'arrived', amount: '12.5' });
    expect((await follow([named], () => null)).arrival).toEqual({ at: 'waiting' });
  });
  it('takes the venue’s paid figure less its network fee, and a failure, without reading the chain', async () => {
    const paid = { ...debit, status: 'done' as const, networkFee: { known: true as const, value: '0.25' }, txHash: '0xab' };
    const r = await follow([paid], () => 1n);
    expect(r.arrival).toEqual({ at: 'arrived', amount: '12.25' });
    expect(r.asked).toEqual([]);
    expect((await follow([{ ...debit, status: 'failed' }], () => 1n)).arrival).toEqual({ at: 'failed' });
  });
});

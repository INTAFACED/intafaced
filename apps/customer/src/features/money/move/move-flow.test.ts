import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { venueAccountSummarySchema } from '@intafaced/contracts/trade-venue-door';
import {
  feeRow,
  followDeposit,
  followWithdrawal,
  receiptFees,
  retryAsk,
  sendVenueWithdrawal,
  withdrawKey,
  withdrawWays,
  arrivesOf,
  defaultWay,
  type WithdrawAsk,
} from './move-flow';

const OWNER = '0xAbCdEf0000000000000000000000000000000001';
const ASK: WithdrawAsk = {
  owner: OWNER,
  asset: venueAccountSummarySchema.shape.asset.parse('USDC'),
  amount: '25',
  destination: OWNER,
  key: withdrawKey(OWNER, 1762678800000),
  way: withdrawWays(null)[0]!,
};
const PREPARED = {
  ok: true as const,
  data: {
    actionKey: 'action:1',
    prepared: {
      nonce: '1762678800001',
      digest: '0xdigest',
      typedData: { domain: { name: 'TEST' }, types: {}, primaryType: 'Withdraw', message: {} },
    },
  },
};
const refusal = (reason: string, message = 'no') => ({ ok: false as const, reason, message, code: 'trade.test' });
const outcome = (o: unknown) => ({ ok: true as const, data: { outcome: o } });

function venue(prepare: unknown, submit?: unknown) {
  return {
    prepareWithdrawal: vi.fn(async () => prepare),
    submit: vi.fn(async () => submit),
  } as never as Parameters<typeof sendVenueWithdrawal>[0] & {
    prepareWithdrawal: ReturnType<typeof vi.fn>;
    submit: ReturnType<typeof vi.fn>;
  };
}
const signed = vi.fn(async () => ({ status: 'signed' as const, signature: '0xsig' }));

describe('sendVenueWithdrawal', () => {
  // Catches: a withdrawal failure branch read as the wrong outcome (a lost submit shown as refused, a rejected signature submitted, a definite refusal offered again), which strands or doubles a payout; types allow every outcome and no other test drives these branches.
  it('reads every failure branch of prepare, sign and submit as its own outcome', async () => {
    {
      const lost = await sendVenueWithdrawal(venue(refusal('unreachable')), signed, ASK, 'stepup:1');
      expect(lost).toMatchObject({ kind: 'refused', at: 'prepare', again: true });
      const plain = await sendVenueWithdrawal(venue(refusal('error')), signed, ASK, 'stepup:1');
      expect(plain).toMatchObject({ kind: 'refused', at: 'prepare', again: false });
    }
    {
      const account = venue(PREPARED, outcome({ definite: true, accepted: true }));
      await sendVenueWithdrawal(account, signed, ASK, 'stepup:1');
      expect(account.prepareWithdrawal).toHaveBeenCalledWith(
        expect.objectContaining({ withdrawalKey: ASK.key, stepUpApprovalId: 'stepup:1' }),
      );
    }
    {
      const account = venue(PREPARED);
      const rejected = await sendVenueWithdrawal(account, async () => ({ status: 'rejected' as const }), ASK, 'stepup:1');
      expect(rejected).toEqual({ kind: 'wallet', status: 'rejected', detail: '' });
      const failed = await sendVenueWithdrawal(
        account,
        async () => ({ status: 'failed' as const, reason: 'timeout' as const, message: 'slow' }),
        ASK,
        'stepup:1',
      );
      expect(failed).toEqual({ kind: 'wallet', status: 'failed', detail: 'slow' });
      expect(account.submit).not.toHaveBeenCalled();
    }
    {
      for (const reason of ['unreachable', 'uncertain', 'aborted', 'invalid_response']) {
        const sent = await sendVenueWithdrawal(venue(PREPARED, refusal(reason)), signed, ASK, 'stepup:1');
        expect(sent).toMatchObject({ kind: 'unknown', nonce: '1762678800001' });
      }
    }
    {
      const sent = await sendVenueWithdrawal(venue(PREPARED, refusal('forbidden')), signed, ASK, 'stepup:1');
      expect(sent).toMatchObject({ kind: 'refused', at: 'submit', again: false });
    }
    {
      const refused = await sendVenueWithdrawal(
        venue(PREPARED, outcome({ definite: true, accepted: false, refusal: { code: 'insufficient', detail: 'too much' } })),
        signed,
        ASK,
        'stepup:1',
      );
      expect(refused).toEqual({ kind: 'refused', at: 'venue', detail: 'too much', code: 'trade.venue.insufficient', again: false });
      const unknown = await sendVenueWithdrawal(
        venue(PREPARED, outcome({ definite: false, reason: 'timed out' })),
        signed,
        ASK,
        'stepup:1',
      );
      expect(unknown).toEqual({ kind: 'unknown', nonce: '1762678800001', detail: 'timed out' });
      const sent = await sendVenueWithdrawal(venue(PREPARED, outcome({ definite: true, accepted: true })), signed, ASK, 'stepup:1');
      expect(sent).toEqual({ kind: 'sent', nonce: '1762678800001' });
    }
  });
});

describe('invariant: a retry never builds a new withdrawal key', () => {
  // Catches: a Try again that mints a new business key, so the venue takes the same payout twice; the key is a plain string to the type checker and no other test compares keys across a retry.
  it('every answer either offers the very same ask again or offers nothing, under the venue room key', async () => {
    {
      const answers = [
        venue(refusal('unreachable')),
        venue(refusal('error')),
        venue(PREPARED, refusal('uncertain')),
        venue(PREPARED, refusal('forbidden')),
        venue(PREPARED, outcome({ definite: false, reason: 'x' })),
        venue(PREPARED, outcome({ definite: true, accepted: false, refusal: { code: 'c', detail: 'd' } })),
        venue(PREPARED, outcome({ definite: true, accepted: true })),
      ];
      for (const account of answers) {
        const sent = await sendVenueWithdrawal(account, signed, ASK, 'stepup:1');
        const again = retryAsk(sent, ASK);
        if (again !== null) expect(again.key).toBe(ASK.key);
        if (sent.kind === 'unknown' || sent.kind === 'sent') expect(again).toBeNull();
      }
      expect(retryAsk({ kind: 'wallet', status: 'rejected', detail: '' }, ASK)).toBe(ASK);
    }
    {
      expect(withdrawKey(OWNER, 1762678800000)).toBe('venue-withdraw:0xabcdef0000000000000000000000000000000001:1762678800000');
    }
  });
});

describe('following', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1762678800000);
  });
  afterEach(() => vi.useRealTimers());
  const opts = (onRecord = vi.fn()) => ({
    pause: async () => {},
    every: () => 1,
    until: Number.MAX_SAFE_INTEGER,
    alive: () => true,
    onRecord,
  });

  // Catches: a follow loop that stops early, runs past the sheet closing or its deadline, or misses a deposit whose hash differs in case, so the receipt shows a wrong or no record; timing and case are invisible to types and untested elsewhere.
  it('follows a withdrawal and a deposit to their records, stopping on settle, close or deadline', async () => {
    {
      const reads = [Promise.reject(new Error('down')), null, { status: 'pending' }, { status: 'completed' }, { status: 'never' }];
      const read = vi.fn(async () => reads.shift() as never);
      const onRecord = vi.fn();
      const last = await followWithdrawal(read, 'n1', opts(onRecord));
      expect(last).toEqual({ status: 'completed' });
      expect(read).toHaveBeenCalledTimes(4);
      expect(onRecord).toHaveBeenCalledTimes(2);
    }
    {
      let open = true;
      const read = vi.fn(async () => {
        open = false;
        return { status: 'pending' } as never;
      });
      const last = await followWithdrawal(read, 'n1', { ...opts(), alive: () => open });
      expect(last).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
    }
    {
      const last = await followWithdrawal(async () => ({ status: 'pending' }) as never, 'n1', { ...opts(), until: 0 });
      expect(last).toBeNull();
    }
    {
      const lists = [
        null,
        [{ txHash: '0xOTHER', status: 'credited' }],
        [{ txHash: '0xABC', status: 'confirming' }],
        [{ txHash: '0xabc', status: 'credited' }],
      ];
      const read = vi.fn(async () => lists.shift() as never);
      const onRecord = vi.fn();
      const last = await followDeposit(read, '0xAbC', { ...opts(onRecord), every: 1 });
      expect(last).toMatchObject({ status: 'credited' });
      expect(read).toHaveBeenCalledTimes(4);
      expect(onRecord).toHaveBeenCalledTimes(2);
    }
  });
});

describe('receiptFees', () => {
  const terms = { fee: { known: false as const }, networkFee: { known: true as const, value: '1' } };
  // Catches: a receipt for a withdrawal the venue has not listed yet (Hyperliquid lists it about five minutes later) reading "Not known" fees the sheet had already shown; a render test would not see the pending window.
  it('names the fee the sheet read until the venue lists the withdrawal, then the venue record', () => {
    expect(feeRow(receiptFees(null, terms))).toEqual({ label: 'network', amount: '1' });
    const record = { fee: { known: false as const }, networkFee: { known: true as const, value: '1.5' } };
    expect(feeRow(receiptFees(record, terms))).toEqual({ label: 'network', amount: '1.5' });
    expect(feeRow(receiptFees(null, null))).toEqual({ label: 'network', amount: null });
  });
});

describe('the ways out of the trading account (#16523)', () => {
  const ARBITRUM = 421614;
  const BASE = 84532;
  const token = `0x${'ab'.repeat(20)}`;
  const fast = (chainId: number, network: string, openingFee = '0') => ({
    chainId,
    network,
    token,
    tokenDecimals: 6,
    networkFee: '0.2',
    openingFee,
    sendFee: '0.01',
    arrivalSeconds: 10,
  });
  const terms = (open: ReturnType<typeof fast>[]) => ({
    asset: 'USDC',
    fee: { known: false as const },
    networkFee: { known: true as const, value: '1' },
    arrivalSeconds: 300,
    arrivesOn: { chainId: ARBITRUM, network: 'Arbitrum Sepolia', token, tokenDecimals: 6 },
    fast: open,
  });
  const shows = () => false;
  const phantom = (chainId: number) => chainId === ARBITRUM;

  // Catches: money sent by default to a network its owner can't see, or to another network than the one they know while the usual one is only slower.
  it('takes the fast way on the venue’s own network, the standing one when that is closed, and one the wallet shows when it hides both', () => {
    const both = withdrawWays(terms([fast(ARBITRUM, 'Arbitrum Sepolia'), fast(BASE, 'Base Sepolia')]));
    expect(defaultWay(both, shows).id).toBe(String(ARBITRUM));
    expect(defaultWay(both, phantom).id).toBe(String(BASE));
    const baseOnly = withdrawWays(terms([fast(BASE, 'Base Sepolia')]));
    expect(defaultWay(baseOnly, shows).id).toBe('standing');
    expect(defaultWay(baseOnly, phantom).id).toBe(String(BASE));
    const none = withdrawWays(terms([]));
    expect(defaultWay(none, shows)).toMatchObject({ id: 'standing', arrivalSeconds: 300, fees: { networkFee: { value: '1' } } });
    expect(defaultWay(none, shows).route).toBeUndefined();
    expect(defaultWay(none, phantom).id).toBe('standing');
  });

  // Catches: the one-time dollar left out of what the account pays, and a way that leaves nothing to arrive.
  it('counts the one-time fee on top of the amount, the network fee out of it, and says when nothing would arrive', () => {
    const [way] = withdrawWays(terms([fast(ARBITRUM, 'Arbitrum Sepolia', '1')]));
    expect(way).toMatchObject({ openingFee: '1', sendFee: '0.01', fees: { fee: { known: true, value: '1.01' } } });
    expect(way!.route).toEqual({ chainId: ARBITRUM, networkFee: '0.2', openingFee: '1' });
    expect(arrivesOf('2', way!.fees)).toBe('1.8');
    expect(arrivesOf('0.2', way!.fees)).toBeNull();
  });

  // Catches: the fees a person confirmed not reaching the server, which then can't refuse a route that became dearer.
  it('asks for the way with the fees the review showed, and names none for the standing one', async () => {
    const accepted = outcome({ definite: true, accepted: true });
    const [way, standing] = withdrawWays(terms([fast(ARBITRUM, 'Arbitrum Sepolia')]));
    const quick = venue(PREPARED, accepted);
    await sendVenueWithdrawal(quick, signed, { ...ASK, way: way! }, 'stepup:1');
    expect(quick.prepareWithdrawal.mock.calls[0]![0]).toMatchObject({ route: { chainId: ARBITRUM, networkFee: '0.2', openingFee: '0' } });
    const slow = venue(PREPARED, accepted);
    await sendVenueWithdrawal(slow, signed, { ...ASK, way: standing! }, 'stepup:1');
    expect(slow.prepareWithdrawal.mock.calls[0]![0]).not.toHaveProperty('route');
  });
});

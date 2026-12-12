import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  belowMinimum,
  floorPlaces,
  followDeposit,
  followWithdrawal,
  quickTyped,
  retryAsk,
  sendVenueWithdrawal,
  withdrawKey,
  type WithdrawAsk,
} from './move-flow';

const OWNER = '0xAbCdEf0000000000000000000000000000000001';
const ASK: WithdrawAsk = { owner: OWNER, asset: 'USDC', amount: '25', destination: OWNER, key: withdrawKey(OWNER, 1762678800000) };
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
  it('prepare refused on an outcome it cannot know may be asked again; a plain refusal may not', async () => {
    const lost = await sendVenueWithdrawal(venue(refusal('unreachable')), signed, ASK, null);
    expect(lost).toMatchObject({ kind: 'refused', at: 'prepare', again: true });
    const plain = await sendVenueWithdrawal(venue(refusal('error')), signed, ASK, null);
    expect(plain).toMatchObject({ kind: 'refused', at: 'prepare', again: false });
  });

  it('sends the ask key and the step-up approval to prepare', async () => {
    const account = venue(PREPARED, outcome({ definite: true, accepted: true }));
    await sendVenueWithdrawal(account, signed, ASK, 'stepup:1');
    expect(account.prepareWithdrawal).toHaveBeenCalledWith(
      expect.objectContaining({ withdrawalKey: ASK.key, stepUpApprovalId: 'stepup:1' }),
    );
  });

  it('a wallet that rejects or fails never submits', async () => {
    const account = venue(PREPARED);
    const rejected = await sendVenueWithdrawal(account, async () => ({ status: 'rejected' as const }), ASK, null);
    expect(rejected).toEqual({ kind: 'wallet', status: 'rejected', detail: '' });
    const failed = await sendVenueWithdrawal(
      account,
      async () => ({ status: 'failed' as const, reason: 'timeout' as const, message: 'slow' }),
      ASK,
      null,
    );
    expect(failed).toEqual({ kind: 'wallet', status: 'failed', detail: 'slow' });
    expect(account.submit).not.toHaveBeenCalled();
  });

  it('a submit whose answer was lost is unknown, with the nonce to follow, never a refusal', async () => {
    for (const reason of ['unreachable', 'uncertain', 'aborted', 'invalid_response']) {
      const sent = await sendVenueWithdrawal(venue(PREPARED, refusal(reason)), signed, ASK, null);
      expect(sent).toMatchObject({ kind: 'unknown', nonce: '1762678800001' });
    }
  });

  it('a submit refused outright is refused and not offered again', async () => {
    const sent = await sendVenueWithdrawal(venue(PREPARED, refusal('forbidden')), signed, ASK, null);
    expect(sent).toMatchObject({ kind: 'refused', at: 'submit', again: false });
  });

  it("the venue's definite refusal carries its code; an indefinite answer is unknown; acceptance is sent", async () => {
    const refused = await sendVenueWithdrawal(
      venue(PREPARED, outcome({ definite: true, accepted: false, refusal: { code: 'insufficient', detail: 'too much' } })),
      signed,
      ASK,
      null,
    );
    expect(refused).toEqual({ kind: 'refused', at: 'venue', detail: 'too much', code: 'trade.venue.insufficient', again: false });
    const unknown = await sendVenueWithdrawal(venue(PREPARED, outcome({ definite: false, reason: 'timed out' })), signed, ASK, null);
    expect(unknown).toEqual({ kind: 'unknown', nonce: '1762678800001', detail: 'timed out' });
    const sent = await sendVenueWithdrawal(venue(PREPARED, outcome({ definite: true, accepted: true })), signed, ASK, null);
    expect(sent).toEqual({ kind: 'sent', nonce: '1762678800001' });
  });
});

describe('invariant: a retry never builds a new withdrawal key', () => {
  it('every answer either offers the very same ask again or offers nothing', async () => {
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
      const sent = await sendVenueWithdrawal(account, signed, ASK, null);
      const again = retryAsk(sent, ASK);
      if (again !== null) expect(again.key).toBe(ASK.key);
      if (sent.kind === 'unknown' || sent.kind === 'sent') expect(again).toBeNull();
    }
    expect(retryAsk({ kind: 'wallet', status: 'rejected', detail: '' }, ASK)).toBe(ASK);
  });

  it('the key is the business key the venue room uses, lower-cased owner and ask time', () => {
    expect(withdrawKey(OWNER, 1762678800000)).toBe('venue-withdraw:0xabcdef0000000000000000000000000000000001:1762678800000');
  });
});

describe('following', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1762678800000);
  });
  afterEach(() => vi.useRealTimers());
  const opts = (onRecord = vi.fn()) => ({ pause: async () => {}, every: 1, until: Number.MAX_SAFE_INTEGER, alive: () => true, onRecord });

  it('followWithdrawal stops on the first settled record and survives failed reads', async () => {
    const reads = [Promise.reject(new Error('down')), null, { status: 'pending' }, { status: 'completed' }, { status: 'never' }];
    const read = vi.fn(async () => reads.shift() as never);
    const onRecord = vi.fn();
    const last = await followWithdrawal(read, 'n1', opts(onRecord));
    expect(last).toEqual({ status: 'completed' });
    expect(read).toHaveBeenCalledTimes(4);
    expect(onRecord).toHaveBeenCalledTimes(2);
  });

  it('followWithdrawal stops when the sheet closes, keeping the last record seen', async () => {
    let open = true;
    const read = vi.fn(async () => {
      open = false;
      return { status: 'pending' } as never;
    });
    const last = await followWithdrawal(read, 'n1', { ...opts(), alive: () => open });
    expect(last).toBeNull();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('followWithdrawal gives up at its deadline with the last pending record', async () => {
    const last = await followWithdrawal(async () => ({ status: 'pending' }) as never, 'n1', { ...opts(), until: 0 });
    expect(last).toBeNull();
  });

  it('followDeposit matches its hash in any case and stops once it is no longer confirming', async () => {
    const lists = [
      null,
      [{ txHash: '0xOTHER', status: 'credited' }],
      [{ txHash: '0xABC', status: 'confirming' }],
      [{ txHash: '0xabc', status: 'credited' }],
    ];
    const read = vi.fn(async () => lists.shift() as never);
    const onRecord = vi.fn();
    const last = await followDeposit(read, '0xAbC', opts(onRecord));
    expect(last).toMatchObject({ status: 'credited' });
    expect(read).toHaveBeenCalledTimes(4);
    expect(onRecord).toHaveBeenCalledTimes(2);
  });
});

describe('amounts', () => {
  it('cuts to two places, halves in cents and reads the minimum exactly', () => {
    expect(floorPlaces('12.3456')).toBe('12.34');
    expect(floorPlaces('nope')).toBe('0');
    expect(quickTyped('Half', '0.03')).toBe('0.01');
    expect(quickTyped('Max', '8250.509')).toBe('8250.5');
    expect(quickTyped('Max', undefined)).toBe('0');
    expect(quickTyped('250', '1')).toBe('250');
    expect(belowMinimum('4.99', '5')).toBe(true);
    expect(belowMinimum('5.00', '5')).toBe(false);
    expect(belowMinimum('1', null)).toBe(false);
  });
});

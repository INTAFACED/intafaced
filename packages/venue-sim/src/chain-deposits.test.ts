import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import { type UserVenueAccount, type UserVenueDepositRoute, type WithdrawIntent } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_MARKETS, answerTestVenue } from './http-server.js';
import {
  creditDepositLogs,
  payPendingWithdrawals,
  type DepositLog,
  type WithdrawalPayer,
  type WithdrawalPayment,
} from './chain-deposits.js';
import type { TestVenueTypedData } from './signing.js';

// J-wallet-09 #3 and #5 on the TEST venue: a deposit is the customer's own transfer to the venue's deposit address,
// credited once by its transfer id; a withdrawal is pending, then paid on chain (the amount less the network fee) and
// done. Every figure is TEST. Nothing here touches a ledger.

const a = parseAmount;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet chain-deposits')));
const owner = key.address.toLowerCase();
const ROUTE: UserVenueDepositRoute = {
  chainId: 84532,
  token: '0x000000000000000000000000000000000000d011',
  tokenDecimals: 6,
  address: '0x00000000000000000000000000000000de905170',
  asset: 'USDC',
};
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

function world() {
  let now = Date.UTC(2026, 10, 9, 9, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: TEST_VENUE_MARKETS, chainId: ROUTE.chainId });
  const account: UserVenueAccount = { venueId: sim.venue.id, owner, subAccount: null };
  const free = async () => (await sim.balances(account)).value.find((b) => b.asset === 'USDC')?.free ?? 0n;
  const withdraw = async (amount: string, n: number) => {
    const intent: WithdrawIntent = {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a(amount),
      destination: owner,
      withdrawalKey: `withdraw:${owner}:${n}`,
    };
    const prepared = await sim.prepare(account, { role: 'owner', address: owner }, intent);
    const typed = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({
      domain: typed.domain,
      types: typed.types,
      primaryType: typed.primaryType,
      message: typed.message,
    });
    const outcome = await sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner });
    expect(outcome).toMatchObject({ definite: true, accepted: true });
    return prepared.nonce;
  };
  const deposit = (value: bigint, n: number, extra: Partial<DepositLog> = {}): DepositLog => ({
    transactionHash: hash(n),
    logIndex: 0,
    from: owner,
    to: ROUTE.address,
    value,
    ...extra,
  });
  return { sim, account, free, withdraw, deposit, advance: (ms: number) => (now += ms), now: () => new Date(now) };
}

/** A chain payer that records what it sent, mined (or reverted) on demand. */
function fakePayer() {
  const sent: Array<{ to: string; units: bigint; hash: string }> = [];
  const receipts = new Map<string, boolean | null>();
  const loseAnswerOf = new Set<number>();
  let rejectNext = false;
  let sends = 0;
  let holds = 10n ** 12n;
  const payer: WithdrawalPayer = {
    head: async () => 7n,
    holds: async () => holds,
    async send(to, units) {
      sends += 1;
      if (rejectNext) {
        rejectNext = false;
        // The node never took the transfer, and said nothing.
        throw new Error('connection reset');
      }
      const h = hash(1000 + sent.length);
      sent.push({ to, units, hash: h });
      receipts.set(h, null);
      if (loseAnswerOf.delete(sent.length - 1)) {
        // The node took the transfer, and the answer was lost.
        throw new Error('timeout');
      }
      return h;
    },
    async receipt(h) {
      return receipts.get(h) ?? null;
    },
    async find(to, units, fromBlock) {
      expect(fromBlock).toBe(7n);
      return sent.filter((p) => p.to === to && p.units === units).map((p) => p.hash);
    },
  };
  return {
    payer,
    sent,
    sends: () => sends,
    rejectNext: () => {
      rejectNext = true;
    },
    mine: (h: string, ok = true) => receipts.set(h, ok),
    /** What the deposit address holds on the chain. */
    setHolds: (units: bigint) => {
      holds = units;
    },
    loseNextAnswer: () => {
      loseAnswerOf.add(sent.length);
    },
    /** The answer to the n-th transfer the node takes (0-based) is lost. */
    loseAnswerOf: (n: number) => {
      loseAnswerOf.add(n);
    },
  };
}

describe('TEST venue withdrawals paid on the chain (J-wallet-09 #5)', () => {
  it('J-bank-31 #4: while withdrawals are held (TEST switch) nothing is paid and each stays pending; released, it is paid once', async () => {
    const w = world();
    creditDepositLogs(w.sim, ROUTE, [w.deposit(25_000_000n, 1)]);
    const nonce = await w.withdraw('10', 1);
    const chain = fakePayer();
    const paid = new Map<string, WithdrawalPayment>();
    w.sim.switches.withdrawalsHeld = true;
    w.advance(60_000);
    expect(await payPendingWithdrawals(w.sim, ROUTE, chain.payer, paid, w.now(), 4000)).toEqual({ done: [], failed: [] });
    expect(chain.sent).toEqual([]);
    expect((await w.sim.withdrawal(w.account, nonce)).value?.status).toBe('pending');
    w.sim.switches.withdrawalsHeld = false;
    await payPendingWithdrawals(w.sim, ROUTE, chain.payer, paid, w.now(), 4000);
    expect(chain.sent).toHaveLength(1);
  });

  it('the TEST settle control given an account and a nonce settles that one withdrawal only, once', async () => {
    const w = world();
    creditDepositLogs(w.sim, ROUTE, [w.deposit(25_000_000n, 1)]);
    const mine = await w.withdraw('5', 8);
    const other = await w.withdraw('5', 9);
    const settle = async (body: unknown) => {
      const [status, out] = await answerTestVenue(w.sim, 'POST', '/test/settle-withdrawals', JSON.stringify(body));
      return { status, settled: (out as { settled: number }).settled };
    };
    expect(await settle({ account: w.account, nonce: mine })).toEqual({ status: 200, settled: 1 });
    expect((await w.sim.withdrawal(w.account, mine)).value?.status).toBe('done');
    expect((await w.sim.withdrawal(w.account, other)).value?.status).toBe('pending');
    // Settling it again changes nothing.
    expect(await settle({ account: w.account, nonce: mine })).toEqual({ status: 200, settled: 0 });
    // A nonce with no account is refused, and nothing settles.
    const [bad] = await answerTestVenue(w.sim, 'POST', '/test/settle-withdrawals', JSON.stringify({ nonce: other }));
    expect(bad).toBe(400);
    expect((await w.sim.withdrawal(w.account, other)).value?.status).toBe('pending');
    // With no body, every pending one settles.
    expect(await settle({})).toEqual({ status: 200, settled: 1 });
    expect((await w.sim.withdrawal(w.account, other)).value?.status).toBe('done');
  });
});

import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { formatAmount, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { TEST_VENUE_ACCOUNT_FEE, TestVenueSimulator } from './simulator.js';
import type { TestVenueTypedData } from './signing.js';

/**
 * J-wallet-27 #3 at the venue: the owner's wallet sends USDC from its account to another account on the same venue (the
 * person's post-quantum account). The venue takes a one-time fee to open an account that has never held anything, out of
 * what is sent; an open account pays nothing. Every figure is the simulator's own record (TEST).
 */

const a = parseAmount;

function testWallet(name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role: 'owner', address } as const,
    async sign(prepared: PreparedVenueAction) {
      const typed = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({
        domain: typed.domain,
        types: typed.types,
        primaryType: typed.primaryType,
        message: typed.message,
      });
      return { digest: prepared.digest, signature, signedBy: address };
    },
  };
}

function world() {
  let now = Date.UTC(2026, 11, 5, 6, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [] });
  const wallet = testWallet('jw27-person');
  const pq = testWallet('jw27-pq-account').address;
  const from: UserVenueAccount = { venueId: sim.venue.id, owner: wallet.address, subAccount: null };
  const to: UserVenueAccount = { venueId: sim.venue.id, owner: pq, subAccount: null };
  sim.deposit(from, 'USDC', a('100'), 'chain:jw27:person');
  const send = (amount: string, sendKey: string): VenueIntent => ({
    kind: 'usd_send',
    destination: pq,
    asset: 'USDC',
    amount: a(amount),
    sendKey,
  });
  const run = async (intent: VenueIntent) => {
    const prepared = await sim.prepare(from, wallet.signer, intent);
    const outcome = await sim.submit(prepared, await wallet.sign(prepared));
    now += 1000;
    return { prepared, outcome };
  };
  const usdc = async (account: UserVenueAccount) =>
    formatAmount((await sim.balances(account)).value.find((b) => b.asset === 'USDC')?.total ?? ZERO);
  return { sim, from, to, pq, send, run, usdc };
}

const accepted = (outcome: VenueSubmitOutcome) => {
  if (!outcome.definite || !outcome.accepted) throw new Error(`expected accepted, got ${JSON.stringify(outcome)}`);
  return outcome;
};

async function refusal(promise: Promise<unknown>): Promise<{ code: string; detail: string }> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VenueRefusalError);
    return (error as VenueRefusalError).refusal;
  }
  throw new Error('expected a refusal');
}

describe('TEST venue simulator: J-wallet-27 #3 a send to another account', () => {
  it('opens the account with its one-time fee out of what is sent, names the fee on the credit it opened, and moves the rest once', async () => {
    const w = world();
    expect(TEST_VENUE_ACCOUNT_FEE).toBe('1');
    const { prepared, outcome } = await w.run(w.send('100', 'pq-send:jw27:1'));
    expect(accepted(outcome).venueRef).toBe(prepared.nonce);
    expect(await w.usdc(w.from)).toBe('0');
    expect(await w.usdc(w.to)).toBe('99');
    const credits = (await w.sim.arrivals(w.to)).value;
    expect(credits.map((x) => [x.kind, x.asset, formatAmount(x.amount), x.accountFee && formatAmount(x.accountFee)])).toEqual([
      ['transfer_in', 'USDC', '99', '1'],
    ]);
    // A second submit of the same signed send moves nothing more.
    await w.sim.submit(prepared, await testWallet('jw27-person').sign(prepared)).catch(() => null);
    expect(await w.usdc(w.from)).toBe('0');
    expect(await w.usdc(w.to)).toBe('99');
    expect((await w.sim.arrivals(w.to)).value).toHaveLength(1);
  });

  it('charges no fee once the account is open', async () => {
    const w = world();
    await w.run(w.send('40', 'pq-send:jw27:1'));
    await w.run(w.send('60', 'pq-send:jw27:2'));
    const credits = (await w.sim.arrivals(w.to)).value;
    expect(credits.map((x) => [formatAmount(x.amount), x.accountFee === undefined ? 'no fee' : formatAmount(x.accountFee)])).toEqual([
      ['39', '1'],
      ['60', 'no fee'],
    ]);
    expect(await w.usdc(w.to)).toBe('99');
  });

  it('refuses before signing a send of more than the free balance, of no more than an unopened account’s fee, to itself, or of another asset; nothing moves', async () => {
    const w = world();
    expect((await refusal(w.sim.prepare(w.from, { role: 'owner', address: w.from.owner }, w.send('100.5', 'pq-send:jw27:1')))).code).toBe(
      'insufficient_balance',
    );
    const fee = await refusal(w.sim.prepare(w.from, { role: 'owner', address: w.from.owner }, w.send('1', 'pq-send:jw27:2')));
    expect(fee).toMatchObject({ code: 'venue_rejected' });
    expect(fee.detail).toContain('one-time fee of 1 USDC');
    const self: VenueIntent = { kind: 'usd_send', destination: w.from.owner, asset: 'USDC', amount: a('5'), sendKey: 'pq-send:jw27:3' };
    expect((await refusal(w.sim.prepare(w.from, { role: 'owner', address: w.from.owner }, self))).code).toBe('venue_rejected');
    const btc: VenueIntent = { kind: 'usd_send', destination: w.pq, asset: 'BTC', amount: a('5'), sendKey: 'pq-send:jw27:4' };
    expect((await refusal(w.sim.prepare(w.from, { role: 'owner', address: w.from.owner }, btc))).code).toBe('venue_rejected');
    expect(await w.usdc(w.from)).toBe('100');
    expect(await w.usdc(w.to)).toBe('0');
  });

  it('refuses an agent key: only the owner’s wallet signs a send', async () => {
    const w = world();
    const agent = await refusal(w.sim.prepare(w.from, { role: 'agent', address: w.pq }, w.send('10', 'pq-send:jw27:1')));
    expect(agent.code).toBe('agent_not_permitted');
  });
});

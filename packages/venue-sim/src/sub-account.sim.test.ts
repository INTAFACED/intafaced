import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount, ZERO } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { TestVenueSimulator, type SimMarketConfig } from './simulator.js';
import { type TestVenueTypedData } from './signing.js';

/**
 * J-agents-21 at the venue: the person's own sub-account for their assistant.
 * The owner's wallet opens it and moves free USDC in and out, both signed on
 * the main account; an agent approved on the sub-account trades it and
 * nothing else; a loss there never reaches the main account. Every figure is
 * the simulator's own record (TEST).
 */

const a = parseAmount;

function testWallet(name: string, role: 'owner' | 'agent' = 'owner') {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role, address } as const,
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

const SPOT: SimMarketConfig = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: a('1'),
  lotSize: a('0.001'),
  makerFeeBps: { known: true, value: a('1') },
  takerFeeBps: { known: true, value: a('3.5') },
};

const PERP: SimMarketConfig = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 200_000,
  tickSize: a('1'),
  lotSize: a('0.001'),
  makerFeeBps: { known: true, value: a('1.5') },
  takerFeeBps: { known: true, value: a('4.5') },
  maintenanceMarginRate: a('0.005'),
  markPrice: a('60000'),
};

function world() {
  let now = Date.UTC(2026, 10, 9, 6, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [SPOT, PERP] });
  const wallet = testWallet('j21-person');
  const agent = testWallet('j21-agent', 'agent');
  const maker = testWallet('j21-maker');
  const main: UserVenueAccount = { venueId: sim.venue.id, owner: wallet.address, subAccount: null };
  const makerAccount: UserVenueAccount = { venueId: sim.venue.id, owner: maker.address, subAccount: null };
  sim.deposit(main, 'USDC', a('1000'), 'chain:j21:person');
  const run = async (who: ReturnType<typeof testWallet>, account: UserVenueAccount, intent: VenueIntent) => {
    const prepared = await sim.prepare(account, who.signer, intent);
    const outcome = await sim.submit(prepared, await who.sign(prepared));
    now += 1000;
    return { prepared, outcome };
  };
  const openSub = async (name = 'TEST assistant', key = 'agent:account:j21-1') => {
    const { outcome } = await run(wallet, main, { kind: 'create_sub_account', name, subAccountKey: key });
    const id = accepted(outcome).venueRef!;
    return { venueId: sim.venue.id, owner: wallet.address, subAccount: id } satisfies UserVenueAccount;
  };
  const usdc = async (account: UserVenueAccount) =>
    (await sim.balances(account)).value.find((b) => b.asset === 'USDC') ?? { free: ZERO, locked: ZERO, total: ZERO };
  const move = (
    sub: UserVenueAccount,
    direction: 'into_sub_account' | 'out_of_sub_account',
    amount: string,
    moveKey: string,
  ): VenueIntent => ({ kind: 'sub_account_transfer', subAccount: sub.subAccount!, direction, asset: 'USDC', amount: a(amount), moveKey });
  return { sim, wallet, agent, maker, main, makerAccount, run, openSub, usdc, move, tick: () => (now += 1000), at: () => now };
}

function accepted(outcome: VenueSubmitOutcome) {
  if (!outcome.definite || !outcome.accepted) throw new Error(`expected accepted, got ${JSON.stringify(outcome)}`);
  return outcome;
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VenueRefusalError);
    return (error as VenueRefusalError).refusal.code;
  }
  throw new Error('expected a refusal');
}

describe('TEST venue simulator: agent keys as the venue keeps them', () => {
  const approve = (agentAddress: string, agentName: string, validUntil: Date | null = null): VenueIntent => ({
    kind: 'approve_agent',
    agentAddress,
    agentName,
    validUntil,
  });

  // Hyperliquid refuses `trading-session-2` (17 characters): "Extra agent name must be between 1 and 16 characters
  // long". The TEST venue refuses it the same way, before any wallet signs.
  it('an agent name longer than 16 characters is refused before it is signed; 16 is taken', async () => {
    const w = world();
    const [k1, k2] = ['j21-n1', 'j21-n2'].map((n) => testWallet(n, 'agent'));
    expect(await refusal(w.sim.prepare(w.main, w.wallet.signer, approve(k1!.address, 'trading-session-2')))).toBe('venue_rejected');
    expect(await refusal(w.sim.prepare(w.main, w.wallet.signer, approve(k1!.address, 'assistant-0123456789ab')))).toBe('venue_rejected');
    accepted((await w.run(w.wallet, w.main, approve(k2!.address, 'trading-session2', new Date(Date.UTC(2026, 10, 9, 14, 0, 0))))).outcome);
    expect((await w.sim.agents(w.main)).value.map((x) => x.name)).toContain('trading-session2');
  });
});

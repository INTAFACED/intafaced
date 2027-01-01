import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  OWNER_ONLY_INTENTS,
  VenueRefusalError,
  assertSignatureMatches,
  assertSignerMaySign,
  refuseRealVenueOutsideProd,
  refuseTestVenueOutsideTest,
  tradesSignedByOf,
  venueClientOrderId,
  withdrawalAssetOf,
  subAccountTransferAssetOf,
  type PreparedVenueAction,
  isTestVenue,
  type UserVenueAccount,
  type UserVenueDescriptor,
  type VenueIntent,
  type VenueSigner,
} from './index.js';

const owner: VenueSigner = { role: 'owner', address: '0xowner' };
const agent: VenueSigner = { role: 'agent', address: '0xagent' };
const account: UserVenueAccount = { venueId: 'test-sim', owner: '0xOWNER', subAccount: null };

function refusalCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(VenueRefusalError);
    return (error as VenueRefusalError).refusal.code;
  }
  throw new Error('expected a VenueRefusalError, nothing was thrown');
}

describe('venueClientOrderId', () => {
  it('maps a business key to a fixed 128-bit hex id, the same on every retry', () => {
    const a = venueClientOrderId('test-sim', 'order:user-1:desk-7:1');
    expect(a).toMatch(/^0x[0-9a-f]{32}$/);
    expect(venueClientOrderId('test-sim', 'order:user-1:desk-7:1')).toBe(a);
    expect(venueClientOrderId('test-sim', '  order:user-1:desk-7:1  ')).toBe(a);
  });

  it('is the first 128 bits of sha256(venue NUL key): the same id node:crypto gives', () => {
    expect(venueClientOrderId('test-sim', 'order:user-1:desk-7:1')).toBe('0x658b6e9a073ea294dbc7e818a6a0342b');
  });

  it('gives a different id for a different intent, and per venue', () => {
    const a = venueClientOrderId('test-sim', 'order:user-1:desk-7:1');
    expect(venueClientOrderId('test-sim', 'order:user-1:desk-7:2')).not.toBe(a);
    expect(venueClientOrderId('hyperliquid-testnet', 'order:user-1:desk-7:1')).not.toBe(a);
  });

  it('refuses a blank key, a bare UUID and a key with no business shape', () => {
    expect(refusalCode(() => venueClientOrderId('test-sim', ''))).toBe('invalid_client_order_key');
    expect(refusalCode(() => venueClientOrderId('test-sim', '   '))).toBe('invalid_client_order_key');
    expect(refusalCode(() => venueClientOrderId('test-sim', '3f2b8c1e-9d4a-4b7e-8f6a-1c2d3e4f5a6b'))).toBe('invalid_client_order_key');
    expect(refusalCode(() => venueClientOrderId('test-sim', 'justanid'))).toBe('invalid_client_order_key');
    expect(refusalCode(() => venueClientOrderId('test-sim', ':'))).toBe('invalid_client_order_key');
    expect(refusalCode(() => venueClientOrderId('test-sim', 'order:'))).toBe('invalid_client_order_key');
    expect(refusalCode(() => venueClientOrderId('test-sim', ':order:1'))).toBe('invalid_client_order_key');
  });
});

describe('assertSignerMaySign', () => {
  const intents: VenueIntent[] = [
    {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: 1n,
      price: 1n,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: 'order:u:1',
      builderFee: null,
    },
    { kind: 'amend_order', symbol: 'BTC-USDC', venueClientOrderId: '0xabc', amount: 1n, price: 1n },
    { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:u:1' },
    { kind: 'withdraw', asset: withdrawalAssetOf({}, 'USDC'), amount: 1n, destination: '0xowner', withdrawalKey: 'withdraw:u:1' },
    { kind: 'borrow', asset: 'USDC', amount: 1n, behind: { asset: 'BTC', amount: 1n }, moveKey: 'loan:u:1' },
    { kind: 'repay', asset: 'USDC', amount: 1n, moveKey: 'repay:u:1' },
    { kind: 'approve_builder_fee', builder: '0xbuilder', maxFeeBps: 1n },
    { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' },
    { kind: 'approve_agent', agentAddress: '0xagent', agentName: 'bot', validUntil: null },
    { kind: 'revoke_agent', agentAddress: '0xagent' },
  ];

  it.each(intents.map((intent) => [intent.kind, intent] as const))(
    'an agent signing %s is refused only when it is owner-only',
    (kind, intent) => {
      if (OWNER_ONLY_INTENTS.has(kind)) {
        expect(refusalCode(() => assertSignerMaySign(account, agent, intent))).toBe('agent_not_permitted');
      } else {
        expect(() => assertSignerMaySign(account, agent, intent)).not.toThrow();
      }
    },
  );

  it.each(intents.map((intent) => [intent.kind, intent] as const))(
    'a key claiming the owner role with another address is refused for %s',
    (_kind, intent) => {
      const impostor: VenueSigner = { role: 'owner', address: '0xagent' };
      expect(refusalCode(() => assertSignerMaySign(account, impostor, intent))).toBe('signer_not_authorised');
    },
  );

  it('keeps withdrawal, a send to another account, every approval, every sub-account action, a market margin move, a spot-perps move, a mode change, a vault move, a loan and every staking action owner-only', () => {
    expect([...OWNER_ONLY_INTENTS].sort()).toEqual([
      'approve_agent',
      'approve_builder_fee',
      'borrow',
      'claim_rewards',
      'create_sub_account',
      'market_margin_transfer',
      'move_position',
      'repay',
      'revoke_agent',
      'set_account_mode',
      'set_position_mode',
      'set_referrer',
      'spot_perps_transfer',
      'staking_delegate',
      'staking_transfer',
      'sub_account_transfer',
      'usd_send',
      'vault_transfer',
      'withdraw',
    ]);
  });

  it('refuses an agent key a vault move and a vault move on a sub-account; the owner may sign one (J-derivatives-31 #2 #5)', () => {
    const vaultMove: VenueIntent = {
      kind: 'vault_transfer',
      vault: '0xvault',
      direction: 'deposit',
      asset: 'USDC',
      amount: parseAmount('100'),
      moveKey: 'vault-move:0xowner:0xvault:deposit:d-1',
    };
    expect(refusalCode(() => assertSignerMaySign(account, agent, vaultMove))).toBe('agent_not_permitted');
    expect(() => assertSignerMaySign(account, owner, vaultMove)).not.toThrow();
    expect(refusalCode(() => assertSignerMaySign({ ...account, subAccount: '0xsub' }, owner, vaultMove))).toBe('not_offered');
    expect(refusalCode(() => assertSignerMaySign(account, owner, { ...vaultMove, amount: parseAmount('0') }))).toBe('venue_rejected');
    expect(refusalCode(() => assertSignerMaySign(account, owner, { ...vaultMove, moveKey: '00000000-0000-4000-8000-000000000000' }))).toBe(
      'invalid_client_order_key',
    );
  });

  it('refuses an agent key and a sub-account every staking action, and a staking action with a bad face (J-cex-spot-21)', () => {
    const stake: VenueIntent = {
      kind: 'staking_transfer',
      direction: 'to_staking',
      asset: 'HYPE',
      amount: parseAmount('100'),
      moveKey: 'stake-move:0xowner:to-staking:d-1',
    };
    const delegate: VenueIntent = {
      kind: 'staking_delegate',
      validator: '0xvalidator',
      direction: 'delegate',
      asset: 'HYPE',
      amount: parseAmount('100'),
      moveKey: 'delegation:0xowner:0xvalidator:delegate:d-1',
    };
    for (const intent of [stake, delegate]) {
      expect(refusalCode(() => assertSignerMaySign(account, agent, intent))).toBe('agent_not_permitted');
      expect(() => assertSignerMaySign(account, owner, intent)).not.toThrow();
      expect(refusalCode(() => assertSignerMaySign({ ...account, subAccount: '0xsub' }, owner, intent))).toBe('not_offered');
      expect(refusalCode(() => assertSignerMaySign(account, owner, { ...intent, amount: parseAmount('0') }))).toBe('venue_rejected');
      expect(refusalCode(() => assertSignerMaySign(account, owner, { ...intent, moveKey: '00000000-0000-4000-8000-000000000000' }))).toBe(
        'invalid_client_order_key',
      );
    }
    expect(refusalCode(() => assertSignerMaySign(account, owner, { ...stake, direction: 'sideways' as 'to_staking' }))).toBe(
      'venue_rejected',
    );
    expect(refusalCode(() => assertSignerMaySign(account, owner, { ...delegate, validator: ' ' }))).toBe('venue_rejected');
  });

  it("refuses an agent key a move into a market deployer's margin account, and refuses it on a sub-account (J-derivatives-27 #7)", () => {
    const marginMove: VenueIntent = {
      kind: 'market_margin_transfer',
      symbol: 'XSTD-PERP',
      direction: 'into_market',
      asset: 'USDC',
      amount: parseAmount('100'),
      moveKey: 'market-margin:0xowner:xstd-perp:m-1',
    };
    expect(refusalCode(() => assertSignerMaySign(account, agent, marginMove))).toBe('agent_not_permitted');
    const owner = { role: 'owner' as const, address: account.owner };
    expect(() => assertSignerMaySign(account, owner, marginMove)).not.toThrow();
    expect(refusalCode(() => assertSignerMaySign({ ...account, subAccount: '0xsub' }, owner, marginMove))).toBe('not_offered');
  });

  const move = (extra: Partial<Extract<VenueIntent, { kind: 'sub_account_transfer' }>> = {}): VenueIntent => ({
    kind: 'sub_account_transfer',
    subAccount: '0xsub',
    direction: 'into_sub_account',
    asset: subAccountTransferAssetOf({}, 'USDC'),
    amount: parseAmount('150'),
    moveKey: 'agent:move:m-1',
    ...extra,
  });
  const create: VenueIntent = { kind: 'create_sub_account', name: 'TEST agent', subAccountKey: 'agent:account:a-1' };

  it('signs a sub-account create or move on the main account only', () => {
    const sub = { ...account, subAccount: '0xsub' };
    expect(refusalCode(() => assertSignerMaySign(sub, owner, create))).toBe('not_offered');
    expect(refusalCode(() => assertSignerMaySign(sub, owner, move()))).toBe('not_offered');
    expect(() => assertSignerMaySign(account, owner, create)).not.toThrow();
    expect(() => assertSignerMaySign(account, owner, move())).not.toThrow();
  });

  it('refuses a zero or negative move, and a key that is not a business key', () => {
    expect(refusalCode(() => assertSignerMaySign(account, owner, move({ amount: parseAmount('0') })))).toBe('venue_rejected');
    expect(refusalCode(() => assertSignerMaySign(account, owner, move({ amount: parseAmount('-1') })))).toBe('venue_rejected');
    expect(refusalCode(() => assertSignerMaySign(account, owner, move({ moveKey: '6f1c2c6e-0b7a-4c39-9f0e-6f2f3f3c9a11' })))).toBe(
      'invalid_client_order_key',
    );
    expect(refusalCode(() => assertSignerMaySign(account, owner, move({ moveKey: ' ' })))).toBe('invalid_client_order_key');
    expect(refusalCode(() => assertSignerMaySign(account, owner, { ...create, subAccountKey: 'nokind' } as VenueIntent))).toBe(
      'invalid_client_order_key',
    );
  });
});

describe('assertSignatureMatches', () => {
  const prepared: PreparedVenueAction = {
    venueId: 'test-sim',
    account: { venueId: 'test-sim', owner: '0xowner', subAccount: null },
    signer: { role: 'owner', address: '0xOwner' },
    intent: { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:u:1' },
    nonce: '1',
    venueClientOrderId: null,
    typedData: {},
    digest: '0xABCD',
    builderFee: null,
    preparedAt: new Date(0),
  };

  it('accepts the prepared digest signed by the prepared signer, case-insensitively', () => {
    expect(() => assertSignatureMatches(prepared, { digest: '0xabcd', signature: '0x01', signedBy: '0xowner' })).not.toThrow();
  });

  it('refuses a signature over a different payload', () => {
    expect(refusalCode(() => assertSignatureMatches(prepared, { digest: '0xabce', signature: '0x01', signedBy: '0xowner' }))).toBe(
      'signature_mismatch',
    );
  });

  it('refuses a signature from another key', () => {
    expect(refusalCode(() => assertSignatureMatches(prepared, { digest: '0xabcd', signature: '0x01', signedBy: '0xagent' }))).toBe(
      'signature_mismatch',
    );
  });
});

describe('refuseTestVenueOutsideTest', () => {
  const sim: UserVenueDescriptor = {
    id: 'test-sim',
    displayName: 'TEST venue simulator',
    kind: 'external-dex',
    sequencedDepth: true,
    proofLevel: 'simulator',
  };
  const live: UserVenueDescriptor = { ...sim, id: 'live', displayName: 'Live', proofLevel: 'live' };

  it.each(['dev', 'test'])('allows a TEST venue in APP_ENV %s', (env) => {
    expect(() => refuseTestVenueOutsideTest(sim, env)).not.toThrow();
  });

  it.each([['prod'], ['staging'], [''], ['TEST'], ['Dev'], [undefined]])('refuses a TEST venue in APP_ENV %j', (env) => {
    expect(refusalCode(() => refuseTestVenueOutsideTest(sim, env))).toBe('test_venue_outside_test');
  });

  it('allows a TEST venue in the beta posture: APP_ENV staging and INTAFACED_BETA_POSTURE test-networks', () => {
    expect(() => refuseTestVenueOutsideTest(sim, 'staging', 'test-networks')).not.toThrow();
    expect(() => refuseTestVenueOutsideTest({ ...sim, proofLevel: 'partner-sandbox' }, 'staging', 'test-networks')).not.toThrow();
  });

  it.each([
    ['prod', 'test-networks'],
    ['staging', 'mainnet'],
    ['staging', ''],
    ['staging', 'TEST-NETWORKS'],
    ['staging', undefined],
    [undefined, 'test-networks'],
  ])('refuses a TEST venue in APP_ENV %j with the beta switch %j', (env, betaPosture) => {
    expect(refusalCode(() => refuseTestVenueOutsideTest(sim, env, betaPosture))).toBe('test_venue_outside_test');
  });

  it('counts every proof level but live as TEST', () => {
    expect(isTestVenue(sim)).toBe(true);
    expect(isTestVenue({ ...sim, proofLevel: 'partner-sandbox' })).toBe(true);
    expect(isTestVenue(live)).toBe(false);
    expect(refusalCode(() => refuseTestVenueOutsideTest({ ...sim, proofLevel: 'partner-sandbox' }, 'prod'))).toBe(
      'test_venue_outside_test',
    );
  });

  it('never refuses a live venue on these grounds', () => {
    expect(() => refuseTestVenueOutsideTest(live, 'prod')).not.toThrow();
  });
});

describe("who signs a venue's trades (tradesSignedByOf)", () => {
  it("a session key only where the venue declares it; the owner's wallet when it declares nothing or anything else", () => {
    expect(tradesSignedByOf({ tradesSignedBy: 'session_key' })).toBe('session_key');
    expect(tradesSignedByOf({ tradesSignedBy: 'owner_wallet' })).toBe('owner_wallet');
    expect(tradesSignedByOf({})).toBe('owner_wallet');
    expect(tradesSignedByOf({ tradesSignedBy: 'agent' as never })).toBe('owner_wallet');
  });
});

describe('withdrawalAssetOf', () => {
  it('returns the venue mapping when declared and non-blank, otherwise the ledger asset itself', () => {
    expect(withdrawalAssetOf({ withdrawalAssets: { USDC: 'USDC-PERP' } }, 'USDC')).toBe('USDC-PERP');
    expect(withdrawalAssetOf({ withdrawalAssets: { USDC: 'USDC-PERP' } }, 'ETH')).toBe('ETH');
    expect(withdrawalAssetOf({}, 'USDC')).toBe('USDC');
    expect(withdrawalAssetOf({ withdrawalAssets: { USDC: '   ' } }, 'USDC')).toBe('USDC');
    expect(withdrawalAssetOf({ withdrawalAssets: { USDC: 'USDC-PERP' } }, 'toString')).toBe('toString');
  });
});

describe('subAccountTransferAssetOf', () => {
  it("returns the venue's own name for a sub-account move's asset when declared and non-blank, otherwise the asset itself", () => {
    expect(subAccountTransferAssetOf({ subAccountTransferAssets: { USDC: 'USDC-PERP' } }, 'USDC')).toBe('USDC-PERP');
    expect(subAccountTransferAssetOf({ subAccountTransferAssets: { USDC: 'USDC-PERP' } }, 'ETH')).toBe('ETH');
    expect(subAccountTransferAssetOf({}, 'USDC')).toBe('USDC');
    expect(subAccountTransferAssetOf({ subAccountTransferAssets: { USDC: ' ' } }, 'USDC')).toBe('USDC');
    expect(subAccountTransferAssetOf({ subAccountTransferAssets: { USDC: 'USDC-PERP' } }, 'toString')).toBe('toString');
  });
});

describe('refuseRealVenueOutsideProd', () => {
  const sim: UserVenueDescriptor = { id: 'v', displayName: 'V', kind: 'external-dex', sequencedDepth: true, proofLevel: 'partner-sandbox' };
  const live: UserVenueDescriptor = { ...sim, proofLevel: 'live' };

  it.each([
    ['prod', null],
    ['prod', ''],
    ['prod', undefined],
  ])('allows real money only in APP_ENV %s (posture %j)', (env, posture) => {
    expect(() => refuseRealVenueOutsideProd(live, env, posture)).not.toThrow();
    expect(() => refuseRealVenueOutsideProd(sim, 'test')).not.toThrow();
  });

  it.each([
    ['dev', null],
    ['test', null],
    ['staging', null],
    ['staging', 'test-networks'],
    ['prod', 'test-networks'],
    ['production', null],
    [undefined, null],
  ])('refuses it in APP_ENV %j with posture %j', (env, posture) => {
    expect(refusalCode(() => refuseRealVenueOutsideProd(live, env, posture))).toBe('real_money_locked');
  });
});

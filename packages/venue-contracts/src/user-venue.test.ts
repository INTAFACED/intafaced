import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  OWNER_ONLY_INTENTS,
  VenueRefusalError,
  assertSignatureMatches,
  assertSignerMaySign,
  refuseTestVenueOutsideTest,
  subAccountTransferAssetOf,
  venueClientOrderId,
  withdrawalAssetOf,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueDescriptor,
  type VenueIntent,
  type VenueSigner,
} from './index.js';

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
  it('is the first 128 bits of sha256(venue NUL key): the same id node:crypto gives', () => {
    expect(venueClientOrderId('test-sim', 'order:user-1:desk-7:1')).toBe('0x658b6e9a073ea294dbc7e818a6a0342b');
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

  it('keeps withdrawal, a send to another account, every approval, every sub-account action, a market margin move, a spot-perps move, a mode change, a vault move and every staking action owner-only', () => {
    expect([...OWNER_ONLY_INTENTS].sort()).toEqual([
      'approve_agent',
      'approve_builder_fee',
      'create_sub_account',
      'market_margin_transfer',
      'move_position',
      'revoke_agent',
      'set_account_mode',
      'set_position_mode',
      'spot_perps_transfer',
      'staking_delegate',
      'staking_transfer',
      'sub_account_transfer',
      'usd_send',
      'vault_transfer',
      'withdraw',
    ]);
  });

  const owner: VenueSigner = { role: 'owner', address: account.owner };
  const moveIntents: Array<
    Extract<VenueIntent, { kind: 'sub_account_transfer' | 'vault_transfer' | 'staking_transfer' | 'staking_delegate' }>
  > = [
    {
      kind: 'sub_account_transfer',
      subAccount: '0xsub',
      direction: 'into_sub_account',
      asset: subAccountTransferAssetOf({}, 'USDC'),
      amount: parseAmount('150'),
      moveKey: 'agent:move:m-1',
    },
    {
      kind: 'vault_transfer',
      vault: '0xvault',
      direction: 'deposit',
      asset: 'USDC',
      amount: parseAmount('100'),
      moveKey: 'vault-move:0xowner:0xvault:deposit:d-1',
    },
    {
      kind: 'staking_transfer',
      direction: 'to_staking',
      asset: 'HYPE',
      amount: parseAmount('100'),
      moveKey: 'stake-move:0xowner:to-staking:d-1',
    },
    {
      kind: 'staking_delegate',
      validator: '0xvalidator',
      direction: 'delegate',
      asset: 'HYPE',
      amount: parseAmount('100'),
      moveKey: 'delegation:0xowner:0xvalidator:delegate:d-1',
    },
  ];

  it.each(moveIntents.map((intent) => [intent.kind, intent] as const))(
    'refuses zero/negative amount and bare-UUID moveKey on %s',
    (_kind, intent) => {
      expect(() => assertSignerMaySign(account, owner, intent)).not.toThrow();
      expect(refusalCode(() => assertSignerMaySign(account, owner, { ...intent, amount: parseAmount('0') }))).toBe('venue_rejected');
      expect(refusalCode(() => assertSignerMaySign(account, owner, { ...intent, amount: parseAmount('-1') }))).toBe('venue_rejected');
      expect(refusalCode(() => assertSignerMaySign(account, owner, { ...intent, moveKey: '6f1c2c6e-0b7a-4c39-9f0e-6f2f3f3c9a11' }))).toBe(
        'invalid_client_order_key',
      );
      expect(refusalCode(() => assertSignerMaySign(account, owner, { ...intent, moveKey: ' ' }))).toBe('invalid_client_order_key');
    },
  );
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

  it.each([['prod'], ['staging'], [''], ['TEST'], ['Dev'], [undefined]])('refuses a TEST venue in APP_ENV %j', (env) => {
    expect(refusalCode(() => refuseTestVenueOutsideTest(sim, env))).toBe('test_venue_outside_test');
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
});

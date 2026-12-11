import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { OWNER_ONLY_INTENTS, VenueRefusalError, assertSignerMaySign, refuseTestVenueOutsideTest, venueClientOrderId, withdrawalAssetOf, subAccountTransferAssetOf, type UserVenueAccount, type UserVenueDescriptor, type VenueIntent, type VenueSigner } from './index.js';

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

  it('is the first 128 bits of sha256(venue NUL key): the same id node:crypto gives', () => {
    expect(venueClientOrderId('test-sim', 'order:user-1:desk-7:1')).toBe('0x658b6e9a073ea294dbc7e818a6a0342b');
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
    { kind: 'withdraw', asset: 'USDC', amount: 1n, destination: '0xowner', withdrawalKey: 'withdraw:u:1' },
    { kind: 'approve_builder_fee', builder: '0xbuilder', maxFeeBps: 1n },
    { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' },
    { kind: 'approve_agent', agentAddress: '0xagent', agentName: 'bot', validUntil: null },
    { kind: 'revoke_agent', agentAddress: '0xagent' },
  ];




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

  it('refuses an agent key a spot-perps move and a mode change; the owner may sign both (J-derivatives-29 #3 #6)', () => {
    const classMove: VenueIntent = {
      kind: 'spot_perps_transfer',
      direction: 'perps_to_spot',
      asset: 'USDC',
      amount: parseAmount('200'),
      moveKey: 'class-move:0xowner:to-spot:d-1',
    };
    const modeChange: VenueIntent = { kind: 'set_account_mode', mode: 'standard', changeKey: 'account-mode:0xowner:standard:c-1' };
    for (const intent of [classMove, modeChange]) {
      expect(refusalCode(() => assertSignerMaySign(account, agent, intent))).toBe('agent_not_permitted');
      expect(() => assertSignerMaySign(account, owner, intent)).not.toThrow();
    }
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
    asset: 'USDC',
    amount: parseAmount('150'),
    moveKey: 'agent:move:m-1',
    ...extra,
  });
  const create: VenueIntent = { kind: 'create_sub_account', name: 'TEST agent', subAccountKey: 'agent:account:a-1' };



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

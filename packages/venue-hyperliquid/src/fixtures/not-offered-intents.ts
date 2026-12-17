import { subAccountTransferAssetOf } from '@intafaced/venue-contracts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { VenueIntent } from '@intafaced/venue-contracts';
import type { NOT_OFFERED } from '../not-offered.js';

const a = parseAmount;
const SUB = '0x00000000000000000000000000000000000000c3';
/**
 * TEST: a well-formed intent of every kind NOT_OFFERED names, and of the sub-account kinds the adapter builds, so the
 * tests load whichever of those the adapter refuses. Assigned through `INTENTS` so an extra kind is allowed, while a
 * kind added to NOT_OFFERED still fails to compile until it is here too.
 */
const INTENTS = {
  create_sub_account: { kind: 'create_sub_account', name: 'TEST sub', subAccountKey: 'sub:owner:1' },
  sub_account_transfer: {
    kind: 'sub_account_transfer',
    subAccount: SUB,
    direction: 'into_sub_account',
    asset: subAccountTransferAssetOf({}, 'USDC'),
    amount: a('1'),
    moveKey: 'move:owner:1',
  },
  market_margin_transfer: {
    kind: 'market_margin_transfer',
    symbol: 'ETH-PERP',
    direction: 'into_market',
    asset: 'USDC',
    amount: a('1'),
    moveKey: 'move:owner:2',
  },
  set_position_mode: { kind: 'set_position_mode', symbol: 'ETH-PERP', mode: 'hedge', changeKey: 'change:owner:3' },
  move_position: { kind: 'move_position', subAccount: SUB, direction: 'into_sub_account', symbol: 'ETH-PERP', moveKey: 'move:owner:7' },
  move_trigger: {
    kind: 'move_trigger',
    symbol: 'ETH-PERP',
    venueClientOrderId: '0x00000000000000000000000000000007',
    triggerPrice: a('1900'),
    price: a('1890'),
  },
  vault_transfer: { kind: 'vault_transfer', vault: SUB, direction: 'deposit', asset: 'USDC', amount: a('1'), moveKey: 'move:owner:4' },
  staking_transfer: { kind: 'staking_transfer', direction: 'to_staking', asset: 'HYPE', amount: a('1'), moveKey: 'move:owner:5' },
  staking_delegate: {
    kind: 'staking_delegate',
    validator: SUB,
    direction: 'delegate',
    asset: 'HYPE',
    amount: a('1'),
    moveKey: 'move:owner:6',
  },
} satisfies { readonly [K in VenueIntent['kind']]?: Extract<VenueIntent, { kind: K }> };

export const NOT_OFFERED_INTENTS: { readonly [K in keyof typeof NOT_OFFERED]: Extract<VenueIntent, { kind: K }> } = INTENTS;

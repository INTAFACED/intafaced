import type { VenueIntent } from '@intafaced/venue-contracts';

export type BuiltIntentKind =
  | 'place_order'
  | 'place_orders'
  | 'cancel_order'
  | 'cancel_orders'
  | 'schedule_cancel'
  | 'amend_order'
  | 'replace_order'
  | 'update_leverage'
  | 'update_isolated_margin'
  | 'withdraw'
  | 'usd_send'
  | 'spot_perps_transfer'
  | 'market_margin_transfer'
  | 'set_account_mode'
  | 'approve_builder_fee'
  | 'approve_agent'
  | 'revoke_agent'
  | 'create_sub_account'
  | 'sub_account_transfer';

export type BuiltIntent = Extract<VenueIntent, { kind: BuiltIntentKind }>;

export const NOT_OFFERED: Readonly<Record<Exclude<VenueIntent['kind'], BuiltIntentKind>, string>> = {
  set_position_mode: 'a position mode switch is not offered: the venue holds one net position per contract',
  move_position: 'moving an open position between accounts is not offered by the venue',
  // External: Hyperliquid's `modify` would move a trigger order in place, but it carries no builder field, and our builder fee is
  // never dropped: a stop or target there is moved by placing it again and cancelling the old one (a dragged line), or
  // by cancelling it and placing it again (the breakeven press).
  move_trigger: 'moving a stop or target in place is not offered on this venue: its one-action change carries no builder fee',
  vault_transfer: 'a move into or out of a vault is not offered by this adapter yet',
  staking_transfer: 'a move into or out of staking is not offered by this adapter yet',
  staking_delegate: 'delegating to a validator is not offered by this adapter yet',
};

export function isBuiltIntent(intent: VenueIntent): intent is BuiltIntent {
  return !Object.hasOwn(NOT_OFFERED, intent.kind);
}

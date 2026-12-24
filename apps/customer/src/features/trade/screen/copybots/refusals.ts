import { isVerifyFirst, type ApiResult } from '../../../../shared/api';
import { refusalCopy } from '../../../../data';
import type { RefusalCopy } from '../../../../data';

type Words = { title: string; body: string };

const DEVICE: Readonly<Record<string, Words>> = {
  'device.storage_unavailable': {
    title: 'This browser can’t keep your request safe',
    body: 'Turn on site storage and use a browser that supports tabs working together, then try again. Nothing was sent.',
  },
};

const BOTS: Readonly<Record<string, Words>> = {
  'trade.algo_disabled': { title: 'Bots are switched off', body: 'New schedules can’t be created right now. Nothing was started.' },
  'trade.algo_volume_immature': {
    title: 'Not enough trading history for this bot',
    body: 'Volume-based bots need a longer record of this market’s volume. Use a time-based (TWAP) schedule instead.',
  },
  'trade.algo_unsupported_kind': { title: 'That bot type isn’t available', body: 'Choose another type.' },
  'trade.algo_insufficient_balance': {
    title: 'Not enough funds for the first slice',
    body: 'The first slice needs more than your available balance. Lower the amount or add funds, then try again. Nothing was started and nothing was held.',
  },
  'trade.algo_balance_unreadable': {
    title: 'We couldn’t check your balance',
    body: 'The balance read failed, so the schedule was not started. Nothing was held.',
  },
  'trade.algo_mark_policy_unset': {
    title: 'The price check isn’t configured',
    body: 'The mark age limit isn’t set, so a schedule can’t start. Nothing was held.',
  },
  'trade.fee_schedule_blank': {
    title: 'Trading fees aren’t set',
    body: 'A schedule can’t start until the fee schedule is published. Nothing was held.',
  },
  'trade.algo_invalid_qty': { title: 'Check the amount', body: 'The amount is too small for this market’s lot size, or not valid.' },
  'trade.algo_invalid_schedule': { title: 'Check the schedule', body: 'The gap between slices can’t be longer than the whole run.' },
  'trade.algo_market_closed': { title: 'This market isn’t open', body: 'A schedule can’t start on a closed market.' },
  'trade.algo_no_liquidity': {
    title: 'No one is trading this market right now',
    body: 'A slice can’t be placed without orders on the other side.',
  },
  'trade.algo_no_volume': { title: 'No trading volume to follow', body: 'Volume-based bots need recent trades in this market.' },
  'trade.algo_price_band': { title: 'Your limit price is outside the allowed range', body: 'Choose a price closer to the market price.' },
  'trade.algo_mark_missing': {
    title: 'No reference price right now',
    body: 'Slices pause until a price is available. Nothing was placed.',
  },
  'trade.algo_mark_invalid': { title: 'The reference price can’t be used', body: 'Slices pause until it is available again.' },
  'trade.algo_mark_unusable': { title: 'The reference price can’t be used', body: 'Slices pause until it is available again.' },
  'trade.algo_duplicate_id': { title: 'That schedule already exists', body: 'We kept the first one. Check My bots.' },
  'trade.algo_not_found': { title: 'We couldn’t find that schedule', body: 'Check the ID, or look in My bots.' },
  'trade.algo_bad_state': { title: 'That isn’t possible in this state', body: 'Refresh the schedule and check its status.' },
  'trade.algo_cancel_incomplete': {
    title: 'Some slices could not be cancelled',
    body: 'The schedule is halted. Check Open orders on the spot desk and cancel any that remain.',
  },
  'trade.algo_child_cancel_failed': { title: 'A placed slice could not be cancelled', body: 'Check Open orders on the spot desk.' },
  'trade.algo_child_refused': { title: 'A slice was refused', body: 'The schedule is halted so you can check it.' },
  'trade.algo_resume_extends_too_far': {
    title: 'It can’t run that much longer',
    body: 'The schedule would extend past the allowed time. Stop it and set up a new one.',
  },
  'trade.algo_principal_unavailable': { title: 'The schedule can’t act for you right now', body: 'Nothing was changed. Try again later.' },
};

const GRID: Readonly<Record<string, Words>> = {
  'trade.bots_paused_by_platform': {
    title: 'Paused by the platform',
    body: 'The platform has paused new bots of this type or on this market. Bots already running keep running. Nothing was created.',
  },
  'trade.bots_verification_insufficient': {
    title: 'Verification insufficient',
    body: 'Bots need a higher verification level than your account has. Finish verification, then set up a bot. Nothing was created.',
  },
  'trade.bots_verification_level_not_set': {
    title: 'Bots are closed: no verification level is set',
    body: 'The platform hasn’t set the verification level bots need, so no one can start a bot. Nothing was created.',
  },
  'trade.grid_request_key_invalid': { title: 'This request can’t be sent', body: 'Refresh the page and try again. Nothing was created.' },
  'trade.grid_request_conflict': {
    title: 'That request already made a different bot',
    body: 'We kept the first bot. Check My bots. Nothing new was created.',
  },
  'trade.grid_market_not_found': { title: 'That market isn’t listed', body: 'Choose a market from the list. Nothing was created.' },
  'trade.grid_market_not_spot': {
    title: 'That market isn’t open for spot trading',
    body: 'Choose an open spot market. Nothing was created.',
  },
  'trade.bots_grid_bounds_not_set': {
    title: 'Enter both bounds',
    body: 'Lower price and Upper price are both required and must be above zero. Nothing was created.',
  },
  'trade.bots_grid_bounds_band_not_set': {
    title: 'The allowed price range isn’t set',
    body: 'The platform hasn’t set how far the bounds may be from the market price, so no grid bot can start. Nothing was created.',
  },
  'trade.bots_grid_bounds_out_of_band': {
    title: 'A bound is too far from the market price',
    body: 'Keep Lower price and Upper price within the distance shown under the market. Nothing was created.',
  },
  'trade.grid_investment_required': {
    title: 'Enter an Investment',
    body: 'Investment is required and must be above zero. Nothing was created.',
  },
  'trade.grid_count_required': { title: 'Enter Grids', body: 'Say how many grid levels to place. Nothing was created.' },
  'trade.grid_bounds_inverted': {
    title: 'Lower price must be below Upper price',
    body: 'Swap or change the bounds. Nothing was created.',
  },
  'trade.grid_count_range_not_set': {
    title: 'The allowed grid count isn’t set',
    body: 'The platform hasn’t set how many grid levels a bot may use, so no grid bot can start. Nothing was created.',
  },
  'trade.bots_grid_count_out_of_range': {
    title: 'Grids is out of range',
    body: 'Choose a grid count inside the allowed range shown under the field. Nothing was created.',
  },
  'trade.grid_spacing_below_tick': {
    title: 'The levels are too close together',
    body: 'At this range the levels would be closer than the market’s price step. Widen the range or use fewer grids. Nothing was created.',
  },
  'trade.grid_level_below_minimum': {
    title: 'Each level would be too small',
    body: 'The investment split across the grids is below the market’s smallest order. Invest more or use fewer grids. Nothing was created.',
  },
  'trade.grid_mark_unavailable': {
    title: 'No market price right now',
    body: 'A grid is placed around the current bid and ask, and this market has none. Nothing was created.',
  },
  'trade.grid_reserve_exceeds_balance': {
    title: 'Not enough free balance',
    body: 'The investment is more than you have free after your other bots and copies. Lower it or add funds. Nothing was held.',
  },
  'trade.grid_initialization_failed': {
    title: 'The grid could not start',
    body: 'Its levels could not all be placed, so every placed order was cancelled and the reserve was released.',
  },
  'trade.bots_grid_wallet_required': {
    title: 'Connect your wallet',
    body: 'The bot trades on your own venue account, so connect the wallet that holds it. Nothing was created.',
  },
  'trade.bots_grid_builder_fee_unapproved': {
    title: 'Approve our builder fee first',
    body: 'Every sell the grid places carries our builder fee, so your wallet approves it once on your venue account. Nothing was created.',
  },
  'trade.bots_grid_wallet_rejected': {
    title: 'You rejected the signature',
    body: 'Your wallet did not sign the agent permission, so the bot placed nothing. Create it again to sign.',
  },
  'trade.bots_grid_wallet_failed': {
    title: 'Your wallet did not answer',
    body: 'Nothing was signed, so the bot placed nothing. Check your wallet and try again.',
  },
  'trade.bots_grid_not_signing': {
    title: 'The agent permission is no longer asked for',
    body: 'Refresh to see the bot as it is now. Nothing more was sent.',
  },
  'trade.bots_grid_venue_unreadable': {
    title: 'The venue could not be read',
    body: 'Your balance on the venue could not be read just now, so nothing was created. Try again in a moment.',
  },
  'trade.bots_grid_agent_key_unset': {
    title: 'Grids on the venue are not set up',
    body: 'The platform has not set up the key a grid signs with, so no grid runs on the venue. Nothing was created.',
  },
  'trade.bots_grid_withdraw_not_permitted': {
    title: 'A bot can’t withdraw',
    body: 'Its agent permission can’t withdraw. You withdraw from the venue with your own wallet. Nothing was moved.',
  },
  'trade.grid_tick_failed': {
    title: 'The grid could not check its orders',
    body: 'It tries again on its next check. Your reserve and orders stay as they are.',
  },
  'trade.bots_withdraw_amount_invalid': {
    title: 'Enter an amount to withdraw',
    body: 'The amount must be a number above zero. Nothing was withdrawn.',
  },
  'trade.bots_withdraw_asset_mismatch': {
    title: 'This bot’s profit is in another asset',
    body: 'Withdraw in the asset the bot trades against. Nothing was withdrawn.',
  },
  'trade.bots_withdraw_cap_unset': {
    title: 'Withdrawals are closed: no daily limit is set',
    body: 'The platform hasn’t set a daily withdrawal limit for this asset, so no profit can be withdrawn. Nothing was withdrawn.',
  },
  'trade.bots_withdraw_cap_exceeded': {
    title: 'Over your daily withdrawal limit',
    body: 'This amount is more than you have left to withdraw today. Lower it or try again tomorrow. Nothing was withdrawn.',
  },
  'trade.bots_withdraw_exceeds_profit': {
    title: 'More than the bot’s profit',
    body: 'You can withdraw only the profit the bot has made, not its investment. Lower the amount. Nothing was withdrawn.',
  },
  'trade.bots_withdraw_exceeds_balance': {
    title: 'More than you have free',
    body: 'Part of this profit is held in open orders or in the coin the bot bought. Lower the amount. Nothing was changed.',
  },
  'trade.bots_withdraw_reserve_released': {
    title: 'This bot has stopped',
    body: 'It no longer sets anything aside, so there is nothing to withdraw here.',
  },
  'trade.bots_withdraw_conflict': {
    title: 'That request was already used for a different withdrawal',
    body: 'Close this and start again. Nothing more was withdrawn.',
  },
  'identity.step_up_required': {
    title: 'Confirm it’s you first',
    body: 'This withdrawal needs a passkey or authenticator code for this exact amount. Nothing was withdrawn.',
  },
  'identity.step_up_unavailable': {
    title: 'We can’t confirm it’s you right now',
    body: 'The confirmation service isn’t answering, so nothing was withdrawn. Try again later.',
  },
  'trade.grid_not_found': { title: 'We couldn’t find that grid bot', body: 'Check My bots.' },
  'trade.grid_request_invalid': { title: 'This grid request is incomplete', body: 'Check each field and try again.' },
  'trade.grid_direction_not_built': {
    title: 'Only a neutral grid can run',
    body: 'Long and short grids aren’t built. Choose a neutral grid.',
  },
  'trade.grid_settlement_not_built': {
    title: 'A stop keeps what the bot bought',
    body: 'Selling the bought coins when the bot stops isn’t built. Stop it and keep them.',
  },
  'trade.api_withdraw_not_allowed': {
    title: 'No API key or bot can withdraw',
    body: 'Withdraw from the venue with your own wallet: you sign it there. Nothing was moved.',
  },
  'trade.grid_not_running': { title: 'This grid bot has already stopped', body: 'Refresh to see its final state.' },
  'trade.bots_grid_topup_amount_invalid': {
    title: 'Enter an amount to top up',
    body: 'The amount must be a number above zero. Nothing was changed.',
  },
  'trade.bots_grid_topup_quote_only': {
    title: 'A grid is topped up in its quote coin only',
    body: 'A grid invests the coin it buys with, the one its investment is shown in. Choose that coin. Nothing was changed.',
  },
  'trade.bots_grid_topup_exceeds_free': {
    title: 'More than you have free',
    body: 'A top-up can use only what is free after your other bots and copies, shown as Free to add. Lower the amount. Nothing was changed.',
  },
  'trade.bots_grid_topup_conflict': {
    title: 'That request was already used for a different top-up',
    body: 'Close this and start again. Nothing more was added.',
  },
  'trade.bots_grid_trailing_shift_limit_required': {
    title: 'Enter a shift limit.',
    body: 'Trailing needs a shift limit: how far, in percent, the grid may move in all. Nothing was changed.',
  },
  'trade.bots_grid_trailing_shift_limit_invalid': {
    title: 'The shift limit is out of range',
    body: 'Enter a percent above 0 and at most 100. Nothing was changed.',
  },
  'trade.bots_grid_min_count_invalid': {
    title: 'The minimum grid count must be a whole number',
    body: 'Enter a whole number of at least 2. Nothing was changed.',
  },
  'trade.bots_grid_min_count_above_count': {
    title: 'The minimum can’t be more than the grid count.',
    body: 'Enter a minimum no larger than this grid’s grid count, shown above. Nothing was changed.',
  },
  'trade.bots_grid_trailing_not_built': {
    title: 'Trailing isn’t built',
    body: 'Your settings passed every check, but a grid can’t trail the price. It keeps its range. Nothing was changed.',
  },
  'trade.bots_grid_rsi_source_not_set': {
    title: 'An RSI exit can’t be saved',
    body: 'No RSI source is connected, so the bot can’t read RSI. Nothing was saved.',
  },
  'trade.bots_grid_exit_price_invalid': {
    title: 'Check the exit prices',
    body: 'Each exit is a price above zero, and the falls-to price must be below the rises-to price. Nothing was saved.',
  },
  'trade.bots_grid_idle_yield_unwired': {
    title: 'Earning on idle funds isn’t connected',
    body: 'A grid earns on its idle funds only through the bank’s earn service, which isn’t connected here. Nothing was moved.',
  },
  'trade.recurring_weights_not_100': {
    title: 'The weights must add up to 100%',
    body: 'Change the weights so they total exactly 100%. Nothing was saved.',
  },
  'trade.recurring_price_range_inverted': {
    title: 'Check the price range',
    body: 'The lowest price must be below the highest price. Nothing was saved.',
  },
  'trade.recurring_card_funding_off': {
    title: 'Card funding is switched off',
    body: 'Card funding needs the card processor, which is switched off in this build. Nothing was saved.',
  },
  'trade.recurring_field_invalid': {
    title: 'Check the form',
    body: 'Each amount and weight is a number above zero. Nothing was saved.',
  },
  'trade.recurring_market_not_found': {
    title: 'That coin can’t be bought here',
    body: 'Choose a coin the venue lists as an open spot market. Nothing was saved.',
  },
  'trade.recurring_wallet_required': {
    title: 'Connect your wallet',
    body: 'A recurring buy trades on your own venue account. Nothing was saved.',
  },
  'trade.recurring_builder_fee_unapproved': {
    title: 'Approve our builder fee first',
    body: 'Ending a recurring buy sells what it bought, and every sell carries our builder fee. Nothing was saved.',
  },
  'trade.recurring_agent_key_unset': {
    title: 'Recurring buys aren’t set up here',
    body: 'The key that places a recurring buy’s orders hasn’t been set. Nothing was saved.',
  },
  'trade.recurring_not_signing': {
    title: 'The permission isn’t needed now',
    body: 'This recurring buy already has its permission, or has ended. Nothing was sent.',
  },
  'trade.recurring_ended': { title: 'This recurring buy has ended', body: 'Nothing was changed.' },
  'trade.recurring_not_found': { title: 'We couldn’t find that recurring buy', body: 'Check your recurring buys and try again.' },
  'trade.recurring_request_conflict': {
    title: 'That request was already used',
    body: 'Open the form again to set up a new recurring buy. Nothing was saved.',
  },
  'trade.recurring_unavailable': {
    title: 'Recurring buys aren’t available right now',
    body: 'A recurring buy trades on your own venue account, and no venue is connected here. Nothing was saved.',
  },
  'trade.recurring_wallet_rejected': {
    title: 'Your wallet did not sign',
    body: 'Nothing is bought until your wallet signs the permission. Your recurring buy is saved and waits for it.',
  },
  'trade.recurring_wallet_failed': {
    title: 'Your wallet could not sign',
    body: 'Nothing is bought until your wallet signs the permission. Try again.',
  },
  'trade.grid_unavailable': {
    title: 'Grid bots aren’t available right now',
    body: 'The grid service isn’t switched on here. Nothing was created.',
  },
};

export function roomRefusal(failure: Extract<ApiResult<unknown>, { ok: false }>): RefusalCopy & { code: string | null } {
  if (isVerifyFirst(failure)) return { ...refusalCopy('denied.kyc_required', { gap: failure.messageCopy?.gap }), code: null };
  const code = failure.code ?? null;
  const words = code ? (BOTS[code] ?? GRID[code] ?? DEVICE[code]) : undefined;
  if (words) return { ...words, code };
  if (failure.reason === 'aborted' && failure.message) return { title: 'Not sent', body: failure.message, code };
  if (failure.reason === 'unreachable') {
    return { title: 'Can’t reach the service', body: 'Nothing was changed. Check your connection and try again.', code };
  }
  if (failure.reason === 'uncertain') {
    return { title: 'We can’t tell if that went through', body: 'Check the list before trying again. Your request is remembered.', code };
  }
  if (failure.reason === 'not_mounted') {
    return {
      title: 'This service isn’t available right now',
      body: 'Nothing was changed. It is not switched on in this environment.',
      code,
    };
  }
  if (failure.reason === 'unauthorized') return { ...refusalCopy('auth.unauthorized'), code };
  return { ...refusalCopy(code ?? 'unknown'), code };
}

export const KNOWN_ROOM_CODES: readonly string[] = [...Object.keys(BOTS), ...Object.keys(GRID)];

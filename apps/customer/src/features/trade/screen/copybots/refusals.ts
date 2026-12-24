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

const RECURRING: Readonly<Record<string, Words>> = {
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
};

export function roomRefusal(failure: Extract<ApiResult<unknown>, { ok: false }>): RefusalCopy & { code: string | null } {
  if (isVerifyFirst(failure)) return { ...refusalCopy('denied.kyc_required', { gap: failure.messageCopy?.gap }), code: null };
  const code = failure.code ?? null;
  const words = code ? (BOTS[code] ?? RECURRING[code] ?? DEVICE[code]) : undefined;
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

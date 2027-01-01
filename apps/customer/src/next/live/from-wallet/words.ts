/** Why an order from somebody's own wallet was refused, in words that say what is true and what to do. */
import { said, type Refusal } from '../orders/words';
import type { ApiResult } from '../../../shared/api';

type No = Extract<ApiResult<unknown>, { ok: false }>;
const WORDS: Readonly<Record<string, string>> = {
  input_invalid: 'We couldn’t read this request. Nothing was ordered. Open the form again.',
  too_many_requests: 'Too many requests. Try again in a minute.',
  sign_in: 'Sign in first.',
  wallet_not_yours: 'Verify first that this wallet is yours. One signature, free, and it moves nothing.',
  wallet_invalid: 'This wallet can’t be used here.',
  signature_invalid: 'Invalid signature. Nothing was ordered. Review it again.',
  proof_expired: 'Timed out. Try again.',
  chain_unavailable: 'The network can’t be read right now, so nothing was ordered. Try again in a moment.',
  order_book_unavailable: 'The order book isn’t responding. Nothing was ordered. Try again in a moment.',
  token_not_listed: 'This coin can’t be traded from your wallet.',
  same_token: 'Choose two different coins.',
  amount_invalid: 'This amount can’t be read.',
  price_off_market: 'Price too far from the market. Choose a closer one.',
  no_fresh_price: 'No fresh price right now. Nothing was ordered. Try again in a moment.',
  no_route: 'No liquidity for this amount right now. Try a larger or smaller one.',
  still_counting: 'Your last transaction is still confirming. Try again in a moment.',
  insufficient_balance: 'Your wallet balance is too low for this.',
  contract_wallet: 'This kind of wallet can’t sign orders here yet.',
  too_many_orders: 'Too many open orders. Cancel one first.',
  put_away: 'You discarded this order. Place a new one if you still want it.',
  open_elsewhere:
    'This order is still waiting in a wallet, maybe on your other device. Finish it there or discard it. Nothing was ordered here.',
  app_old: 'This page is out of date. Reload it. Nothing is lost.',
  order_is_there: 'Already placed. Find it in your list. Cancel it there if you no longer want it.',
  not_our_order: 'This isn’t the order you reviewed. Nothing was ordered.',
  validity_refused: 'The order expired. Nothing was ordered. Review it again.',
  not_approved: 'The permission is still confirming. Try again in a moment.',
  order_not_found: 'This isn’t here any more.',
  order_closed: 'It has already ended.',
  plan_not_found: 'This isn’t here any more.',
  repeat_unavailable: 'Recurring buys aren’t available from your wallet yet.',
  stop_unavailable: 'Stop losses aren’t available from your wallet yet.',
  schedule_invalid: 'Invalid order. Change the amount, price or schedule, then review it again.',
  stop_earlier_first:
    'An earlier order is inactive because its permission was revoked. A new order would reactivate it. Cancel that one first, then place this.',
  nothing_waiting: 'Nothing to withdraw.',
  other_app: 'Another app may still need this money, so it can’t be withdrawn yet.',
  not_practice: 'Not available here.',
  frozen: 'Your account is frozen, so no new orders. You can still cancel open ones.',
  freeze_unknown: 'We couldn’t check whether your account is frozen, so nothing was ordered. Try again in a moment.',
};
export function refusalOf(no: No): Refusal {
  const code = no.code ?? `next.${no.reason}`;
  const own = /^onchain_desk\.(.+)$/.exec(code)?.[1];
  return {
    refused: code,
    words: (own && WORDS[own]) || said(no.message, 'This can’t be reached right now. Try again in a moment.'),
  };
}
export const AWAY = 'Trading from your own wallet can’t be reached right now. Open orders continue without us.';

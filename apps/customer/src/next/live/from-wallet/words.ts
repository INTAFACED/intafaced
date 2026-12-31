/** Why an order from somebody's own wallet was refused, in words that say what is true and what to do. */
import { said, type Refusal } from '../orders/words';
import type { ApiResult } from '../../../shared/api';

type No = Extract<ApiResult<unknown>, { ok: false }>;
const WORDS: Readonly<Record<string, string>> = {
  input_invalid: 'This couldn’t be read, so nothing was ordered. Open the form again.',
  too_many_requests: 'That was asked too often just now. Try again in a minute.',
  sign_in: 'Sign in first.',
  wallet_not_yours: 'Say first that this wallet is yours. That is one signature, it is free and moves nothing.',
  wallet_invalid: 'This wallet can’t be used here.',
  signature_invalid: 'The signature doesn’t fit. Nothing was ordered. Review it again.',
  proof_expired: 'That took too long. Try it again.',
  chain_unavailable: 'The network can’t be read right now, so nothing was ordered. Try again in a moment.',
  order_book_unavailable: 'Nobody who trades it can be asked right now. Nothing was ordered. Try again in a moment.',
  token_not_listed: 'This coin can’t be traded from your wallet.',
  same_token: 'Choose another coin to trade it for.',
  amount_invalid: 'This amount can’t be read.',
  price_off_market: 'This price is too far from what the coin is worth now. Choose one that is closer.',
  no_fresh_price: 'Nobody knows a fresh price right now, so nothing was ordered. Try again in a moment.',
  no_route: 'Nobody trades this amount right now. Try a larger or a smaller one.',
  still_counting: 'Your last transaction is still being counted. Try again in a moment.',
  insufficient_balance: 'There isn’t enough in your wallet for this.',
  contract_wallet: 'This kind of wallet can’t sign orders here yet.',
  too_many_orders: 'Too many orders wait already. Stop one first.',
  put_away: 'You put this away, so it isn’t taken any more. Order it anew if you still want it.',
  open_elsewhere:
    'This order is still open in a wallet, maybe on your other device. Finish it there, or put it away. Nothing was ordered here.',
  app_old: 'This page is too old for that. Reload it, and nothing is lost.',
  order_is_there: 'It was placed already. It stands in your list: stop it there if you don’t want it any more.',
  not_our_order: 'This isn’t the order you reviewed. Nothing was ordered.',
  validity_refused: 'It took too long and its time is over. Nothing was ordered. Review it again.',
  not_approved: 'The permission hasn’t reached everybody yet. Try again in a moment.',
  order_not_found: 'This isn’t here any more.',
  order_closed: 'It is over already.',
  plan_not_found: 'This isn’t here any more.',
  repeat_unavailable: 'Buying again and again isn’t possible from your wallet yet.',
  stop_unavailable: 'A stop isn’t possible from your wallet yet.',
  schedule_invalid: 'It can’t be ordered like that. Change the amount, the price or how often, and review it again.',
  stop_earlier_first:
    'Something you ordered before can’t trade now, because its permission was taken away. A new order would start it again. Stop that one first, then order this.',
  nothing_waiting: 'There is nothing to bring back.',
  other_app: 'Another app may still use this money, so it stays there for now.',
  not_practice: 'There is none to get here.',
  frozen: 'You froze everything, so nothing new is ordered. What already waits can still be ended.',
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
export const AWAY = 'Trading from your own wallet can’t be reached right now. Orders that already wait go on without us.';

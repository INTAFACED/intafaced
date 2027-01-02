/** Why the service refused, in words that say what is true and what to do. None of them says that nothing left where nobody can know that. */
import { cutWords } from '../../base/brought.ts';
import type { Refused } from '../../plug';
import { said, type Refusal } from '../orders/words';
import type { ApiResult } from '../../../shared/api';

type No = Extract<ApiResult<unknown>, { ok: false }>;
const WORDS: Readonly<Record<string, string>> = {
  not_found: 'This isn’t here any more.',
  no_wallet: 'You need a wallet first. Nothing was sent.',
  id_used: 'This form was already used. Open it again.',
  amount_zero: 'Say how much.',
  too_many_open: 'Too many open requests. Wait for answers, or take some back.',
  nobody: 'No one found with that name. They switch it on in their account, or you send them a link.',
  yourself: 'That is you.',
  they_have_no_wallet: 'They have no wallet yet, so nothing can arrive. Send them a link.',
  names_unavailable: 'Name search isn’t available right now. Try again in a moment.',
  lookups_used_up: 'Too many name searches. Try again in a minute.',
  name_changed: 'This name changed or belongs to someone else now. Choose the person again.',
  not_wanted: 'They don’t accept requests from you.',
  asked_often: 'Daily limit for requests to this person reached. You can ask again tomorrow.',
  network_unseen: 'The network can’t be read right now. Try again in a moment. It goes out only once, however often you press.',
  not_enough: 'There isn’t enough in your wallet for this. Nothing was sent.',
  parts_changed: 'The amount available from your savings changed. Nothing was sent. Review it again.',
  signature_wrong: 'The signature doesn’t match this payment. Nothing was sent. Review it again.',
  signatures_missing: 'Not all of it was signed. Nothing was sent. Review it again.',
  other_wallet: 'This is paid from a different wallet. Open that one, then review it again. Nothing was sent.',
  not_your_wallet: 'This wallet isn’t connected to your account any more. Nothing was sent. Review it again.',
  wallet_is_contract: 'Pay can’t take the signature of a smart account. Nothing was sent. Open your INTAFACED wallet to pay.',
  other_account: 'Another account here pays from this wallet. Nothing was sent. Open your INTAFACED wallet to pay.',
  over: 'This has ended and can’t be paid any more.',
  signed_already: 'Already paid, or on its way.',
  cannot_remind: 'Too soon to remind them again.',
  nothing_to_stop: 'Nothing left to stop.',
  links_unset: 'Payment links aren’t available yet. Pay someone by name.',
  claim_key_used: 'This link already exists. Open the form again.',
  link_not_open: 'No longer available: it was collected or went back.',
  shares_do_not_add_up: 'The shares don’t add up to the bill.',
  person_twice: 'Somebody is in it twice.',
};
export function refusalOf(no: Pick<No, 'code' | 'message'> & Partial<Pick<No, 'reason'>>): Refusal {
  const code = no.code ?? `next.${no.reason}`;
  const own = /^personal_pay\.(.+)$/.exec(code)?.[1];
  return { refused: code, words: (own && WORDS[own]) || said(no.message, 'Not available right now. Try again in a moment.') };
}
export const AWAY = 'Payments between people aren’t available right now.';
/** What was read under one wallet isn't signed by another one, or by none. `shut`: the one they chose, where it lets nobody in. */
export const otherWallet = (shut: { readonly name: string } | null | undefined): Refused =>
  shut
    ? { refused: 'next.wallet_shut', words: `${cutWords(shut.name)} Nothing was sent.` }
    : { refused: 'next.other_wallet', words: 'Another wallet is open now. Nothing was sent. Review it again.' };

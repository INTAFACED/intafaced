/** Why the service refused, in words that say what is true and what to do. None of them says that nothing left where nobody can know that. */
import { said, type Refusal } from '../orders/words';
import type { ApiResult } from '../../../shared/api';

type No = Extract<ApiResult<unknown>, { ok: false }>;
const WORDS: Readonly<Record<string, string>> = {
  not_found: 'This isn’t here any more.',
  no_wallet: 'You need a wallet first. Nothing was sent.',
  id_used: 'This form was used already. Open it again.',
  amount_zero: 'Say how much.',
  too_many_open: 'Too many are open at once. Wait until some are answered, or take some back.',
  nobody: 'Nobody can be found by that name. They switch it on in their account, or you send them a link.',
  yourself: 'That is you.',
  they_have_no_wallet: 'They have no wallet yet, so nothing can arrive. Send them a link.',
  names_unavailable: 'Names can’t be looked up right now. Try again in a moment.',
  lookups_used_up: 'You looked up many names just now. Try again in a minute.',
  name_changed: 'Somebody else has this name now, or it changed. Choose who you mean again.',
  not_wanted: 'They don’t want to be asked for money by you.',
  asked_often: 'You asked the same person too often in one day. You can ask them again tomorrow.',
  network_unseen: 'The network can’t be seen right now. Try again in a moment. However often you press, it goes out only once.',
  not_enough: 'There isn’t enough in your wallet for this. Nothing was sent.',
  parts_changed: 'What can come out of your savings has changed. Nothing was sent. Look at it again.',
  signature_wrong: 'The signature doesn’t fit this payment. Nothing was sent. Review it again.',
  signatures_missing: 'Not all of it was signed. Nothing was sent. Review it again.',
  over: 'This is over and can’t be paid any more.',
  signed_already: 'It is paid already, or on its way.',
  cannot_remind: 'They can’t be reminded again yet.',
  nothing_to_stop: 'There is nothing left to stop.',
  links_unset: 'Links aren’t there yet. Pay somebody by their name.',
  claim_key_used: 'This link was made already. Open the form again.',
  link_not_open: 'It can’t be taken any more: somebody collected it, or it went back.',
  shares_do_not_add_up: 'The shares don’t come to the bill.',
  person_twice: 'Somebody is in it twice.',
};
export function refusalOf(no: Pick<No, 'code' | 'message'> & Partial<Pick<No, 'reason'>>): Refusal {
  const code = no.code ?? `next.${no.reason}`;
  const own = /^personal_pay\.(.+)$/.exec(code)?.[1];
  return { refused: code, words: (own && WORDS[own]) || said(no.message, 'This can’t be reached right now. Try again in a moment.') };
}
export const AWAY = 'Payments between people can’t be reached right now.';

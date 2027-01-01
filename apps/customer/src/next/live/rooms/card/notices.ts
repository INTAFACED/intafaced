import { cmp, isDec } from '../../../base/dec.ts';
import { usd } from '../../../base/cents.ts';
import { money } from '../../../base/format.ts';
import type { CardNotice } from '../../../plug/rooms/card.ts';

type Detail = Pick<CardNotice, 'state' | 'repair' | 'description'>;
type Event = Omit<CardNotice, keyof Detail>;

const detail = (state: CardNotice['state'], description: string, repair: CardNotice['repair'] = 'none'): Detail => ({
  state,
  description,
  repair,
});
function explain(n: Event, frozen: boolean): Detail {
  if (!n.received) return detail('checking', 'Waiting for confirmation. Check here before trying again.');
  if (n.kind === 'lost') return detail('lost', 'The charge stands.');
  if (n.kind === 'released' && n.held !== '0') return detail('approved', 'Only part of the hold ended. The rest is still set aside.');
  if (n.review !== '0') {
    if (n.reason === 'already_closed')
      return detail('review', 'The shop sent a charge after this purchase closed. No more money left Spending.');
    if (n.kind === 'refund')
      return detail(
        'returned',
        n.minor === '0'
          ? 'The refund is under review. No money moved back to Spending.'
          : 'Part of the refund went back to Spending. The balance is under review.',
      );
    if (n.kind === 'won') return detail('won', 'The dispute was decided in your favour. The amount is under review.');
    if (n.kind === 'advice') return detail('review', 'The issuer’s decision is under review. Check here before trying again.');
    return detail('review', 'The purchase amount needs review.');
  }
  if ((n.kind === 'ask' || (n.kind === 'advice' && n.reason)) && n.approved === false) {
    switch (n.reason) {
      case 'bank.card_frozen':
        return detail('refused', 'The card was frozen at the time.', frozen ? 'unfreeze' : 'none');
      case 'bank.card_operator_frozen':
        return detail('refused', 'The bank had frozen the card. Contact support.');
      case 'bank.card_closed':
        return detail('refused', 'The card was closed.');
      case 'bank.card_not_active':
        return detail('refused', 'This card was unavailable. Check its status.', frozen ? 'unfreeze' : 'none');
      case 'bank.card_limit_exceeded':
        return detail('refused', 'This costs more than your limit per purchase.', 'limit');
      case 'bank.card_daily_limit_exceeded':
        return detail('refused', 'You’ve reached the daily limit.');
      case 'bank.personal_transfer_daily_limit_exceeded':
        return detail('refused', 'You’ve reached what can leave Spending in 24 hours.');
      case 'bank.card_monthly_limit_exceeded':
        return detail('refused', 'You’ve reached the monthly limit.');
      case 'bank.card_wrong_merchant':
        return detail('refused', 'This card is for a different shop. Choose another card.');
      case 'bank.card_wrong_category':
        return detail('refused', 'This card is for another kind of shop. Choose another card.');
      case 'bank.card_channel_off':
        return detail('refused', 'This way of paying is off for this card.');
      case 'deadline':
        return detail('refused', 'The card issuer didn’t hear back in time. Check the receipt.');
      case 'bank.account_frozen_self':
      case 'bank.security_locked':
        return detail('refused', 'Your account was frozen, so nothing could leave Spending.');
      case 'bank.posting_frozen':
      case 'bank.partner_stopped':
        return detail('refused', 'Payments were paused. No money left Spending.');
      case 'bank.card_partner_insufficient_funds':
      case 'insufficient':
        return detail('refused', 'There wasn’t enough in Spending.', 'fund');
      default:
        return detail('refused', 'The issuer couldn’t approve it. Check before trying again.');
    }
  }
  switch (n.kind) {
    case 'ask':
      return detail('approved', 'Set aside for the shop.');
    case 'advice':
      return n.approved
        ? detail('approved', 'The issuer confirmed the payment request.')
        : detail('refused', 'The issuer declined the payment.');
    case 'cleared':
      return detail('collected', 'The shop collected this amount.');
    case 'released':
      return detail('released', 'The hold ended. You can use this money again.');
    case 'refund':
      if (n.minor === '0') return detail('returned', 'The shop reduced its charge. No money needed to return to Spending.');
      return detail('returned', 'The money went back to Spending.');
    case 'dispute':
      return detail('disputed', 'The issuer is reviewing the purchase.');
    case 'won':
      return detail('won', 'The dispute was decided in your favour.');
    default:
      return detail('checking', 'Checking with the issuer.');
  }
}
export function explainNotices(rows: readonly Event[], frozen: boolean): CardNotice[] {
  const refused = new Map(rows.filter((n) => n.kind === 'ask' && n.approved === false).map((n) => [n.purchase, n]));
  return rows.map((n) => {
    const request = n.kind === 'advice' && !n.reason && n.received && n.approved === false ? refused.get(n.purchase) : undefined;
    return { ...n, reason: request?.reason ?? n.reason, ...explain(request ?? n, frozen) };
  });
}
export function why(reason?: string, waiting?: string): string {
  const unpaid = waiting !== undefined && isDec(waiting) && cmp(waiting, '0') > 0;
  return words(reason) + (unpaid ? ` ${usd(waiting)} for bills isn’t set aside yet, so a purchase can still use it.` : '');
}
function words(reason?: string): string {
  switch (reason) {
    case 'day':
      return 'That’s what is left of this card’s daily limit.';
    case 'month':
      return 'That’s what is left of this card’s monthly limit.';
    case 'limit':
      return 'That’s your limit for one purchase.';
    case 'leaving':
      return 'Cards, bank payments and sends share one limit for 24 hours. This is what’s left of it.';
    case 'spending':
      return 'All of it can go in one purchase.';
    case 'frozen':
      return 'Frozen. A purchase already approved can still settle.';
    case 'closed':
      return 'This card is closed.';
    case 'account':
      return 'Your account is frozen, so nothing can leave Spending.';
    case 'paused':
      return 'Payments are paused right now. Your money stays where it is.';
    case 'channel':
      return 'Every way of paying is off for this card.';
    case 'blocked':
      return 'This card can’t make a new purchase.';
    default:
      return 'Your available amount couldn’t be confirmed.';
  }
}

import { cmp, isDec } from '../../../base/dec.ts';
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
  if (n.kind === 'released' && n.held !== '0') return detail('approved', 'Part of the hold was released. The rest is still on hold.');
  if (n.review !== '0') {
    if (n.reason === 'already_closed')
      return detail('review', 'The merchant sent a charge after this purchase closed. Nothing more left Spending.');
    if (n.kind === 'refund')
      return detail(
        'returned',
        n.minor === '0'
          ? 'Refund under review. Nothing has returned to Spending.'
          : 'Part of the refund returned to Spending. The rest is under review.',
      );
    if (n.kind === 'won') return detail('won', 'You won the dispute. The amount is under review.');
    if (n.kind === 'advice') return detail('review', 'The issuer’s decision is under review. Check here before trying again.');
    return detail('review', 'The purchase amount is under review.');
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
        return detail('refused', 'Over your limit per purchase.', 'limit');
      case 'bank.card_daily_limit_exceeded':
        return detail('refused', 'Daily card limit reached.');
      case 'bank.personal_transfer_daily_limit_exceeded':
        return detail('refused', '24-hour limit for Spending reached.');
      case 'bank.card_monthly_limit_exceeded':
        return detail('refused', 'Monthly card limit reached.');
      case 'bank.card_wrong_merchant':
        return detail('refused', 'This card is locked to another merchant. Use a different card.');
      case 'bank.card_wrong_category':
        return detail('refused', 'This card is locked to another merchant category. Use a different card.');
      case 'bank.card_channel_off':
        return detail('refused', 'This payment method is off for this card.');
      case 'deadline':
        return detail('refused', 'The request to the card issuer timed out. Check the receipt.');
      case 'bank.account_frozen_self':
      case 'bank.security_locked':
        return detail('refused', 'Your account was frozen. Nothing left Spending.');
      case 'bank.posting_frozen':
      case 'bank.partner_stopped':
        return detail('refused', 'Payments were paused. Nothing left Spending.');
      case 'bank.card_partner_insufficient_funds':
      case 'insufficient':
        return detail('refused', 'Not enough in Spending.', 'fund');
      default:
        return detail('refused', 'Declined by the card issuer. Check the receipt before trying again.');
    }
  }
  switch (n.kind) {
    case 'ask':
      return detail('approved', 'On hold for the merchant.');
    case 'advice':
      return n.approved ? detail('approved', 'Approved by the card issuer.') : detail('refused', 'Declined by the card issuer.');
    case 'cleared':
      return detail('collected', 'Charged by the merchant.');
    case 'released':
      return detail('released', 'Hold released. The money is available again.');
    case 'refund':
      if (n.minor === '0') return detail('returned', 'The merchant reduced its charge. No refund was needed.');
      return detail('returned', 'Refunded to Spending.');
    case 'dispute':
      return detail('disputed', 'The card issuer is reviewing the dispute.');
    case 'won':
      return detail('won', 'You won the dispute.');
    default:
      return detail('checking', 'Checking with the card issuer.');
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
  return words(reason) + (unpaid ? ` $${money(waiting)} for bills isn’t set aside yet. Purchases can still use it.` : '');
}
function words(reason?: string): string {
  switch (reason) {
    case 'day':
      return 'Left of this card’s daily limit.';
    case 'month':
      return 'Left of this card’s monthly limit.';
    case 'limit':
      return 'Your limit per purchase.';
    case 'leaving':
      return 'Left of your 24-hour limit for cards, bank payments and sends.';
    case 'spending':
      return 'The full amount can go in one purchase.';
    case 'frozen':
      return 'Frozen. Approved purchases can still settle.';
    case 'closed':
      return 'This card is closed.';
    case 'account':
      return 'Your account is frozen. Nothing can leave Spending.';
    case 'paused':
      return 'Payments are paused. Your money stays in Spending.';
    case 'channel':
      return 'All payment methods are off for this card.';
    case 'blocked':
      return 'This card can’t make new purchases.';
    default:
      return 'Available amount unconfirmed.';
  }
}

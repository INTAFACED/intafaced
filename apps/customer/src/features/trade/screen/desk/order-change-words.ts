import { displayAmount, parseAmount } from '../../../../shared/money';
import type { ActionResult } from '../../venue/VenueKit';
import type { VenueOrder } from '../../venue-api';
import { amountAtStep } from '../../venue/own-step';
import { moneyUnit } from '../futures/venue-history-logic';
import type { CancelThenPlace } from './cancel-then-place';
import type { spotVenueCopy } from './venue-copy';

export type ChangeNote = { tone: 'good' | 'bad'; text: string; code?: string };
type T = ReturnType<typeof spotVenueCopy.useCopy>['t'];

export const moneyWords = ({ amount, asset }: { amount: string; asset: string }) =>
  `${amount && amountAtStep(amount, asset)} ${moneyUnit(asset)}`;
export const heldBy = (order: VenueOrder | null | undefined, reviewed: string) =>
  order && (order.reduceOnly || parseAmount(order.locked) > 0n) ? moneyWords({ amount: order.locked, asset: order.lockedAsset }) : reviewed;

export function notDone(t: T, answer: ActionResult): ChangeNote | null {
  switch (answer.kind) {
    case 'rejected':
      return { tone: 'bad', text: t('Change wallet rejected') };
    case 'waiting':
      return { tone: 'bad', text: t('Change waiting') };
    case 'wallet_failed':
      return { tone: 'bad', text: t('Change wallet failed', { message: answer.message }) };
    case 'unknown':
      return { tone: 'bad', text: t('Change unknown') };
    case 'refused':
      return {
        tone: 'bad',
        text: t(answer.beforeWallet ? 'Change not sent' : 'Change refused', { detail: answer.message }),
        ...(answer.code ? { code: answer.code } : {}),
      };
    case 'outcome':
      return answer.outcome.accepted
        ? null
        : { tone: 'bad', text: t('Change refused', { detail: answer.outcome.refusal.detail }), code: answer.outcome.refusal.code };
  }
}

export function replaced(t: T, answer: ActionResult): ChangeNote | null {
  const first = notDone(t, answer);
  if (first || answer.kind !== 'outcome' || !answer.outcome.accepted) return first;
  const [cancel, placed] = answer.outcome.legs ?? [];
  if (!cancel?.accepted) return { tone: 'bad', text: t('Replace nothing changed', { detail: cancel ? cancel.refusal.detail : '' }) };
  if (!placed?.accepted) return { tone: 'bad', text: t('Replace refused after cancel', { detail: placed ? placed.refusal.detail : '' }) };
  const order = placed.order;
  return {
    tone: 'good',
    text: t('Replace done', {
      price: displayAmount(order?.price ?? ''),
      lock: moneyWords({ amount: order?.locked ?? '', asset: order?.lockedAsset ?? '' }),
    }),
  };
}

export function cancelledThenPlaced(t: T, result: CancelThenPlace, reviewed: { price: string; lock: string }): ChangeNote | null {
  switch (result.kind) {
    case 'not_cancelled': {
      const bad = notDone(t, result.answer);
      return result.detail !== null || !bad ? { tone: 'bad', text: t('Replace nothing changed', { detail: result.detail ?? '' }) } : bad;
    }
    case 'gone':
      return { tone: 'bad', text: t('Replace gone') };
    case 'filled':
      return { tone: 'bad', text: t('Replace filled', { filled: displayAmount(result.filled) }) };
    case 'unsure':
      return { tone: 'bad', text: t('Replace cancel unsure') };
    case 'placed': {
      const answer = result.answer;
      if (answer.kind === 'unknown') return { tone: 'bad', text: t('Replace placed unknown') };
      const bad = notDone(t, answer);
      if (bad) {
        const detail =
          answer.kind === 'refused'
            ? answer.message
            : answer.kind === 'outcome' && !answer.outcome.accepted
              ? answer.outcome.refusal.detail
              : bad.text;
        return { ...bad, text: t('Replace refused after cancel', { detail }) };
      }
      const order = answer.kind === 'outcome' && answer.outcome.accepted ? answer.outcome.order : null;
      return {
        tone: 'good',
        text: t('Replace done', {
          price: displayAmount(order?.price ?? reviewed.price),
          lock: heldBy(order, reviewed.lock),
        }),
      };
    }
  }
}

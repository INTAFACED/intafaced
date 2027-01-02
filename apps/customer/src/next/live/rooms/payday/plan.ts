import {
  WEEKDAYS,
  BANK_PAY_YOURSELF_BILL,
  BANK_PAY_YOURSELF_SET_RULE,
  BANK_PAY_YOURSELF_RECORD,
} from '@intafaced/contracts/bank-pay-yourself-procedures';
import { reloadVenueReads } from '../../../../features/trade/venue/shared-read';
import { cmp } from '../../../base/dec.ts';
import type { BillEstimate, DueBill, PaydayEdit, PaydayReply } from '../../../plug/payday.ts';
import { api, userId } from '../../services';

export async function previewBill(
  who: string,
  { id, name, amount, dueAt }: Pick<DueBill, 'id' | 'name' | 'amount' | 'dueAt'>,
): Promise<BillEstimate | null> {
  if (userId.read() !== who) return null;
  const answer = await api.read().call(BANK_PAY_YOURSELF_BILL, { action: 'preview', id, name, amount, dueAt });
  if (userId.read() !== who) return null;
  if (!answer.ok) {
    if (answer.code === 'bank.extra_controls_pending') return { id, dueAt, refused: 'controls' };
    if (answer.code === 'bank.personal_transfer_daily_limit_exceeded') return { id, dueAt, refused: 'day' };
    if (answer.code === 'bank.account_frozen_self') return { id, dueAt, refused: 'frozen' };
    if (answer.code === 'bank.security_locked') return { id, dueAt, refused: 'locked' };
    // The bank has no account of theirs to set a bill aside in.
    if (answer.code === 'bank.pay_in_unset') return { id, dueAt, refused: 'spending' };
    if (answer.code === 'bank.validation_failed') return { id, dueAt, refused: 'date' };
    return null;
  }
  const row = answer.data;
  return row?.stage === 'waiting' &&
    row.id === id &&
    row.name === name &&
    cmp(row.amount, amount) === 0 &&
    Date.parse(row.dueAt) === Date.parse(dueAt)
    ? row
    : null;
}

export async function edit(who: string, change: PaydayEdit): Promise<PaydayReply> {
  if (userId.read() !== who) return false;
  try {
    if (change.kind === 'skip') {
      const weekday = WEEKDAYS.find((w) => w === change.weekday);
      if (!weekday) return false;
      const answer = await api.read().call(BANK_PAY_YOURSELF_SET_RULE, { weekday, cap: change.cap, skip: change.skip });
      return answer.ok && userId.read() === who;
    }
    if (change.kind === 'early') {
      const weekday = WEEKDAYS.find((w) => w === change.weekday);
      const { earnings, cap } = change;
      if (!weekday || (earnings !== 'fixed' && earnings !== 'share')) return false;
      const answer = await api.read().call(BANK_PAY_YOURSELF_SET_RULE, { weekday, cap, earnings, now: 'week' });
      return answer.ok && userId.read() === who;
    }
    if (change.kind === 'wallet') {
      const weekday = WEEKDAYS.find((w) => w === change.weekday);
      const { earnings, owner, cap } = change;
      if (!weekday || (earnings !== 'legacy' && earnings !== 'fixed' && earnings !== 'share')) return false;
      const answer = await api
        .read()
        .call(BANK_PAY_YOURSELF_SET_RULE, { owner, weekday, cap, ...(earnings === 'legacy' ? {} : { earnings }) });
      return answer.ok && userId.read() === who;
    }
    if (change.kind === 'rule') {
      const result = await api
        .read()
        .call(BANK_PAY_YOURSELF_SET_RULE, { weekday: change.weekday, earnings: change.earnings, cap: change.cap });
      return result.ok && userId.read() === who;
    }
    const result = await api.read().call(BANK_PAY_YOURSELF_BILL, {
      action: change.action,
      ...(change.account ? { account: change.account } : {}),
      ...(change.pause ? { pause: change.pause } : {}),
      id: change.id,
      name: change.name,
      amount: change.amount,
      dueAt: change.dueAt,
    });
    if (userId.read() !== who) return false;
    if (!result.ok) {
      if (result.code === 'bank.personal_transfer_daily_limit_exceeded') {
        const at = change.action === 'resume' && result.message?.match(/Try again at (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\.$/)?.[1];
        return at && Number.isFinite(Date.parse(at)) ? { retryAt: at } : 'day';
      }
      if (change.action === 'cancel') {
        if (result.code === 'bank.security_locked' || result.code === 'bank.account_frozen_self') return 'locked';
        if (result.code === 'bank.security_lock_unavailable' || result.code === 'bank.security_lock_unset') return 'unread';
      }
      if (change.action === 'reserve' && result.code === 'bank.partner_move_conflict') return 'duplicate';
      return result.code === 'bank.extra_controls_pending' ? 'controls' : false;
    }
    const row = result.data;
    if (!row || row.id !== change.id) return false;
    if (change.action === 'release') return row.stage === 'cancelling' || row.stage === 'cancelled';
    if (change.action === 'resume') return !row.pause && (row.stage === 'reserved' || row.stage === 'checking' || row.stage === 'paid');
    if (row.stage === 'paid') return row.receipt ? { paid: row.receipt } : false;
    if (change.action === 'cancel') {
      if (row.stage === 'cancelling') return row.releaseFrozen ? 'frozen' : 'releasing';
      return row.stage === 'cancelled';
    }
    return row.stage === 'reserved' || row.stage === 'waiting';
  } finally {
    // Even a lost reply can mean the bank held or released the money. Read its free balance, never subtract locally.
    if (userId.read() === who) {
      if (change.kind === 'bill') reloadVenueReads('next-money-partner-holds:' + who, 'next-money-spaces:' + who);
      reloadVenueReads('next-money-pay-yourself:' + who);
    }
  }
}

export async function record(who: string, moveKey: string, owner: string, amount: string, nonce: string): Promise<void> {
  if (userId.read() !== who) return;
  const result = await api.read().call(BANK_PAY_YOURSELF_RECORD, { moveKey, owner, amount, nonce });
  if (result.ok) reloadVenueReads('next-money-pay-yourself:' + who);
}

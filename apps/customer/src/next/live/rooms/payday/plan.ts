import {
  WEEKDAYS,
  BANK_PAY_YOURSELF_BILL,
  BANK_PAY_YOURSELF_SET_RULE,
  BANK_PAY_YOURSELF_RECORD,
} from '@intafaced/contracts/bank-pay-yourself-procedures';
import { reloadVenueReads } from '../../../../features/trade/venue/shared-read';
import type { PaydayEdit } from '../../../plug/payday.ts';
import { api, userId } from '../../services';

export async function edit(who: string, change: PaydayEdit): Promise<boolean | 'day'> {
  if (userId.read() !== who) return false;
  try {
    if (change.kind === 'wallet') {
      const weekday = WEEKDAYS.find((w) => w === change.weekday);
      const { earnings, owner, cap } = change;
      if (!weekday || (earnings !== 'legacy' && earnings !== 'fixed' && earnings !== 'share')) return false;
      const answer = await api
        .read()
        .call(BANK_PAY_YOURSELF_SET_RULE, { owner, weekday, cap, ...(earnings === 'legacy' ? {} : { earnings }) });
      return answer.ok && userId.read() === who;
    }
    const result =
      change.kind === 'rule'
        ? await api.read().call(BANK_PAY_YOURSELF_SET_RULE, { weekday: change.weekday, earnings: change.earnings, cap: change.cap })
        : await api.read().call(BANK_PAY_YOURSELF_BILL, {
            action: change.action,
            id: change.id,
            name: change.name,
            amount: change.amount,
            dueAt: change.dueAt,
          });
    if (!result.ok && result.code === 'bank.personal_transfer_daily_limit_exceeded') return 'day';
    return result.ok && userId.read() === who;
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

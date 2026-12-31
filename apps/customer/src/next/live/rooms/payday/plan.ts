import {
  BANK_PAY_YOURSELF_BILL,
  BANK_PAY_YOURSELF_SET_RULE,
  BANK_PAY_YOURSELF_RECORD,
} from '@intafaced/contracts/bank-pay-yourself-procedures';
import { reloadVenueReads } from '../../../../features/trade/venue/shared-read';
import type { PaydayEdit } from '../../../plug/payday.ts';
import { api, userId } from '../../services';

export async function edit(who: string, change: PaydayEdit): Promise<boolean> {
  if (userId.read() !== who) return false;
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
  reloadVenueReads('next-money-pay-yourself:' + who);
  return result.ok && userId.read() === who;
}

export async function record(who: string, moveKey: string, owner: string, amount: string, nonce: string): Promise<void> {
  if (userId.read() !== who) return;
  const result = await api.read().call(BANK_PAY_YOURSELF_RECORD, { moveKey, owner, amount, nonce });
  if (result.ok) reloadVenueReads('next-money-pay-yourself:' + who);
}

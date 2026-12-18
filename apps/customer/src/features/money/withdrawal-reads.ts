import { z } from 'zod';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { PAY_WITHDRAWAL_SHOWN } from '@intafaced/contracts/pay-money-room';
import { PAY_WITHDRAWAL_CANCEL, PAY_WITHDRAWAL_GET, PAY_WITHDRAWAL_HISTORY } from '@intafaced/contracts/pay-withdrawal-procedures';
import { authoredRefusal, type ApiClient, type ApiResult } from '../../shared/api';
import { withdrawalCopy } from './withdrawal-copy';

export { PAY_WITHDRAWAL_SHOWN as WITHDRAWAL_SHOWN };
export type WithdrawalRecord = ProcedureOutput<typeof PAY_WITHDRAWAL_GET>;
export type WithdrawalShown = (typeof PAY_WITHDRAWAL_SHOWN)[number];
export type CanceledWithdrawal = ProcedureOutput<typeof PAY_WITHDRAWAL_CANCEL>;
export type WithdrawalHistoryPage = ProcedureOutput<typeof PAY_WITHDRAWAL_HISTORY>;
export type WithdrawalHistoryItem = WithdrawalHistoryPage['items'][number];
export type ReturnedFunds = NonNullable<WithdrawalHistoryItem['returnedFunds']>;
export type WithdrawalHistoryFilter = { assetId: string | null; status: WithdrawalShown | null };
const HISTORY_PAGE = 50;
export const withdrawalIdSchema = z
  .string()
  .guid()
  .transform((value) => value.toLowerCase());
type FailureKey = 'invalidId' | 'invalidOwner' | 'invalidWindow' | 'signedOut' | 'notCancellable';
const failureKeys: Record<string, FailureKey> = {
  'pay.withdrawal_not_cancellable': 'notCancellable',
  'pay.withdrawal_cursor_invalid': 'invalidWindow',
  'withdrawal.input_invalid': 'invalidId',
  'withdrawal.owner_or_original_invalid': 'invalidOwner',
  'withdrawal.window_invalid': 'invalidWindow',
  'withdrawal.session_required': 'signedOut',
};
export function withdrawalFailureMessage(result: Extract<ApiResult<unknown>, { ok: false }>) {
  const key = result.code && failureKeys[result.code];
  return key ? withdrawalCopy.t(key) : undefined;
}
function refuse(reason: 'error' | 'invalid_response' | 'unauthorized', code: keyof typeof failureKeys, key: FailureKey) {
  return { ok: false as const, reason, code, message: withdrawalCopy.t(key) };
}
export function requestedWithdrawal(search: string): { ok: true; id: string | null } | { ok: false } {
  const values = new URLSearchParams(search).getAll('withdrawalId');
  if (!values.length) return { ok: true, id: null };
  if (values.length !== 1) return { ok: false };
  const parsed = withdrawalIdSchema.safeParse(values[0]);
  return parsed.success ? { ok: true, id: parsed.data } : { ok: false };
}
export function createWithdrawalReads(api: ApiClient, userId: string | null, current: () => boolean) {
  function admission(signal?: AbortSignal) {
    if (!current() || signal?.aborted) return authoredRefusal('aborted', { key: 'accountChanged' });
    return !userId ? refuse('unauthorized', 'withdrawal.session_required', 'signedOut') : null;
  }
  return {
    async history(filter: WithdrawalHistoryFilter, after: string | null, signal?: AbortSignal): Promise<ApiResult<WithdrawalHistoryPage>> {
      const denied = admission(signal);
      if (denied) return denied;
      const input = {
        limit: HISTORY_PAGE,
        ...(filter.assetId ? { assetId: filter.assetId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(after ? { after } : {}),
      };
      const result = await api.call(PAY_WITHDRAWAL_HISTORY, input, { signal });
      const departed = admission(signal);
      if (departed) return departed;
      if (!result.ok) return result;
      const { items } = result.data;
      if (items.some((item) => item.userId !== userId))
        return refuse('invalid_response', 'withdrawal.owner_or_original_invalid', 'invalidOwner');
      if (
        items.length > HISTORY_PAGE ||
        new Set(items.map((item) => item.id.toLowerCase())).size !== items.length ||
        items.some((item) => (filter.assetId && item.assetId !== filter.assetId) || (filter.status && item.status !== filter.status))
      )
        return refuse('invalid_response', 'withdrawal.window_invalid', 'invalidWindow');
      return result;
    },
    async returnOf(withdrawalId: string, signal?: AbortSignal): Promise<ApiResult<ReturnedFunds | null>> {
      const denied = admission(signal);
      if (denied) return denied;
      const parsed = withdrawalIdSchema.safeParse(withdrawalId);
      if (!parsed.success) return refuse('error', 'withdrawal.input_invalid', 'invalidId');
      const result = await api.call(PAY_WITHDRAWAL_HISTORY, { id: parsed.data, limit: 1 }, { signal });
      const departed = admission(signal);
      if (departed) return departed;
      if (!result.ok) return result;
      const [item, ...more] = result.data.items;
      if (more.length > 0 || (item && (item.userId !== userId || item.id.toLowerCase() !== parsed.data)))
        return refuse('invalid_response', 'withdrawal.owner_or_original_invalid', 'invalidOwner');
      return { ok: true, data: item?.returnedFunds ?? null };
    },
    async get(withdrawalId: string, signal?: AbortSignal): Promise<ApiResult<WithdrawalRecord>> {
      const denied = admission(signal);
      if (denied) return denied;
      const parsed = withdrawalIdSchema.safeParse(withdrawalId);
      if (!parsed.success) return refuse('error', 'withdrawal.input_invalid', 'invalidId');
      const result = await api.call(PAY_WITHDRAWAL_GET, { withdrawalId: parsed.data }, { signal });
      const departed = admission(signal);
      if (departed) return departed;
      if (!result.ok && result.status === 404 && result.code === 'pay.withdrawal_not_found')
        return { ...result, reason: 'error', message: withdrawalCopy.t('notFoundNote'), messageCopy: undefined };
      if (result.ok && (result.data.userId !== userId || result.data.id.toLowerCase() !== parsed.data))
        return refuse('invalid_response', 'withdrawal.owner_or_original_invalid', 'invalidOwner');
      return result;
    },
    async cancel(withdrawalId: string): Promise<ApiResult<CanceledWithdrawal>> {
      const denied = admission();
      if (denied) return denied;
      const parsed = withdrawalIdSchema.safeParse(withdrawalId);
      if (!parsed.success) return refuse('error', 'withdrawal.input_invalid', 'invalidId');
      const result = await api.call(PAY_WITHDRAWAL_CANCEL, { withdrawalId: parsed.data });
      const departed = admission();
      if (departed) return departed;
      if (result.ok && (result.data.userId !== userId || result.data.id.toLowerCase() !== parsed.data))
        return refuse('invalid_response', 'withdrawal.owner_or_original_invalid', 'invalidOwner');
      return result;
    },
  };
}

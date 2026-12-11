import { z } from 'zod';
import type { BusinessPayApi } from '../../pay-api';
import { subscriptionSchema } from '../../schemas';
import { subscriptionCreateInputSchema } from '@intafaced/contracts/customer-pay-schemas';
import type { ApiResult } from '../../../../shared/api';
import { payRefusal } from '../../copy';
import { plainFailure } from '../refusal';
import { extensionCopy as c } from './copy';
import { definite, neverRan } from './not-available';
import {
  PAY_SUBSCRIPTION_CANCEL,
  PAY_SUBSCRIPTION_CREATE,
  PAY_SUBSCRIPTION_GET,
  PAY_SUBSCRIPTION_LIST,
  PAY_SUBSCRIPTION_PAUSE,
} from '@intafaced/contracts/pay-subscription-procedures';

const unresolved = (): ApiResult<z.infer<typeof subscriptionSchema>> => ({
  ok: false,
  reason: 'uncertain',
  code: 'pay.operation_unresolved',
  message: c.t('subscriptionStillUnresolved'),
});

export async function createSubscriptionWithRecovery(pay: BusinessPayApi, mandateId: string, path: string, priceId?: string) {
  const input = subscriptionCreateInputSchema.safeParse({ mandateId, path, ...(priceId ? { priceId } : {}) });
  if (!input.success) return payRefusal('invalidInput', { reason: 'error' });
  return plainFailure(
    definite(await pay.mutateRecord(PAY_SUBSCRIPTION_CREATE, input.data, 'pay:write', `subscription-create:${mandateId}`)),
  );
}

async function findOpenSubscription(pay: BusinessPayApi, mandateId: string) {
  for (const status of ['active', 'paused'] as const) {
    const listed = await pay.queryRecord(PAY_SUBSCRIPTION_LIST, { merchantId: pay.authority!.merchantId, status, limit: 200 });
    if (!listed.ok) return null;
    const found = listed.data.items.find((row) => row.mandateId === mandateId && row.merchantId === pay.authority!.merchantId);
    if (found) return found;
  }
  return null;
}

export function replaySubscriptionCreate(
  pay: BusinessPayApi,
  mandateId: string,
  path: string,
  current: () => boolean,
  priceId?: string,
): Promise<ApiResult<z.infer<typeof subscriptionSchema>>> {
  if (!current()) {
    return Promise.resolve(
      payRefusal('theOriginalActionHasNotBeenConfirmed', {
        code: 'pay.reconciliation_context_changed',
        reason: 'aborted',
      }),
    );
  }
  if (!path) return Promise.resolve(unresolved());
  return checkThenResend(pay, mandateId, path, priceId);
}
async function checkThenResend(
  pay: BusinessPayApi,
  mandateId: string,
  path: string,
  priceId: string | undefined,
): Promise<ApiResult<z.infer<typeof subscriptionSchema>>> {
  const existing = await findOpenSubscription(pay, mandateId);
  if (existing) {
    const lockId = `${pay.authority!.userId}:subscription-create:${mandateId}`;
    const held = pay.guard.original(lockId);
    if (held?.status === 'present') await pay.guard.resolve(lockId, held.raw);
    return { ok: true, data: existing };
  }
  return createSubscriptionWithRecovery(pay, mandateId, path, priceId);
}

export function checkSubscriptionOriginal(pay: BusinessPayApi, subscriptionId: string, current: () => boolean) {
  return pay.guard.checkOriginal(
    `${pay.authority!.userId}:subscription:${subscriptionId}`,
    async (original) => {
      const result = await pay.queryRecord(PAY_SUBSCRIPTION_GET, { subscriptionId });
      if (!result.ok) return neverRan(result) ? { ...result, message: c.t('subscriptionCheckFailed') } : result;
      if (result.data.id !== subscriptionId || result.data.status !== original.reference) return unresolved();
      return result;
    },
    current,
  );
}

export async function pauseOrCancelSubscription(pay: BusinessPayApi, s: { id: string }, action: 'pause' | 'cancel') {
  return definite(
    await pay.mutateRecord(
      action === 'pause' ? PAY_SUBSCRIPTION_PAUSE : PAY_SUBSCRIPTION_CANCEL,
      { subscriptionId: s.id },
      'pay:write',
      `subscription:${s.id}`,
      action === 'pause' ? 'paused' : 'cancelled',
    ),
  );
}

import { SUPPORT_SAFETY_MULE_POLICY } from '@intafaced/contracts/support-safety-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { router } from '@intafaced/contracts/trpc';
import { supportRefusal } from './record-refusal.js';

export function safetyRouter(mulePolicy: string | null) {
  const text = mulePolicy?.trim();
  return router({
    mulePolicy: mountRecord(SUPPORT_SAFETY_MULE_POLICY, () => (text ? { published: true, text } : { published: false }), supportRefusal),
  });
}
